/**
 * Núcleo da corrida (migração 0027, fatia C1 de docs/plano-m5.md §10), no banco real.
 *
 * Cada invariante (I1-I7) e a N15 têm teste NEGATIVO: o banco RECUSA a violação, não "o código evita chegar lá".
 * As regras de gatilho rodam com a credencial DONA (superusuário nos testes): só o gatilho pode recusar ali, então
 * o teste prova a camada 1 (vale até para o dono), não o privilégio — a camada 2 (REVOKE) é provada em
 * `runtime-role.test.ts`. I1-I4 são índices únicos parciais: a credencial não importa, nenhum vale até para o dono.
 *
 * O banco persiste entre execuções: e-mails, CPFs e placas são aleatórios. I4 limita UMA corrida não-terminal por
 * passageiro — por isso cada teste que precisa de passageiro cria o PRÓPRIO (nunca reaproveita um de outro teste).
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { after, before, describe, test } from 'node:test';
import { prepararBanco } from '../src/migrate.js';
import { shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const SIGNATURE = 'a'.repeat(64);
type Db = Pick<pg.Pool, 'query'>;

type Failure = { code?: string; constraint?: string };
/** A promessa tem de falhar com este SQLSTATE (e, se dito, esta restrição): nunca "falhou por qualquer motivo". */
async function rejectsWith(promise: Promise<unknown>, code: string, constraint?: string): Promise<void> {
  await assert.rejects(promise, (err: Failure) => {
    assert.equal(err.code, code, `SQLSTATE esperado ${code}, veio ${err.code}`);
    if (constraint !== undefined) assert.equal(err.constraint, constraint);
    return true;
  });
}

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const randomPlate = () => `${letters(3)}${digits(1)}${letters(1)}${digits(2)}`;
/** CPF válido aleatório (dígitos verificadores certos), mesmo gerador de driver-documents-db.test.ts. */
function randomCpf(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (d.every((x) => x === d[0])) d[0] = (d[0]! + 1) % 10;
  for (const len of [9, 10]) d.push(((d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0) * 10) % 11) % 10);
  return d.join('');
}
const isoDaysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const VALID_UNTIL = isoDaysFromNow(300);

const newPassenger = (label = 'passageiro') => insertAccount(owner, 'passenger', label);

async function admin(role: string): Promise<string> {
  const res = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, `$2b$04$${'x'.repeat(53)}`, role],
  );
  return res.rows[0]!.id;
}

/**
 * Motorista APROVADO (status 'approved') com veículo ATIVO e os 5 documentos federais aprovados — é o único
 * caminho real até `approved` (`drivers_guard`/0024-0025: exige `driver_approval_blockers()` vazio). Mesma
 * sequência de `driver-documents-db.test.ts` (`fullyDocumentedDriver`), resumida ao que este arquivo precisa:
 * conta verificada -> candidatura aprovada -> `link_driver_application` (nasce `pending`) -> etapa 2 -> veículo
 * -> upload+submit+approve dos 5 tipos -> só então `status = 'approved'`.
 */
async function approvedDriverWithVehicle(label: string, reviewerId: string): Promise<{ driverId: string; vehicleId: string }> {
  const driverId = await insertAccount(owner, 'driver', label);
  const email = (
    await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [driverId])
  ).rows[0]!.email;
  await owner.query(
    `INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`,
    [email],
  );
  const linked = await owner.query<{ result: string; driver_status: string | null }>(`SELECT * FROM link_driver_application($1, $2)`, [driverId, 'natal']);
  assert.deepEqual(linked.rows[0], { result: 'linked', driver_status: 'pending' }, 'fixture: vínculo do motorista');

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
      doc.rows[0]!.id,
      reviewerId,
      ['cnh', 'crlv', 'criminal_record'].includes(type) ? VALID_UNTIL : null,
    ]);
  }

  await owner.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [driverId]);
  return { driverId, vehicleId };
}

const currentFareVersion = async (): Promise<string> =>
  (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;

// Midway Mall -> Natal Shopping: dentro da área de serviço semeada pela 0026.
const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

/** Cotação fechada (D-06), pronta para virar pedido: 1500 cents, categoria pedida, acima do mínimo (810/1110). */
async function insertFareQuote(accountId: string, category = 'vuumbora'): Promise<string> {
  const versionId = await currentFareVersion();
  const res = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'Midway Mall', $6, $7, 'Natal Shopping', 4200, 600, 1500, $8,
             clock_timestamp() + interval '300 seconds')
     RETURNING id`,
    [accountId, versionId, category, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, SIGNATURE],
  );
  return res.rows[0]!.id;
}

interface NewTrip {
  readonly passengerId: string;
  readonly category?: string;
  readonly fareQuoteId?: string;
}

/** Corrida nova, em `requested` (a fase em que toda corrida nasce). */
async function insertTrip(db: Db, input: NewTrip): Promise<string> {
  const category = input.category ?? 'vuumbora';
  const fareQuoteId = input.fareQuoteId ?? (await insertFareQuote(input.passengerId, category));
  const res = await db.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, $2, $3, 'Midway Mall', 'Av. Bernardo Vieira, 3775, Tirol, Natal - RN', $4, $5,
             'Natal Shopping', 'Av. Sen. Salgado Filho, 2234, Candelária, Natal - RN', $6, $7)
     RETURNING id`,
    [input.passengerId, category, fareQuoteId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
  return res.rows[0]!.id;
}

/**
 * Muda o status. Fases terminais exigem campos junto (CHECK: `trips_cancelled_has_fields`,
 * `trips_completed_has_fields`, `trips_failed_has_reason`) — aqui são supridos com valores mínimos plausíveis,
 * do mesmo jeito que a função única do servidor (C4) vai fazer na mesma transação da transição.
 */
function setStatus(db: Db, tripId: string, status: string): Promise<unknown> {
  if (status === 'cancelled') {
    return db.query(`UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'system' WHERE id = $1`, [tripId]);
  }
  if (status === 'completed') {
    return db.query(`UPDATE trips SET status = 'completed', completed_at = now(), final_price_cents = 1500, engaged_seconds = 600 WHERE id = $1`, [tripId]);
  }
  if (status === 'failed') {
    return db.query(`UPDATE trips SET status = 'failed', failure_reason = 'no_driver_found' WHERE id = $1`, [tripId]);
  }
  return db.query(`UPDATE trips SET status = $2 WHERE id = $1`, [tripId, status]);
}

async function insertOffer(db: Db, tripId: string, driverId: string, ttlSeconds = 15): Promise<string> {
  const res = await db.query<{ id: string }>(
    `INSERT INTO trip_offers (trip_id, driver_id, expires_at) VALUES ($1, $2, clock_timestamp() + ($3 || ' seconds')::interval) RETURNING id`,
    [tripId, driverId, ttlSeconds],
  );
  return res.rows[0]!.id;
}

/** Aceite atômico (§3.1, I5): os DOIS UPDATE condicionais da mesma transação que o C4 vai implementar. */
async function tryAccept(db: pg.PoolClient, tripId: string, offerId: string, driverId: string, vehicleId: string): Promise<{ offerRows: number; tripRows: number }> {
  const offerUpd = await db.query(
    `UPDATE trip_offers SET status = 'accepted' WHERE id = $1 AND driver_id = $2 AND status = 'pending' AND expires_at > clock_timestamp()`,
    [offerId, driverId],
  );
  const tripUpd = await db.query(
    `UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3, matched_at = now(), matched_via = 'dispatch', current_offer_id = $4
      WHERE id = $1 AND status = 'searching_driver' AND current_offer_id = $4`,
    [tripId, driverId, vehicleId, offerId],
  );
  return { offerRows: offerUpd.rowCount ?? 0, tripRows: tripUpd.rowCount ?? 0 };
}

let reviewerId = '';

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  reviewerId = await admin('revisor_documentos');
});
after(async () => {
  await shutdown();
  await owner.end();
});

describe('trips: pedido nasce correto', () => {
  test('INSERT nasce em requested, state_seq = 1, e o PIN é aceito desde o pedido (N16)', async () => {
    const tripId = await insertTrip(owner, { passengerId: await newPassenger() });
    const row = (await owner.query<{ status: string; state_seq: number }>('SELECT status, state_seq FROM trips WHERE id = $1', [tripId])).rows[0]!;
    assert.deepEqual(row, { status: 'requested', state_seq: 1 });
    // N16: o PIN nasce junto (a API grava os dois na mesma transação do pedido; aqui só confere o formato do banco).
    await owner.query(`INSERT INTO trip_pickup_codes (trip_id, code) VALUES ($1, '0482')`, [tripId]);
    await rejectsWith(owner.query(`INSERT INTO trip_pickup_codes (trip_id, code) VALUES ($1, '482')`, [randomUUID()]), '23514');
  });
});

describe('N15: a categoria do pedido é imutável', () => {
  test('UPDATE de category_slug é recusado, mesmo para o dono', async () => {
    const tripId = await insertTrip(owner, { passengerId: await newPassenger(), category: 'conforto' });
    await rejectsWith(owner.query(`UPDATE trips SET category_slug = 'vuumbora' WHERE id = $1`, [tripId]), '42501', 'trips_category_immutable');
    // Passageiro, cotação e o instante do pedido também — "pedido novo" é a única saída (N15).
    const other = await newPassenger('outro');
    await rejectsWith(owner.query(`UPDATE trips SET passenger_id = $2 WHERE id = $1`, [tripId, other]), '42501', 'trips_category_immutable');
  });
});

describe('I6: transição fora do grafo é recusada mesmo se um bug passar', () => {
  test('requested -> completed direto (pulando toda a máquina de estados) é recusado', async () => {
    const tripId = await insertTrip(owner, { passengerId: await newPassenger() });
    await rejectsWith(owner.query(`UPDATE trips SET status = 'completed' WHERE id = $1`, [tripId]), '23514', 'trips_transition_guard');
  });

  test('o grafo semeado tem a aresta de N18 (in_progress -> cancelled, admin/sistema) e NÃO tem o caminho inverso', async () => {
    const rows = (await owner.query<{ to_status: string }>(`SELECT to_status FROM trip_status_transitions WHERE from_status = 'in_progress' ORDER BY 1`)).rows;
    assert.deepEqual(rows.map((r) => r.to_status), ['cancelled', 'completed']);
    assert.equal((await owner.query(`SELECT 1 FROM trip_status_transitions WHERE from_status = 'completed'`)).rowCount, 0, 'fase terminal não tem saída');
  });

  test('transições válidas, uma por uma, incrementam state_seq a cada passo (nunca a aplicação)', async () => {
    const tripId = await insertTrip(owner, { passengerId: await newPassenger() });
    for (const status of ['searching_driver', 'cancelled']) {
      await setStatus(owner, tripId, status);
    }
    assert.equal((await owner.query<{ s: number }>('SELECT state_seq AS s FROM trips WHERE id = $1', [tripId])).rows[0]!.s, 3);
  });
});

describe('I1/I2: no máximo uma oferta pendente por corrida e por motorista', () => {
  test('I1: segunda oferta PENDENTE para a MESMA corrida é recusada (23505)', async () => {
    const tripId = await insertTrip(owner, { passengerId: await newPassenger() });
    await setStatus(owner, tripId, 'searching_driver');
    const d1 = await approvedDriverWithVehicle('i1-d1', reviewerId);
    const d2 = await approvedDriverWithVehicle('i1-d2', reviewerId);
    await insertOffer(owner, tripId, d1.driverId);
    await rejectsWith(insertOffer(owner, tripId, d2.driverId), '23505');
    // Prova por mutação: a MESMA corrida aceita uma SEGUNDA oferta pendente se a primeira não é mais pendente.
    await owner.query(`UPDATE trip_offers SET status = 'revoked', revoked_reason = 'cancelled' WHERE trip_id = $1`, [tripId]);
    await assert.doesNotReject(insertOffer(owner, tripId, d2.driverId), 'liberada a vaga, uma nova oferta pendente é aceita');
  });

  test('I2: o MESMO motorista não recebe duas ofertas pendentes (de corridas diferentes) ao mesmo tempo', async () => {
    const driver = await approvedDriverWithVehicle('i2-d', reviewerId);
    const trip1 = await insertTrip(owner, { passengerId: await newPassenger() });
    const trip2 = await insertTrip(owner, { passengerId: await newPassenger() });
    await setStatus(owner, trip1, 'searching_driver');
    await setStatus(owner, trip2, 'searching_driver');
    await insertOffer(owner, trip1, driver.driverId);
    await rejectsWith(insertOffer(owner, trip2, driver.driverId), '23505');
  });
});

describe('I3/I4: no máximo uma corrida ativa por motorista e não terminal por passageiro', () => {
  test('I3: o MESMO motorista não fica driver_assigned em duas corridas ao mesmo tempo', async () => {
    const driver = await approvedDriverWithVehicle('i3-d', reviewerId);
    const trip1 = await insertTrip(owner, { passengerId: await newPassenger() });
    const trip2 = await insertTrip(owner, { passengerId: await newPassenger() });
    await setStatus(owner, trip1, 'searching_driver');
    await setStatus(owner, trip2, 'searching_driver');
    await owner.query(`UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3 WHERE id = $1`, [trip1, driver.driverId, driver.vehicleId]);
    await rejectsWith(
      owner.query(`UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3 WHERE id = $1`, [trip2, driver.driverId, driver.vehicleId]),
      '23505',
    );
    // Prova por mutação: liberando a primeira corrida (volta pra busca, driver_id limpo), a segunda consegue atribuir.
    await owner.query(`UPDATE trips SET status = 'searching_driver', driver_id = NULL, vehicle_id = NULL WHERE id = $1`, [trip1]);
    await assert.doesNotReject(
      owner.query(`UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3 WHERE id = $1`, [trip2, driver.driverId, driver.vehicleId]),
    );
  });

  test('I4: o MESMO passageiro não tem duas corridas NÃO TERMINAIS ao mesmo tempo', async () => {
    const passenger = await newPassenger('i4-ocupado');
    await insertTrip(owner, { passengerId: passenger }); // nasce em requested: já é não-terminal
    await rejectsWith(insertTrip(owner, { passengerId: passenger }), '23505');
  });

  test('I4: corrida TERMINAL (cancelled) não impede uma corrida nova do mesmo passageiro', async () => {
    const passenger = await newPassenger('i4-livre');
    const trip1 = await insertTrip(owner, { passengerId: passenger });
    await setStatus(owner, trip1, 'cancelled');
    await assert.doesNotReject(insertTrip(owner, { passengerId: passenger }));
  });
});

describe('I5: o aceite só vence se a oferta ainda é a vigente', () => {
  test('a MESMA oferta aceita duas vezes (corrida/replay): só a primeira atribui, a repetição é zero linhas', async () => {
    const d1 = await approvedDriverWithVehicle('i5-d1', reviewerId);
    const tripId = await insertTrip(owner, { passengerId: await newPassenger() });
    await setStatus(owner, tripId, 'searching_driver');
    const offerId = await insertOffer(owner, tripId, d1.driverId);
    await owner.query(`UPDATE trips SET current_offer_id = $2 WHERE id = $1`, [tripId, offerId]);

    const c1 = await owner.connect();
    const c2 = await owner.connect();
    try {
      await c1.query('BEGIN');
      await c2.query('BEGIN');
      // c1 aceita primeiro e ainda não comitou: c2 (mesma oferta, "replay"/corrida) tenta o MESMO aceite.
      const r1 = await tryAccept(c1, tripId, offerId, d1.driverId, d1.vehicleId);
      assert.deepEqual(r1, { offerRows: 1, tripRows: 1 }, 'o primeiro aceite vence as duas condições');
      await c1.query('COMMIT');

      // Depois do commit de c1, a oferta não está mais pending: a repetição (idempotência/retry) não atribui de novo.
      const r2 = await tryAccept(c2, tripId, offerId, d1.driverId, d1.vehicleId);
      assert.deepEqual(r2, { offerRows: 0, tripRows: 0 }, 'oferta já aceita: zero linhas, 409 offer_taken na API');
    } finally {
      // SEMPRE desfazer antes de soltar a conexão: um assert que falha entre o BEGIN e o COMMIT/ROLLBACK deixaria a
      // transação aberta na conexão devolvida ao pool, e o próximo teste a herdaria (medido: foi o que aconteceu
      // antes desta correção — o teste seguinte via efeito fantasma de uma transação nunca fechada).
      await c1.query('ROLLBACK').catch(() => undefined);
      await c2.query('ROLLBACK').catch(() => undefined);
      c1.release();
      c2.release();
    }
  });

  test('aceite de oferta VENCIDA (expires_at no passado): a condição de prazo falha SÓ no UPDATE da oferta — a API '
    + 'tem de olhar as DUAS contagens antes de comitar, senão a corrida fica atribuída com a oferta já vencida', async () => {
    const d1 = await approvedDriverWithVehicle('i5-vencida', reviewerId);
    const tripId = await insertTrip(owner, { passengerId: await newPassenger() });
    await setStatus(owner, tripId, 'searching_driver');
    // trip_offers_ttl exige expires_at > created_at (não nasce já vencida); e expires_at é imutável depois (trigger).
    // Então nasce com TTL mínimo e o teste espera vencer — mede o relógio do banco, não o do processo de teste.
    const offerId = await insertOffer(owner, tripId, d1.driverId, 1);
    await owner.query(`UPDATE trips SET current_offer_id = $2 WHERE id = $1`, [tripId, offerId]);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const c = await owner.connect();
    try {
      await c.query('BEGIN');
      const r = await tryAccept(c, tripId, offerId, d1.driverId, d1.vehicleId);
      assert.equal(r.offerRows, 0, 'a oferta vencida recusa o UPDATE dela (expires_at > clock_timestamp() falha)');
      // A corrida AINDA casa (status='searching_driver' e current_offer_id=$offerId não mudaram) — é exatamente
      // por isso que I5 exige a API checar as DUAS contagens antes de comitar: só a oferta não basta.
      assert.equal(r.tripRows, 1, 'sem o offerRows=0 como sinal, a API teria comitado a corrida com oferta vencida');
    } finally {
      await c.query('ROLLBACK').catch(() => undefined); // é o ROLLBACK (por offerRows=0) que I5 exige da API
      c.release();
    }
    const after = (await owner.query<{ status: string; driver_id: string | null }>('SELECT status, driver_id FROM trips WHERE id = $1', [tripId])).rows[0]!;
    assert.deepEqual(after, { status: 'searching_driver', driver_id: null }, 'desfeito: nada da oferta vencida foi comitado');
  });
});

describe('I7: trip_events é append-only (UPDATE/DELETE recusados, vale até para o dono)', () => {
  test('UPDATE e DELETE são recusados', async () => {
    const tripId = await insertTrip(owner, { passengerId: await newPassenger() });
    const ev = await owner.query<{ id: string }>(
      `INSERT INTO trip_events (trip_id, from_status, to_status, actor_type, reason) VALUES ($1, NULL, 'requested', 'system', 'pedido') RETURNING id`,
      [tripId],
    );
    await rejectsWith(owner.query(`UPDATE trip_events SET reason = 'adulterado' WHERE id = $1`, [ev.rows[0]!.id]), '42501');
    await rejectsWith(owner.query(`DELETE FROM trip_events WHERE id = $1`, [ev.rows[0]!.id]), '42501');
  });

  // TRUNCATE não tem gatilho de propósito (mesmo desenho de account_consents/0019): `trip_events` é alcançada por
  // `TRUNCATE accounts CASCADE` (accounts -> trips -> trip_events), que os testes de identidade usam para resetar
  // estado — um gatilho de TRUNCATE quebraria esse CASCADE inteiro (medido: foi o que aconteceu antes desta
  // correção). A defesa contra TRUNCATE é só de privilégio: `runtime-role.test.ts` prova que a API nunca a tem.
  // Não executamos TRUNCATE real aqui — é tabela compartilhada pela suíte inteira (e por quem mais estiver com o
  // banco aberto); confirmamos pelo catálogo que a tabela não tem gatilho de TRUNCATE.
  test('sem gatilho de TRUNCATE (a defesa é só de privilégio, camada 2)', async () => {
    const rows = (
      await owner.query<{ tgtype: number }>(`SELECT tgtype FROM pg_trigger WHERE tgrelid = 'trip_events'::regclass AND NOT tgisinternal`)
    ).rows;
    // bit 2 (valor 4) de tgtype = TRUNCATE; nenhum gatilho desta tabela pode tê-lo ligado.
    assert.ok(rows.length > 0, 'trip_events tem ao menos o gatilho de UPDATE/DELETE');
    assert.ok(rows.every((r) => (r.tgtype & 4) === 0), 'nenhum gatilho de trip_events dispara em TRUNCATE');
  });
});

describe('N16: o PIN e as tentativas somem ao entrar em in_progress ou fase terminal', () => {
  test('driver_arrived -> in_progress apaga o PIN e as tentativas (gatilho, não a aplicação)', async () => {
    const driver = await approvedDriverWithVehicle('n16-d', reviewerId);
    const tripId = await insertTrip(owner, { passengerId: await newPassenger() });
    await owner.query(`INSERT INTO trip_pickup_codes (trip_id, code) VALUES ($1, '1234')`, [tripId]);
    await owner.query(`INSERT INTO trip_pickup_attempts (trip_id, driver_id) VALUES ($1, $2)`, [tripId, driver.driverId]);
    await setStatus(owner, tripId, 'searching_driver');
    await owner.query(`UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3 WHERE id = $1`, [tripId, driver.driverId, driver.vehicleId]);
    for (const status of ['driver_en_route', 'driver_arrived']) await setStatus(owner, tripId, status);
    assert.equal((await owner.query('SELECT 1 FROM trip_pickup_codes WHERE trip_id = $1', [tripId])).rowCount, 1, 'ainda visível até driver_arrived');

    await setStatus(owner, tripId, 'in_progress');
    assert.equal((await owner.query('SELECT 1 FROM trip_pickup_codes WHERE trip_id = $1', [tripId])).rowCount, 0, 'PIN apagado ao iniciar');
    assert.equal((await owner.query('SELECT 1 FROM trip_pickup_attempts WHERE trip_id = $1', [tripId])).rowCount, 0, 'tentativas apagadas ao iniciar');
  });
});

describe('jobs: nunca dois trabalhos do mesmo tipo pendentes para a mesma corrida', () => {
  test('UNIQUE (kind, trip_id) WHERE pending recusa o segundo `dispatch` pendente', async () => {
    const tripId = await insertTrip(owner, { passengerId: await newPassenger() });
    await owner.query(`INSERT INTO jobs (kind, trip_id) VALUES ('dispatch', $1)`, [tripId]);
    await rejectsWith(owner.query(`INSERT INTO jobs (kind, trip_id) VALUES ('dispatch', $1)`, [tripId]), '23505');
    // Outro TIPO de trabalho para a mesma corrida é permitido (a restrição é por kind, não só por trip_id).
    await assert.doesNotReject(owner.query(`INSERT INTO jobs (kind, trip_id) VALUES ('search_timeout', $1)`, [tripId]));
  });
});
