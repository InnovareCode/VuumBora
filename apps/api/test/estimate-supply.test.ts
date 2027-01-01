/**
 * `estimate-supply.ts` (M5, fatia C5b — N23): `availability`/`pickupEtaRangeS` POR CATEGORIA, contra o
 * Postgres REAL, com o CÓDIGO SOB TESTE conectando como o papel restrito `vuumbora_api` — mesmo padrão de
 * `dispatch-flow.test.ts`. Prova:
 *   - classificação none/low/high a partir de candidatos reais (MESMO `findCandidates` do despacho);
 *   - a faixa de tempo nasce de `haversineEstimate` (nunca a Matrix — não há token nos testes, e mesmo que
 *     houvesse, `estimate-supply.ts` nunca importa `fetchPickupEstimates`);
 *   - categoria de NICHO nunca devolve faixa (privacidade, N23), mesmo com candidato de verdade;
 *   - os limiares (`supply_high_min_drivers`, `supply_eta_range_width_s`, `supply_radius_km`) são LIDOS do
 *     banco, não constantes — PROVA POR MUTAÇÃO: muda a linha de `dispatch_settings` e a classificação muda
 *     com ela, para os MESMOS motoristas/posições;
 *   - o RAIO padrão da cotação (0035, pós-auditoria do Órion) é o INICIAL do despacho (3km), nunca o MÁXIMO
 *     (10km) — candidato fora do raio padrão não aparece, mesmo dentro do max_radius_km;
 *   - cache por célula + categoria (30s, relógio controlado) e nunca-lança (falha/timeout cai em
 *     `unknown`/`null`, nunca sobe exceção).
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, describe, test } from 'node:test';
import pg from 'pg';
import { prepararBanco } from '../src/migrate.js';
import { pool as apiPool, shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';
import { createSupplyEstimator, UNKNOWN_SUPPLY_ESTIMATE } from '../src/dispatch/estimate-supply.js';
import { createNearbyDrivers } from '../src/dispatch/nearby-drivers.js';
import { setAvailabilityPersisted } from '../src/dispatch/availability-service.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const randomPlate = () => `${letters(3)}${digits(1)}${letters(1)}${digits(2)}`;
function randomCpf(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (d.every((x) => x === d[0])) d[0] = (d[0]! + 1) % 10;
  for (const len of [9, 10]) d.push(((d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0) * 10) % 11) % 10);
  return d.join('');
}
const isoDaysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const VALID_UNTIL = isoDaysFromNow(300);

let reviewerId = '';

async function admin(role: string): Promise<string> {
  const res = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, `$2b$04$${'x'.repeat(53)}`, role],
  );
  return res.rows[0]!.id;
}

/** Motorista APROVADO com veículo ATIVO (mesma receita de `dispatch-flow.test.ts`). */
async function driverWithVehicle(label: string): Promise<{ driverId: string; vehicleId: string }> {
  const driverId = await insertAccount(owner, 'driver', label);
  const email = (await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [driverId])).rows[0]!.email;
  await owner.query(`INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`, [email]);
  await owner.query(`SELECT * FROM link_driver_application($1, $2)`, [driverId, 'natal']);
  await owner.query(
    `UPDATE drivers SET cpf = $2, cnh_number = $3, cnh_category = 'B', cnh_expires_on = current_date + 365,
            address_postal_code = '59020000', address_street = 'Rua de Teste', address_number = '10',
            address_neighborhood = 'Tirol', address_city = 'Natal', address_state = 'RN'
      WHERE account_id = $1`,
    [driverId, randomCpf(), digits(11)],
  );
  const vehicle = await owner.query<{ id: string }>(
    `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`,
    [driverId, randomPlate()],
  );
  const vehicleId = vehicle.rows[0]!.id;
  for (const type of ['cnh', 'crlv', 'criminal_record', 'inss', 'profile_photo']) {
    const doc = await owner.query<{ id: string }>(
      `INSERT INTO driver_documents (driver_id, type_code, vehicle_id, storage_key, content_type, size_bytes, sha256)
       VALUES ($1, $2, $3, $4, 'image/jpeg', 204800, $5) RETURNING id`,
      [driverId, type, type === 'crlv' ? vehicleId : null, `driver-docs/${driverId}/${randomUUID()}.jpg`, 'a'.repeat(64)],
    );
    await owner.query(`UPDATE driver_documents SET status = 'submitted' WHERE id = $1`, [doc.rows[0]!.id]);
    await owner.query(`UPDATE driver_documents SET status = 'approved', reviewed_by = $2, expires_on = $3::date WHERE id = $1`, [
      doc.rows[0]!.id, reviewerId, ['cnh', 'crlv', 'criminal_record'].includes(type) ? VALID_UNTIL : null,
    ]);
  }
  await owner.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [driverId]);
  return { driverId, vehicleId };
}

let driversThisTest: string[] = [];
async function goOnlineAt(driverId: string, lat: number, lng: number): Promise<void> {
  driversThisTest.push(driverId);
  const outcome = await setAvailabilityPersisted(apiPool, driverId, true, { latitude: lat, longitude: lng });
  assert.equal(outcome.kind, 'ok', JSON.stringify(outcome));
}

/** Longe de qualquer outro teste deste arquivo (célula de cache própria — `roundNear`, ~1,1 km por casa). */
function freshOrigin(): { readonly lat: number; readonly lng: number } {
  return { lat: -5.7 - Math.random() * 0.05, lng: -35.1 - Math.random() * 0.05 };
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  reviewerId = await admin('revisor_documentos');
  // Outros arquivos deixam motoristas online neste banco; com o raio de 10 km, um deles entrava na conta de vez em quando.
  await owner.query(`UPDATE driver_online_state SET online = false WHERE online`);
});
after(async () => {
  await shutdown();
  await owner.end();
});
afterEach(async () => {
  if (driversThisTest.length === 0) return;
  await owner.query(`UPDATE driver_online_state SET online = false WHERE driver_id = ANY($1::uuid[])`, [driversThisTest]);
  driversThisTest = [];
});

describe('classificação (none/low/high) e faixa de tempo', () => {
  test('sem candidato algum: none, sem faixa', async () => {
    const estimator = createSupplyEstimator(apiPool);
    const origin = freshOrigin();
    const result = await estimator.estimate('natal', 'vuumbora', origin);
    assert.deepEqual(result, { availability: 'none', pickupEtaRangeS: null });
  });

  test('1 candidato (abaixo do limiar padrão de 2): low, com a faixa [tempo medido, tempo medido + largura]', async () => {
    const estimator = createSupplyEstimator(apiPool);
    const origin = freshOrigin();
    const driver = await driverWithVehicle('supply-low');
    await goOnlineAt(driver.driverId, origin.lat + 0.005, origin.lng + 0.005); // ~780m em linha reta

    const result = await estimator.estimate('natal', 'vuumbora', origin);
    assert.equal(result.availability, 'low');
    assert.ok(result.pickupEtaRangeS, 'deveria ter faixa (categoria comum, com candidato)');
    const { min, max } = result.pickupEtaRangeS!;
    assert.ok(min > 0 && min < 300, `min fora do esperado: ${min}`);
    assert.equal(max - min, 180, 'largura da faixa deveria ser o supply_eta_range_width_s semeado (180s)');
  });

  test('2 candidatos (no limiar padrão): high', async () => {
    const estimator = createSupplyEstimator(apiPool);
    const origin = freshOrigin();
    const a = await driverWithVehicle('supply-high-a');
    const b = await driverWithVehicle('supply-high-b');
    await goOnlineAt(a.driverId, origin.lat + 0.001, origin.lng + 0.001);
    await goOnlineAt(b.driverId, origin.lat + 0.002, origin.lng + 0.002);

    const result = await estimator.estimate('natal', 'vuumbora', origin);
    assert.equal(result.availability, 'high');
    assert.ok(result.pickupEtaRangeS);
  });
});

describe('PROVA POR MUTAÇÃO: o limiar vem de dispatch_settings, não é constante no código', () => {
  test('os MESMOS 2 motoristas: high com o limiar padrão (2), low depois de subir o limiar para 3', async () => {
    const origin = freshOrigin();
    const a = await driverWithVehicle('mut-a');
    const b = await driverWithVehicle('mut-b');
    await goOnlineAt(a.driverId, origin.lat + 0.001, origin.lng + 0.001);
    await goOnlineAt(b.driverId, origin.lat + 0.002, origin.lng + 0.002);

    const before = (await owner.query<{ n: number }>(`SELECT supply_high_min_drivers AS n FROM dispatch_settings WHERE city_code = 'natal'`)).rows[0]!.n;
    assert.equal(before, 2, 'pré-condição: a semente da 0027/0034 é 2');

    const estimatorBefore = createSupplyEstimator(apiPool);
    const highResult = await estimatorBefore.estimate('natal', 'vuumbora', origin);
    assert.equal(highResult.availability, 'high', 'com limiar 2 e 2 candidatos, deveria ser high');

    await owner.query(`UPDATE dispatch_settings SET supply_high_min_drivers = 3 WHERE city_code = 'natal'`);
    try {
      // Estimador NOVO (cache por célula vazio) — a mesma célula/categoria do caso anterior cairia no
      // cache se reaproveitado; um estimador novo prova que é o LIMIAR lido do banco que mudou o
      // resultado, não um acaso de cache.
      const estimatorAfter = createSupplyEstimator(apiPool);
      const lowResult = await estimatorAfter.estimate('natal', 'vuumbora', origin);
      assert.equal(lowResult.availability, 'low', 'com limiar 3 e os MESMOS 2 candidatos, deveria virar low — se isto falhar, o limiar está hardcoded');
    } finally {
      await owner.query(`UPDATE dispatch_settings SET supply_high_min_drivers = 2 WHERE city_code = 'natal'`);
    }
  });

  test('a LARGURA da faixa também vem do banco: muda supply_eta_range_width_s e o max muda com ela', async () => {
    const origin = freshOrigin();
    const driver = await driverWithVehicle('mut-width');
    await goOnlineAt(driver.driverId, origin.lat + 0.001, origin.lng + 0.001);

    const original = (await estimateWidth(origin, apiPool));
    assert.equal(original.max - original.min, 180);

    await owner.query(`UPDATE dispatch_settings SET supply_eta_range_width_s = 300 WHERE city_code = 'natal'`);
    try {
      const estimatorAfter = createSupplyEstimator(apiPool);
      const result = await estimatorAfter.estimate('natal', 'vuumbora', origin);
      assert.equal(result.pickupEtaRangeS!.max - result.pickupEtaRangeS!.min, 300, 'largura deveria refletir o novo supply_eta_range_width_s — se não mudar, está hardcoded');
    } finally {
      await owner.query(`UPDATE dispatch_settings SET supply_eta_range_width_s = 180 WHERE city_code = 'natal'`);
    }
  });
});

async function estimateWidth(origin: { lat: number; lng: number }, pool: pg.Pool) {
  const estimator = createSupplyEstimator(pool);
  const result = await estimator.estimate('natal', 'vuumbora', origin);
  return result.pickupEtaRangeS!;
}

describe('carros próximos no mapa: noção de oferta, nunca a posição de alguém', () => {
  test('posição na grade (nunca a real), um carro por célula, nada além de lat/lng, e cache de 30s', async () => {
    let clock = 0;
    const nearby = createNearbyDrivers(apiPool, () => clock, 1);
    const origin = freshOrigin();
    const at = { lat: origin.lat + 0.00123, lng: origin.lng + 0.00077 };
    const a = await driverWithVehicle('perto-a');
    const b = await driverWithVehicle('perto-b');
    const far = await driverWithVehicle('perto-longe');
    await goOnlineAt(a.driverId, at.lat, at.lng);
    await goOnlineAt(b.driverId, at.lat, at.lng);
    await goOnlineAt(far.driverId, origin.lat + 0.09, origin.lng);

    const cars = await nearby.near('natal', origin);
    assert.equal(cars.length, 1, 'dois na mesma célula são um carro só; a ~10 km não aparece');
    assert.deepEqual(Object.keys(cars[0]!).sort(), ['lat', 'lng']);
    for (const [shown, real] of [[cars[0]!.lat, at.lat], [cars[0]!.lng, at.lng]] as const) {
      assert.ok(Math.abs(shown - real) <= 0.0016, 'perto do real');
      assert.ok(Math.abs(shown / 0.003 - Math.round(shown / 0.003)) < 1e-6, 'mas sempre no centro da grade');
    }

    await owner.query(`UPDATE driver_online_state SET online = false WHERE driver_id = ANY($1::uuid[])`, [[a.driverId, b.driverId]]);
    assert.equal((await nearby.near('natal', origin)).length, 1, 'dentro dos 30s vale o cache');
    clock = 30_001;
    assert.deepEqual(await nearby.near('natal', origin), []);
  });

  test('padrão: dois pontos na região não mostram ninguém (mesmo com três motoristas); o terceiro ponto mostra os três', async () => {
    const origin = freshOrigin();
    for (const [label, dLat] of [['min-a', 0], ['min-b', 0], ['min-c', 0.009]] as const) {
      await goOnlineAt((await driverWithVehicle(label)).driverId, origin.lat + dLat, origin.lng);
    }
    assert.deepEqual(await createNearbyDrivers(apiPool).near('natal', origin), []);
    assert.equal((await createNearbyDrivers(apiPool, undefined, 1).near('natal', origin)).length, 2, 'pré-condição: havia dois pontos');
    await goOnlineAt((await driverWithVehicle('min-d')).driverId, origin.lat - 0.009, origin.lng);
    assert.equal((await createNearbyDrivers(apiPool).near('natal', origin)).length, 3);
  });
});

describe('raio da cotação (0035, pós-auditoria): o padrão é o INICIAL do despacho (3km), nunca o MÁXIMO (10km)', () => {
  test('candidato a ~5,5km (fora do supply_radius_km padrão, dentro do max_radius_km): none por padrão; aparece se o operador subir o raio', async () => {
    const origin = freshOrigin();
    const driver = await driverWithVehicle('supply-radius');
    await goOnlineAt(driver.driverId, origin.lat + 0.05, origin.lng); // ~5,55km ao norte em linha reta

    const seeded = (await owner.query<{ n: string }>(`SELECT supply_radius_km AS n FROM dispatch_settings WHERE city_code = 'natal'`)).rows[0]!.n;
    assert.equal(Number(seeded), 3, 'pré-condição: a semente da 0035 é o raio INICIAL do despacho (3km), não o máximo (10km)');

    const estimatorDefault = createSupplyEstimator(apiPool);
    const resultDefault = await estimatorDefault.estimate('natal', 'vuumbora', origin);
    assert.deepEqual(resultDefault, { availability: 'none', pickupEtaRangeS: null }, 'fora do raio padrão de 3km, o candidato a 5,5km não deveria aparecer — se aparecer, o raio ainda é o máximo (10km)');

    await owner.query(`UPDATE dispatch_settings SET supply_radius_km = 10 WHERE city_code = 'natal'`);
    try {
      // Estimador NOVO (cache por célula vazio, mesma razão das outras provas por mutação deste arquivo).
      const estimatorWider = createSupplyEstimator(apiPool);
      const resultWider = await estimatorWider.estimate('natal', 'vuumbora', origin);
      assert.equal(resultWider.availability, 'low', 'com o raio subido para 10km, o MESMO candidato deveria aparecer — se não aparecer, o raio está hardcoded');
    } finally {
      await owner.query(`UPDATE dispatch_settings SET supply_radius_km = 3 WHERE city_code = 'natal'`);
    }
  });
});

describe('privacidade (N23): categoria de NICHO nunca devolve faixa', () => {
  test('pet com candidato elegível de verdade: availability sai, pickupEtaRangeS é SEMPRE null', async () => {
    const origin = freshOrigin();
    const driver = await driverWithVehicle('nicho-pet');
    await owner.query(`INSERT INTO driver_category_eligibility (driver_id, category_slug, status) VALUES ($1, 'pet', 'active')`, [driver.driverId]);
    await goOnlineAt(driver.driverId, origin.lat + 0.001, origin.lng + 0.001);

    const estimator = createSupplyEstimator(apiPool);
    const result = await estimator.estimate('natal', 'pet', origin);
    assert.equal(result.availability, 'low', 'há 1 candidato elegível — a disponibilidade É calculada normalmente');
    assert.equal(result.pickupEtaRangeS, null, 'nicho nunca devolve faixa de tempo, mesmo com candidato real (privacidade)');
  });

  test('pet SEM elegibilidade na linha: none (mesmo filtro de findCandidates/§3.4, não duplicado)', async () => {
    const origin = freshOrigin();
    const driver = await driverWithVehicle('nicho-pet-sem-optin');
    await goOnlineAt(driver.driverId, origin.lat + 0.001, origin.lng + 0.001);

    const estimator = createSupplyEstimator(apiPool);
    const result = await estimator.estimate('natal', 'pet', origin);
    assert.deepEqual(result, { availability: 'none', pickupEtaRangeS: null });
  });
});

describe('nunca lança: falha ou timeout vira unknown/null', () => {
  test('consulta que nunca responde: o timeout interno devolve unknown, não trava o chamador', async () => {
    const hangingPool = {
      query: () => new Promise(() => {
        /* nunca resolve nem rejeita — simula uma consulta pendurada */
      }),
    } as unknown as pg.Pool;
    const estimator = createSupplyEstimator(hangingPool, { timeoutMs: 30 });
    const result = await estimator.estimate('natal', 'vuumbora', freshOrigin());
    assert.deepEqual(result, UNKNOWN_SUPPLY_ESTIMATE);
  });

  test('consulta que rejeita (erro de banco): unknown, não propaga a exceção', async () => {
    const brokenPool = { query: () => Promise.reject(new Error('conexão perdida')) } as unknown as pg.Pool;
    const estimator = createSupplyEstimator(brokenPool, { timeoutMs: 1_000 });
    const result = await estimator.estimate('natal', 'vuumbora', freshOrigin());
    assert.deepEqual(result, UNKNOWN_SUPPLY_ESTIMATE);
  });
});

describe('cache por célula (~1 km) e categoria, com prazo', () => {
  test('dentro do prazo: a MESMA célula/categoria reaproveita o resultado, mesmo que o estado real mude', async () => {
    let nowMs = 1_000_000;
    const estimator = createSupplyEstimator(apiPool, { now: () => nowMs });
    const origin = freshOrigin();

    const empty = await estimator.estimate('natal', 'vuumbora', origin);
    assert.equal(empty.availability, 'none');

    const driver = await driverWithVehicle('cache-hit');
    await goOnlineAt(driver.driverId, origin.lat + 0.001, origin.lng + 0.001);

    nowMs += 5_000; // ainda dentro dos 30s do cache
    const stillCached = await estimator.estimate('natal', 'vuumbora', origin);
    assert.equal(stillCached.availability, 'none', 'dentro do prazo, o cache não vê o motorista que ficou online depois');

    nowMs += 30_000; // vence o prazo de 30s
    const fresh = await estimator.estimate('natal', 'vuumbora', origin);
    assert.equal(fresh.availability, 'low', 'vencido o prazo, recalcula e vê o motorista');
  });

  test('clearCache() força recálculo imediato, sem esperar o prazo', async () => {
    let nowMs = 2_000_000;
    const estimator = createSupplyEstimator(apiPool, { now: () => nowMs });
    const origin = freshOrigin();
    await estimator.estimate('natal', 'vuumbora', origin); // povoa o cache com 'none'

    const driver = await driverWithVehicle('cache-clear');
    await goOnlineAt(driver.driverId, origin.lat + 0.001, origin.lng + 0.001);
    estimator.clearCache();

    const result = await estimator.estimate('natal', 'vuumbora', origin);
    assert.equal(result.availability, 'low');
  });
});
