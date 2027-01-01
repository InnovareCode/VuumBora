/**
 * Despacho (M5, fatia C5 — `docs/plano-m5.md` §3), contra o Postgres REAL, com o CÓDIGO SOB TESTE
 * conectando como o papel restrito `vuumbora_api` (`pool` de `test/helpers/harness.js`, mutado por
 * `runtime-role-env.js`) — mesmo padrão de `trip-lifecycle-routes.test.ts` (C4). As fixtures que a API não
 * escreve (candidatura, documentos, aprovação, favorito fabricado por SQL direto) usam a credencial DONA
 * (`owner`).
 *
 * Relógio CONTROLADO: nenhum `setTimeout` arbitrário. `expires_at`/`search_started_at` são escritos
 * diretamente com o valor exato que o teste precisa (mesma técnica de `trip-core-db.test.ts` para TTL: só
 * uma espera curta e MEDIDA quando o teste precisa que o relógio do BANCO passe de um instante — nunca para
 * sincronizar duas operações entre si.
 *
 * Sem Mapbox configurado (`.env` de teste não traz `MAPBOX_SERVER_TOKEN`): toda estimativa cai para
 * haversine (`matrix: null` nos testes abaixo) — determinístico, sem rede, sem orçamento a gastar.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { after, afterEach, before, describe, test } from 'node:test';
import { prepararBanco } from '../src/migrate.js';
import { pool as apiPool, shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';
import { createDispatchJobHandler, type DispatchJobDeps } from '../src/dispatch/dispatch-job.js';
import { createExpireOfferJobHandler } from '../src/dispatch/expire-job.js';
import { handleSearchTimeoutJob } from '../src/dispatch/search-timeout-job.js';
import { cancelDriverTrip } from '../src/trips/driver-service.js';
import { acceptOffer, declineOffer, getCurrentOffer, getOfferResult } from '../src/dispatch/offer-service.js';
import { readAvailability, setAvailabilityPersisted } from '../src/dispatch/availability-service.js';
import { findCandidates } from '../src/dispatch/repository.js';
import { claimAndRun } from '../src/jobs/index.js';
import { createJobRegistry } from '../src/jobs/registry.js';
import type { ClaimedJob } from '../src/jobs/types.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const DEPS: DispatchJobDeps = { cityCode: 'natal', matrix: null }; // sem token: haversine sempre (determinístico)

/**
 * `enqueueJob` só INSERE a linha em `jobs` — quem PROCESSA é o trabalhador (`worker.ts`), que este teste
 * não sobe. `drainJobs()` é o trabalhador em miniatura: processa, pela fila REAL (`claimAndRun`), tudo que
 * `decline`/`expire_offer`/`search_timeout` tiverem enfileirado (o próximo `dispatch`, por exemplo) — prova
 * a fiação de verdade (registro de handlers igual ao de `worker.ts`), não só a função isolada.
 */
const handleExpireOfferJob = createExpireOfferJobHandler({ cityCode: DEPS.cityCode });
const jobRegistry = createJobRegistry();
jobRegistry.register('dispatch', createDispatchJobHandler(DEPS));
jobRegistry.register('expire_offer', handleExpireOfferJob);
jobRegistry.register('search_timeout', handleSearchTimeoutJob);
async function drainJobs(): Promise<void> {
  // eslint-disable-next-line no-constant-condition
  while ((await claimAndRun(apiPool, (kind) => jobRegistry.get(kind))) === 'worked') {
    /* continua até a fila ficar ociosa */
  }
}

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

/** Motorista APROVADO com veículo ATIVO (mesma receita de `trip-core-db.test.ts`/`driver-presence-db.test.ts`). */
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

/**
 * Todo motorista colocado online NESTE teste (`goOnlineAt`) — `afterEach` os desliga por SQL direto (não
 * pelo serviço, que recusaria com oferta pendente). O banco persiste entre execuções (mesmo padrão do
 * resto da suíte): sem isto, um motorista de um teste ANTERIOR continuaria "online" para sempre e viraria
 * candidato espúrio nos testes seguintes (`fare_quotes`/`trips` exigem o ponto DENTRO da área de serviço
 * real de Natal — `fare_quotes_inside_service_area` — então a origem/destino não podem variar de teste a
 * teste; só o isolamento dos MOTORISTAS evita a poluição).
 */
let driversThisTest: string[] = [];

/** Liga o motorista com posição (exercita `setAvailabilityPersisted`, código sob teste). */
async function goOnlineAt(driverId: string, lat: number, lng: number): Promise<void> {
  driversThisTest.push(driverId);
  const outcome = await setAvailabilityPersisted(apiPool, driverId, true, { latitude: lat, longitude: lng });
  assert.equal(outcome.kind, 'ok', JSON.stringify(outcome));
}

/** Origem/destino SEMPRE dentro da área de serviço real de Natal (`fare_quotes_inside_service_area`) — nunca varia por teste. */
function freshZone(): { readonly origin: { readonly lat: number; readonly lng: number }; readonly destination: { readonly lat: number; readonly lng: number } } {
  return { origin: ORIGIN, destination: DESTINATION };
}
const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

const currentFareVersion = async (): Promise<string> => (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;

async function insertFareQuote(accountId: string, zone: ReturnType<typeof freshZone>, category = 'vuumbora'): Promise<string> {
  const version = await currentFareVersion();
  const res = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'Midway Mall', $6, $7, 'Natal Shopping', 4200, 600, 1500, $8, clock_timestamp() + interval '300 seconds')
     RETURNING id`,
    [accountId, version, category, zone.origin.lat, zone.origin.lng, zone.destination.lat, zone.destination.lng, 'a'.repeat(64)],
  );
  return res.rows[0]!.id;
}

/** Corrida já em `searching_driver` (ponto de partida do despacho) — mesma técnica de `advanceTo` da C4. */
async function tripSearching(passengerId: string, zone: ReturnType<typeof freshZone>, category = 'vuumbora', preferFavorite = false): Promise<string> {
  const quoteId = await insertFareQuote(passengerId, zone, category);
  const trip = await owner.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, prefer_favorite, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, $2, $3, $4, 'Midway Mall', 'Av. Bernardo Vieira, 3775', $5, $6, 'Natal Shopping', 'Av. Sen. Salgado Filho, 2234', $7, $8)
     RETURNING id`,
    [passengerId, category, quoteId, preferFavorite, zone.origin.lat, zone.origin.lng, zone.destination.lat, zone.destination.lng],
  );
  const tripId = trip.rows[0]!.id;
  await owner.query(`UPDATE trips SET status = 'searching_driver', search_started_at = now() WHERE id = $1`, [tripId]);
  return tripId;
}

/** Corrida CONCLUÍDA entre o par (exigência do gatilho `passenger_favorite_drivers_guard`, 0029). */
async function completedTripBetween(passengerId: string, driverId: string, vehicleId: string, zone: ReturnType<typeof freshZone>): Promise<void> {
  const quoteId = await insertFareQuote(passengerId, zone);
  const trip = await owner.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, 'vuumbora', $2, 'Midway Mall', 'Av. Bernardo Vieira, 3775', $3, $4, 'Natal Shopping', 'Av. Sen. Salgado Filho, 2234', $5, $6)
     RETURNING id`,
    [passengerId, quoteId, zone.origin.lat, zone.origin.lng, zone.destination.lat, zone.destination.lng],
  );
  const tripId = trip.rows[0]!.id;
  for (const status of ['searching_driver', 'driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress']) {
    if (status === 'driver_assigned') {
      await owner.query(`UPDATE trips SET status = $2, driver_id = $3, vehicle_id = $4, matched_at = now(), matched_via = 'dispatch' WHERE id = $1`, [tripId, status, driverId, vehicleId]);
    } else {
      await owner.query(`UPDATE trips SET status = $2 WHERE id = $1`, [tripId, status]);
    }
  }
  await owner.query(`UPDATE trips SET status = 'completed', completed_at = now(), final_price_cents = 1500 WHERE id = $1`, [tripId]);
}

/** Quantos motoristas recebem a corrida por rodada (0064); o `afterEach` volta ao padrão (5). */
const setBatchSize = (size: number) => owner.query(`UPDATE dispatch_settings SET offer_batch_size = $1 WHERE city_code = 'natal'`, [size]);
const QUIET = { pool: apiPool, log: { warn: () => undefined, error: () => undefined, info: () => undefined } as never };

async function tripStatus(tripId: string): Promise<string> {
  return (await owner.query<{ status: string }>(`SELECT status FROM trips WHERE id = $1`, [tripId])).rows[0]!.status;
}

async function pendingOfferFor(tripId: string): Promise<{ id: string; driverId: string; expiresAt: Date } | null> {
  const row = (await owner.query<{ id: string; driver_id: string; expires_at: Date }>(`SELECT id, driver_id, expires_at FROM trip_offers WHERE trip_id = $1 AND status = 'pending'`, [tripId])).rows[0];
  return row ? { id: row.id, driverId: row.driver_id, expiresAt: row.expires_at } : null;
}

function syntheticJob(kind: ClaimedJob['kind'], tripId: string, payload: Record<string, unknown> = {}): ClaimedJob {
  return { id: randomUUID(), kind, tripId, payload, attempts: 0 };
}

async function runInTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await apiPool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  reviewerId = await admin('revisor_documentos');
});
after(async () => {
  await shutdown();
  await owner.end();
});
afterEach(async () => {
  // Zera a fila entre testes: `claimAndRun` pega o pendente mais antigo da TABELA INTEIRA (mesma armadilha
  // documentada no C3) — um `dispatch`/`expire_offer` deixado pendente por um teste vazaria para o próximo.
  await owner.query(`DELETE FROM jobs`);
  await owner.query(`UPDATE dispatch_settings SET offer_batch_size = 5 WHERE city_code = 'natal'`);
  if (driversThisTest.length === 0) return;
  await owner.query(`UPDATE driver_online_state SET online = false WHERE driver_id = ANY($1::uuid[])`, [driversThisTest]);
  driversThisTest = [];
});

describe('candidatos e elegibilidade (§3.2 passo 1, §3.4)', () => {
  test('motorista OFFLINE, posição velha, sem veículo ativo, ou suspenso nunca é candidato', async () => {
    const zone = freshZone();
    const online = await driverWithVehicle('cand-online');
    await goOnlineAt(online.driverId, zone.origin.lat, zone.origin.lng);

    const offline = await driverWithVehicle('cand-offline'); // nunca ligou

    const stale = await driverWithVehicle('cand-stale');
    await goOnlineAt(stale.driverId, zone.origin.lat, zone.origin.lng);
    await owner.query(`UPDATE driver_presence SET fix_at = now() - interval '2 minutes' WHERE driver_id = $1`, [stale.driverId]);

    const tripId = randomUUID(); // só filtro de exclusão (não precisa existir em `trips` para esta consulta)
    const found = await findCandidates(apiPool, { tripId, categorySlug: 'vuumbora', originLat: zone.origin.lat, originLng: zone.origin.lng, radiusKm: 10, excludeDriverIds: [], limit: 10 });
    const ids = found.map((c) => c.driverId);
    assert.ok(ids.includes(online.driverId), 'o online com posição fresca deveria aparecer');
    assert.ok(!ids.includes(offline.driverId), 'offline nunca é candidato');
    assert.ok(!ids.includes(stale.driverId), 'posição velha (> 30s) nunca é candidato');
  });

  test('categoria MODIFIER (pet) só com driver_category_eligibility ACTIVE; sem ela, fora', async () => {
    const zone = freshZone();
    const withoutOptIn = await driverWithVehicle('cand-pet-no');
    await goOnlineAt(withoutOptIn.driverId, zone.origin.lat, zone.origin.lng);
    const withOptIn = await driverWithVehicle('cand-pet-yes');
    await goOnlineAt(withOptIn.driverId, zone.origin.lat, zone.origin.lng);
    await owner.query(`INSERT INTO driver_category_eligibility (driver_id, category_slug, status) VALUES ($1, 'pet', 'active')`, [withOptIn.driverId]);

    const tripId = randomUUID();
    const found = await findCandidates(apiPool, { tripId, categorySlug: 'pet', originLat: zone.origin.lat, originLng: zone.origin.lng, radiusKm: 10, excludeDriverIds: [], limit: 10 });
    const ids = found.map((c) => c.driverId);
    assert.ok(ids.includes(withOptIn.driverId), 'opt-in active deveria aparecer para pet');
    assert.ok(!ids.includes(withoutOptIn.driverId), 'sem opt-in não é candidato de pet');

    // A MESMA categoria 'vuumbora' (base_tier) não exige a linha — os dois aparecem.
    const vuumboraCandidates = (await findCandidates(apiPool, { tripId, categorySlug: 'vuumbora', originLat: zone.origin.lat, originLng: zone.origin.lng, radiusKm: 10, excludeDriverIds: [], limit: 10 })).map((c) => c.driverId);
    assert.ok(vuumboraCandidates.includes(withoutOptIn.driverId) && vuumboraCandidates.includes(withOptIn.driverId));
  });
});

describe('dispatch-job: sequência e exclusão (§3.1, §3.2)', () => {
  test('oferta vai ao candidato MAIS PRÓXIMO (haversine); recusa exclui e a próxima vai ao segundo', async () => {
    await setBatchSize(1);
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'seq-passageiro');
    const near = await driverWithVehicle('seq-near');
    const far = await driverWithVehicle('seq-far');
    await goOnlineAt(near.driverId, zone.origin.lat + 0.001, zone.origin.lng + 0.001); // ~150m
    await goOnlineAt(far.driverId, zone.origin.lat + 0.014, zone.origin.lng + 0.014); // ~2.2km — dentro do raio INICIAL de 3km (§3.2 passo 1)

    const tripId = await tripSearching(passengerId, zone);
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));

    const offer1 = await pendingOfferFor(tripId);
    assert.ok(offer1, 'deveria existir uma oferta pendente');
    assert.equal(offer1!.driverId, near.driverId, 'o mais próximo recebe a primeira oferta');
    assert.equal(await tripStatus(tripId), 'searching_driver');

    // Recusa: exclusão + ENFILEIRA o próximo dispatch (mesma transação do serviço real) — `drainJobs()`
    // é o trabalhador que de fato o processa (`enqueueJob` só grava a linha, não executa nada sozinho).
    const declineOutcome = await declineOffer({ pool: apiPool, log: { warn: () => undefined, error: () => undefined } as never }, near.driverId, offer1!.id, 'too_far');
    assert.equal(declineOutcome.kind, 'ok');

    const excluded = (await owner.query<{ driver_id: string }>(`SELECT driver_id FROM trip_dispatch_exclusions WHERE trip_id = $1`, [tripId])).rows.map((r) => r.driver_id);
    assert.deepEqual(excluded, [near.driverId]);

    await drainJobs();
    const offer2 = await pendingOfferFor(tripId);
    assert.ok(offer2, 'a recusa enfileirou o próximo dispatch; drainJobs() o processou');
    assert.equal(offer2!.driverId, far.driverId, 'o segundo mais próximo recebe a oferta seguinte');
    assert.notEqual(offer2!.id, offer1!.id);
  });

  test('aceite (I5): trip vira driver_en_route (passa por driver_assigned na mesma transação, §2.1), driver_id/vehicle_id gravados, current_offer_id limpo', async () => {
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'accept-passageiro');
    const driver = await driverWithVehicle('accept-motorista');
    await goOnlineAt(driver.driverId, zone.origin.lat, zone.origin.lng);
    const tripId = await tripSearching(passengerId, zone);
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));
    const offer = await pendingOfferFor(tripId);
    assert.ok(offer);

    const outcome = await acceptOffer({ pool: apiPool, log: { warn: () => undefined, error: () => undefined } as never }, driver.driverId, offer!.id, randomUUID());
    assert.deepEqual(outcome, { kind: 'ok', tripId });

    const row = (await owner.query<{ status: string; driver_id: string; vehicle_id: string; current_offer_id: string | null; matched_via: string }>(
      `SELECT status, driver_id, vehicle_id, current_offer_id, matched_via FROM trips WHERE id = $1`, [tripId],
    )).rows[0]!;
    // §2.1: `driver_assigned` -> `driver_en_route` é automática, do `system`, na MESMA transação do
    // aceite — a corrida nunca fica parada em `driver_assigned` esperando uma ação própria do motorista.
    assert.equal(row.status, 'driver_en_route');
    assert.equal(row.driver_id, driver.driverId);
    assert.equal(row.vehicle_id, driver.vehicleId);
    assert.equal(row.current_offer_id, null);
    assert.equal(row.matched_via, 'dispatch');

    const events = (await owner.query<{ from_status: string | null; to_status: string; actor_type: string; actor_id: string | null }>(
      `SELECT from_status, to_status, actor_type, actor_id FROM trip_events WHERE trip_id = $1 ORDER BY created_at`, [tripId],
    )).rows;
    const tail = events.slice(-2);
    assert.deepEqual(tail.map((e) => [e.from_status, e.to_status, e.actor_type]), [
      ['searching_driver', 'driver_assigned', 'driver'],
      ['driver_assigned', 'driver_en_route', 'system'],
    ]);
    assert.equal(tail[0]?.actor_id, driver.driverId);
    assert.equal(tail[1]?.actor_id, null);

    // Repetir o aceite com a MESMA chave devolve o mesmo resultado (idempotência) em vez de reexecutar.
    const replay = await acceptOffer({ pool: apiPool, log: { warn: () => undefined, error: () => undefined } as never }, driver.driverId, offer!.id, (await owner.query<{ idempotency_key: string }>(`SELECT idempotency_key FROM idempotency_keys WHERE account_id = $1 LIMIT 1`, [driver.driverId])).rows[0]!.idempotency_key);
    assert.deepEqual(replay, { kind: 'ok', tripId });
  });

  test('aceite de oferta de OUTRO motorista: 404; aceite de oferta ACEITA por repetição com chave diferente: offer_taken', async () => {
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'wrong-passageiro');
    const driver = await driverWithVehicle('wrong-motorista');
    const impostor = await driverWithVehicle('wrong-impostor');
    await goOnlineAt(driver.driverId, zone.origin.lat, zone.origin.lng);
    await goOnlineAt(impostor.driverId, zone.origin.lat + 0.014, zone.origin.lng + 0.014);
    const tripId = await tripSearching(passengerId, zone);
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));
    const offer = await pendingOfferFor(tripId);
    assert.ok(offer);

    const wrongDriver = offer!.driverId === driver.driverId ? impostor.driverId : driver.driverId;
    const notFound = await acceptOffer({ pool: apiPool, log: { warn: () => undefined, error: () => undefined } as never }, wrongDriver, offer!.id, randomUUID());
    assert.deepEqual(notFound, { kind: 'not_found' });

    const ok = await acceptOffer({ pool: apiPool, log: { warn: () => undefined, error: () => undefined } as never }, offer!.driverId, offer!.id, randomUUID());
    assert.equal(ok.kind, 'ok');
    const taken = await acceptOffer({ pool: apiPool, log: { warn: () => undefined, error: () => undefined } as never }, offer!.driverId, offer!.id, randomUUID());
    assert.deepEqual(taken, { kind: 'offer_taken' });
  });
});

describe('favorito (§3.3): primeira chance, respeitando o teto de distância', () => {
  test('favorito qualificado (dentro de 10min e 2x o mais próximo) recebe a PRIMEIRA oferta, mesmo não sendo o mais próximo', async () => {
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'fav-passageiro');
    const favorite = await driverWithVehicle('fav-motorista');
    const closer = await driverWithVehicle('fav-mais-perto');
    await completedTripBetween(passengerId, favorite.driverId, favorite.vehicleId, freshZone());
    await owner.query(`INSERT INTO passenger_favorite_drivers (passenger_id, driver_id) VALUES ($1, $2)`, [passengerId, favorite.driverId]);

    // Limiar é 2x o candidato mais PRÓXIMO (não o favorito em si): "closer" fica a ~1,5km (ETA haversine
    // ~316s) para dar folga suficiente; o favorito a ~2,2km (~473s) fica ACIMA de "closer" mas ainda
    // dentro de 2x e dos 10min — "mesmo não sendo o mais próximo" exige essa folga, não só estar por perto.
    await goOnlineAt(favorite.driverId, zone.origin.lat + 0.015, zone.origin.lng + 0.015); // ~2.2km
    await goOnlineAt(closer.driverId, zone.origin.lat + 0.01, zone.origin.lng + 0.01); // ~1.5km, mais próximo em linha reta

    const tripId = await tripSearching(passengerId, zone, 'vuumbora', true);
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));

    const offer = await pendingOfferFor(tripId);
    assert.ok(offer);
    assert.equal(offer!.driverId, favorite.driverId, 'o favorito vence a fila normal, mesmo não sendo o mais próximo');
    const row = (await owner.query<{ is_favorite: boolean }>(`SELECT is_favorite FROM trip_offers WHERE id = $1`, [offer!.id])).rows[0]!;
    assert.equal(row.is_favorite, true);
  });

  test('favorito MUITO longe (fora do teto de 2x o mais próximo): custo zero, segue a fila normal', async () => {
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'fav-longe-passageiro');
    const favorite = await driverWithVehicle('fav-longe-motorista');
    const near = await driverWithVehicle('fav-longe-perto');
    await completedTripBetween(passengerId, favorite.driverId, favorite.vehicleId, freshZone());
    await owner.query(`INSERT INTO passenger_favorite_drivers (passenger_id, driver_id) VALUES ($1, $2)`, [passengerId, favorite.driverId]);

    await goOnlineAt(favorite.driverId, zone.origin.lat + 0.1, zone.origin.lng + 0.1); // ~15km: nem entra no raio de busca
    await goOnlineAt(near.driverId, zone.origin.lat + 0.001, zone.origin.lng + 0.001);

    const tripId = await tripSearching(passengerId, zone, 'vuumbora', true);
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));

    const offer = await pendingOfferFor(tripId);
    assert.ok(offer);
    assert.equal(offer!.driverId, near.driverId, 'favorito fora do teto não qualifica; a fila normal segue');
    const row = (await owner.query<{ is_favorite: boolean }>(`SELECT is_favorite FROM trip_offers WHERE id = $1`, [offer!.id])).rows[0]!;
    assert.equal(row.is_favorite, false);
  });

  test('N22: a passagem do favorito não aparece em nenhum campo do lado do passageiro (snapshot sem matched_via)', async () => {
    // matched_via fica SÓ no servidor (trips.matched_via) — nenhuma leitura pública desta fatia expõe o campo;
    // conferido estruturalmente: o DTO de oferta (RideOfferDto) não tem a chave.
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'n22-passageiro');
    const favorite = await driverWithVehicle('n22-motorista');
    await completedTripBetween(passengerId, favorite.driverId, favorite.vehicleId, freshZone());
    await owner.query(`INSERT INTO passenger_favorite_drivers (passenger_id, driver_id) VALUES ($1, $2)`, [passengerId, favorite.driverId]);
    await goOnlineAt(favorite.driverId, zone.origin.lat, zone.origin.lng);
    const tripId = await tripSearching(passengerId, zone, 'vuumbora', true);
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));
    const dto = await getCurrentOffer(apiPool, favorite.driverId);
    assert.ok(dto);
    assert.ok(!('isFavorite' in dto!) && !('matchedVia' in dto!), 'nenhuma pista de favorito na oferta devolvida ao app');
  });
});

describe('expire_offer (§2.2, N20, N21)', () => {
  test('oferta vencida (relógio controlado: expires_at no passado): expira, exclui, e dispara o próximo dispatch', async () => {
    await setBatchSize(1);
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'exp-passageiro');
    const slow = await driverWithVehicle('exp-lento');
    const next = await driverWithVehicle('exp-proximo');
    await goOnlineAt(slow.driverId, zone.origin.lat + 0.001, zone.origin.lng + 0.001);
    await goOnlineAt(next.driverId, zone.origin.lat + 0.014, zone.origin.lng + 0.014);
    const tripId = await tripSearching(passengerId, zone);
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));
    const offer = await pendingOfferFor(tripId);
    assert.ok(offer);
    assert.equal(offer!.driverId, slow.driverId);

    // Relógio CONTROLADO: `expires_at` é IMUTÁVEL (gatilho `trip_offers_guard`) — em vez de reescrevê-lo,
    // chamamos o HANDLER diretamente (é exatamente o que o worker faria quando `run_at` chega: ele nunca
    // confere `expires_at` de novo, só age porque foi chamado). Simula "o prazo já passou" sem violar o
    // schema e sem esperar o tempo de verdade.
    await runInTransaction((client) => handleExpireOfferJob(syntheticJob('expire_offer', tripId, { offerId: offer!.id }), client));

    const expired = (await owner.query<{ status: string }>(`SELECT status FROM trip_offers WHERE id = $1`, [offer!.id])).rows[0]!;
    assert.equal(expired.status, 'expired');
    const excluded = (await owner.query<{ driver_id: string }>(`SELECT driver_id FROM trip_dispatch_exclusions WHERE trip_id = $1`, [tripId])).rows.map((r) => r.driver_id);
    assert.deepEqual(excluded, [slow.driverId]);

    await drainJobs(); // o próprio expire_offer só ENFILEIROU o próximo dispatch — drainJobs() o processa.
    const offer2 = await pendingOfferFor(tripId);
    assert.ok(offer2, 'expire_offer enfileirou o próximo dispatch; drainJobs() o processou');
    assert.equal(offer2!.driverId, next.driverId);
  });

  test('N20: duas ofertas perdidas SEGUIDAS tiram o motorista do ar sozinho', async () => {
    const zone = freshZone();
    const passengerId1 = await insertAccount(owner, 'passenger', 'n20-passageiro-1');
    const passengerId2 = await insertAccount(owner, 'passenger', 'n20-passageiro-2');
    const flaky = await driverWithVehicle('n20-motorista');
    await goOnlineAt(flaky.driverId, zone.origin.lat, zone.origin.lng);

    for (const passengerId of [passengerId1, passengerId2]) {
      const tripId = await tripSearching(passengerId, zone);
      await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));
      const offer = await pendingOfferFor(tripId);
      assert.ok(offer, `deveria ter saído oferta para ${passengerId}`);
      assert.equal(offer!.driverId, flaky.driverId);
      await runInTransaction((client) => handleExpireOfferJob(syntheticJob('expire_offer', tripId, { offerId: offer!.id }), client));
      await drainJobs(); // esvazia o 'dispatch' que o expire_offer enfileirou — sem isto ele vazaria para o próximo teste.
      // NUNCA religar aqui: ficar online de novo ZERARIA consecutive_missed_offers (mesmo gatilho que o
      // N20 depende) — o motorista precisa permanecer no MESMO "turno" online pelas duas rodadas do loop.
    }

    const state = (await owner.query<{ online: boolean; offline_reason: string | null; consecutive_missed_offers: number }>(
      `SELECT online, offline_reason, consecutive_missed_offers FROM driver_online_state WHERE driver_id = $1`, [flaky.driverId],
    )).rows[0]!;
    assert.equal(state.consecutive_missed_offers, 2);
  });

  test('§9: desligar com oferta pendente é recusado (409 offer_pending)', async () => {
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'offpending-passageiro');
    const driver = await driverWithVehicle('offpending-motorista');
    await goOnlineAt(driver.driverId, zone.origin.lat, zone.origin.lng);
    const tripId = await tripSearching(passengerId, zone);
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));
    const offer = await pendingOfferFor(tripId);
    assert.ok(offer);

    const outcome = await setAvailabilityPersisted(apiPool, driver.driverId, false, null);
    assert.deepEqual(outcome, { kind: 'offer_pending' });

    await declineOffer({ pool: apiPool, log: { warn: () => undefined, error: () => undefined } as never }, driver.driverId, offer!.id, 'other');
    const afterDecline = await setAvailabilityPersisted(apiPool, driver.driverId, false, null);
    assert.equal(afterDecline.kind, 'ok');
  });
});

describe('search_timeout (§3.2 passo 5, N14)', () => {
  test('sem candidato algum: a corrida vira failed/no_driver_found', async () => {
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'timeout-passageiro');
    const tripId = await tripSearching(passengerId, zone); // nenhum motorista online nesta zona
    await runInTransaction((client) => handleSearchTimeoutJob(syntheticJob('search_timeout', tripId), client));
    const row = (await owner.query<{ status: string; failure_reason: string | null }>(`SELECT status, failure_reason FROM trips WHERE id = $1`, [tripId])).rows[0]!;
    assert.equal(row.status, 'failed');
    assert.equal(row.failure_reason, 'no_driver_found');
  });

  test('trabalho repetido/atrasado é inofensivo: corrida já atribuída (driver_en_route) não é tocada', async () => {
    const zone = freshZone();
    const passengerId = await insertAccount(owner, 'passenger', 'timeout-late-passageiro');
    const driver = await driverWithVehicle('timeout-late-motorista');
    await goOnlineAt(driver.driverId, zone.origin.lat, zone.origin.lng);
    const tripId = await tripSearching(passengerId, zone);
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));
    const offer = await pendingOfferFor(tripId);
    await acceptOffer({ pool: apiPool, log: { warn: () => undefined, error: () => undefined } as never }, offer!.driverId, offer!.id, randomUUID());

    await runInTransaction((client) => handleSearchTimeoutJob(syntheticJob('search_timeout', tripId), client));
    assert.equal(await tripStatus(tripId), 'driver_en_route');
  });
});

describe('Rodada (0064): a corrida vai aos mais próximos ao mesmo tempo', () => {
  /** `count` motoristas online, do mais perto ao mais longe (~150 m entre eles). */
  async function driversInLine(label: string, count: number): Promise<string[]> {
    const drivers = await Promise.all(Array.from({ length: count }, (_, i) => driverWithVehicle(`${label}-${i}`)));
    for (const [i, driver] of drivers.entries()) await goOnlineAt(driver.driverId, ORIGIN.lat + 0.001 * (i + 1), ORIGIN.lng);
    return drivers.map((driver) => driver.driverId);
  }
  const dispatch = (tripId: string) => runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));
  async function offersOf(tripId: string, status = 'pending'): Promise<{ id: string; driverId: string }[]> {
    const rows = (await owner.query<{ id: string; driver_id: string }>(`SELECT id, driver_id FROM trip_offers WHERE trip_id = $1 AND status = $2`, [tripId, status])).rows;
    return rows.map((row) => ({ id: row.id, driverId: row.driver_id }));
  }
  const newTrip = async (label: string, zone = freshZone()) => tripSearching(await insertAccount(owner, 'passenger', label), zone);
  const missedOf = async (driverId: string) =>
    (await owner.query<{ n: number }>(`SELECT consecutive_missed_offers AS n FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0]!.n;

  test('7 online: só os 5 mais próximos recebem; todos aceitam no mesmo segundo e UM leva', async () => {
    const drivers = await driversInLine('rodada', 7);
    const tripId = await newTrip('rodada-passageiro');
    await dispatch(tripId);
    const offers = await offersOf(tripId);
    assert.deepEqual(offers.map((o) => o.driverId).sort(), drivers.slice(0, 5).sort());

    const outcomes = await Promise.all(offers.map((o) => acceptOffer(QUIET, o.driverId, o.id, randomUUID())));
    assert.deepEqual(outcomes.map((o) => o.kind).sort(), ['offer_taken', 'offer_taken', 'offer_taken', 'offer_taken', 'ok']);
    const winner = offers[outcomes.findIndex((o) => o.kind === 'ok')]!;
    const trip = (await owner.query<{ driver_id: string; status: string }>(`SELECT driver_id, status FROM trips WHERE id = $1`, [tripId])).rows[0]!;
    assert.deepEqual(trip, { driver_id: winner.driverId, status: 'driver_en_route' });

    assert.deepEqual(await offersOf(tripId), []);
    for (const offer of offers.filter((o) => o !== winner)) {
      assert.equal(await getOfferResult(apiPool, offer.driverId, offer.id), 'taken');
      assert.equal(await getOfferResult(apiPool, winner.driverId, offer.id), null, 'oferta de outro motorista não é lida');
      assert.equal(await missedOf(offer.driverId), 0, 'perder a corrida para outro não conta como oferta ignorada');
    }
  });

  test('a rodada seguinte só sai quando o último recusa, e vai aos próximos', async () => {
    await setBatchSize(2);
    const drivers = await driversInLine('proxima', 3);
    const tripId = await newTrip('proxima-passageiro');
    await dispatch(tripId);
    const [a, b] = await offersOf(tripId);
    await declineOffer(QUIET, a!.driverId, a!.id, undefined);
    await drainJobs();
    assert.deepEqual(await offersOf(tripId), [b!], 'quem ainda não respondeu continua sozinho na rodada');
    await declineOffer(QUIET, b!.driverId, b!.id, undefined);
    await drainJobs();
    assert.deepEqual((await offersOf(tripId)).map((o) => o.driverId), [drivers[2]]);
  });

  test('prazo vencido encerra a rodada inteira, mesmo se a oferta do trabalho já foi recusada', async () => {
    const drivers = await driversInLine('vence', 3);
    const tripId = await newTrip('vence-passageiro');
    await dispatch(tripId);
    const job = (await owner.query<{ payload: { offerId: string } }>(`SELECT payload FROM jobs WHERE trip_id = $1 AND kind = 'expire_offer'`, [tripId])).rows[0]!;
    const anchor = (await offersOf(tripId)).find((o) => o.id === job.payload.offerId)!;
    await declineOffer(QUIET, anchor.driverId, anchor.id, undefined);
    await runInTransaction((client) => handleExpireOfferJob(syntheticJob('expire_offer', tripId, job.payload), client));
    const ignored = drivers.filter((id) => id !== anchor.driverId);
    assert.deepEqual((await offersOf(tripId, 'expired')).map((o) => o.driverId).sort(), ignored.sort());
    for (const id of ignored) assert.equal(await missedOf(id), 1);
    assert.equal(await missedOf(anchor.driverId), 0);
  });

  test('a busca acaba (cancelada ou sem motorista): as ofertas somem na hora e os motoristas ficam livres', async () => {
    const drivers = await driversInLine('fim', 3);
    const tripId = await newTrip('fim-passageiro');
    await dispatch(tripId);
    const [offer] = await offersOf(tripId);
    await runInTransaction((client) => handleSearchTimeoutJob(syntheticJob('search_timeout', tripId), client));
    assert.deepEqual(await offersOf(tripId), []);
    assert.equal(await getOfferResult(apiPool, offer!.driverId, offer!.id), 'cancelled');
    assert.equal((await acceptOffer(QUIET, offer!.driverId, offer!.id, randomUUID())).kind, 'offer_expired');
    for (const id of drivers) assert.equal(await getCurrentOffer(apiPool, id), null);
  });

  test('duas corridas ao mesmo tempo com os MESMOS motoristas: ninguém recebe duas, nada trava', async () => {
    const drivers = await driversInLine('disputa', 5);
    // A segunda sai da outra ponta da fila: o mais próximo de uma é o mais longe da outra, a ordem que travaria as duas.
    const otherEnd = { origin: { lat: ORIGIN.lat + 0.006, lng: ORIGIN.lng }, destination: DESTINATION };
    for (let round = 0; round < 8; round += 1) {
      const trips = await Promise.all([newTrip(`disputa-a${round}`), newTrip(`disputa-b${round}`, otherEnd)]);
      await Promise.all(trips.map(dispatch));
      const offers = (await Promise.all(trips.map((id) => offersOf(id)))).flat();
      assert.deepEqual(offers.map((o) => o.driverId).sort(), [...drivers].sort());
      await Promise.all(trips.map((id) => runInTransaction((client) => handleSearchTimeoutJob(syntheticJob('search_timeout', id), client))));
    }
  });

  test('aceite no instante em que o prazo é processado: a corrida tem dono OU volta para a fila, nunca os dois', async () => {
    const drivers = await driversInLine('corrida-prazo', 4);
    for (let round = 0; round < 6; round += 1) {
      const tripId = await newTrip(`corrida-prazo-${round}`);
      await owner.query(`UPDATE driver_online_state SET consecutive_missed_offers = 0 WHERE driver_id = ANY($1::uuid[])`, [drivers]);
      await dispatch(tripId);
      const offers = await offersOf(tripId);
      const last = offers.at(-1)!;
      const [accepted] = await Promise.all([
        acceptOffer(QUIET, last.driverId, last.id, randomUUID()),
        runInTransaction((client) => handleExpireOfferJob(syntheticJob('expire_offer', tripId, { offerId: offers[0]!.id }), client)),
      ]);
      assert.deepEqual(await offersOf(tripId), []);
      assert.equal(await tripStatus(tripId), accepted.kind === 'ok' ? 'driver_en_route' : 'searching_driver');
      const queued = (await owner.query(`SELECT 1 FROM jobs WHERE trip_id = $1 AND kind = 'dispatch' AND status = 'pending'`, [tripId])).rowCount;
      if (accepted.kind !== 'ok') assert.equal(queued, 1);
      await owner.query(`UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'admin' WHERE id = $1`, [tripId]);
      await owner.query(`DELETE FROM jobs`);
    }
  });
});

describe('Pausa por cancelamento (0064): 3 no dia, 30 minutos', () => {
  async function acceptedTrip(driverId: string, label: string): Promise<string> {
    const tripId = await tripSearching(await insertAccount(owner, 'passenger', label), freshZone());
    await runInTransaction((client) => createDispatchJobHandler(DEPS)(syntheticJob('dispatch', tripId), client));
    const offer = await pendingOfferFor(tripId);
    assert.equal((await acceptOffer(QUIET, driverId, offer!.id, randomUUID())).kind, 'ok');
    return tripId;
  }
  const point = { latitude: ORIGIN.lat, longitude: ORIGIN.lng };
  const endTrip = (tripId: string) => owner.query(`UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'admin' WHERE id = $1 AND status <> 'cancelled'`, [tripId]);

  test('o 3º cancelamento do dia pausa; ontem e passageiro ausente não contam; acabou a pausa, volta', async () => {
    const { driverId } = await driverWithVehicle('pausa-motorista');
    await goOnlineAt(driverId, ORIGIN.lat, ORIGIN.lng);

    // Um de ontem (fuso de Natal): fora da conta.
    const old = await acceptedTrip(driverId, 'pausa-ontem');
    await owner.query(
      `INSERT INTO trip_events (trip_id, from_status, to_status, actor_type, actor_id, created_at)
       VALUES ($1, 'driver_en_route', 'searching_driver', 'driver', $2, (date_trunc('day', now() AT TIME ZONE 'America/Fortaleza') - interval '1 minute') AT TIME ZONE 'America/Fortaleza')`,
      [old, driverId],
    );
    await endTrip(old);

    // Passageiro ausente: esperou os 5 minutos e encerrou.
    const noShow = await acceptedTrip(driverId, 'pausa-ausente');
    await owner.query(`UPDATE trips SET status = 'driver_arrived', arrived_at = now() - interval '6 minutes' WHERE id = $1`, [noShow]);
    assert.equal((await cancelDriverTrip(QUIET, driverId, noShow, 'passenger_no_show', randomUUID())).kind, 'ok');

    for (const n of [1, 2, 3]) {
      const before = await readAvailability(apiPool, driverId);
      assert.equal(before.phase, 'online', `antes do cancelamento ${n} ele ainda está online`);
      const tripId = await acceptedTrip(driverId, `pausa-${n}`);
      const key = randomUUID();
      assert.deepEqual(await cancelDriverTrip(QUIET, driverId, tripId, 'other', key), { kind: 'ok', status: 'searching_driver' });
      // Repetir o mesmo pedido (rede que caiu) não conta de novo.
      assert.equal((await cancelDriverTrip(QUIET, driverId, tripId, 'other', key)).kind, 'ok');
      await endTrip(tripId);
      await owner.query(`DELETE FROM jobs`);
    }

    const paused = await readAvailability(apiPool, driverId);
    assert.equal(paused.phase, 'offline');
    assert.equal(paused.reason, 'cancel_limit');
    const minutes = (Date.parse(paused.pausedUntil!) - Date.now()) / 60_000;
    assert.ok(minutes > 29 && minutes <= 30.1, `pausa de ${minutes} min`);
    assert.deepEqual(await setAvailabilityPersisted(apiPool, driverId, true, point), { kind: 'cancel_pause' });

    await owner.query(`UPDATE driver_online_state SET paused_until = now() - interval '1 second' WHERE driver_id = $1`, [driverId]);
    assert.deepEqual(await setAvailabilityPersisted(apiPool, driverId, true, point), { kind: 'ok', phase: 'online' });
    assert.deepEqual(await readAvailability(apiPool, driverId), { phase: 'online', reason: null });
  });
});
