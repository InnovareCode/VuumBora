/**
 * Núcleo da corrida pelas ROTAS (M5, fatia C4 — `docs/plano-m5.md` §2.1/§9), contra o Postgres REAL com o app
 * conectando como o papel restrito `vuumbora_api` (as fixtures que a API não escreve — candidatura, revisor,
 * aprovação do motorista — usam a credencial dona). `trip-core-db.test.ts` (Cronos) já prova as invariantes
 * I1-I7/N15 diretamente no banco; aqui o foco é o CAMINHO HTTP: um teste por linha de §2.1 que esta fatia
 * entrega, por erro do §9, a matriz de visibilidade por ator, idempotência e N17/N18.
 *
 * Como o despacho (C5) ainda não existe, as transições que ELE produz (`searching_driver -> driver_assigned`,
 * `-> failed`) são simuladas por SQL direto (mesma técnica de `trip-core-db.test.ts`) só para chegar ao estado
 * de onde a rota desta fatia parte — não é o que está sob teste.
 *
 * O banco persiste entre execuções: e-mails, CPFs e placas são aleatórios.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { AdminRole } from '../src/domain/admin.js';
import { prepararBanco } from '../src/migrate.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { pool as apiPool, shutdown } from './helpers/harness.js';
import { FakeMailbox, makeClient, randomIp, uniqueEmail } from './helpers/identity-kit.js';
import { ensureBaseline } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const SIGNATURE = 'a'.repeat(64);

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

/**
 * Sessão de admin pronta (mesmo atalho de `admin-document-review.test.ts`): grava a sessão direto pelo
 * serviço (`startAdminSession`) em vez de passar por login + possível 2FA — o que está sob teste aqui é o
 * PAPEL exigido pela rota de corrida, não o login do painel.
 */
async function adminSession(role: AdminRole): Promise<{ id: string; cookie: string; csrf: string }> {
  const id = await admin(role);
  const grant = await startAdminSession(apiPool, { id, name: `Admin ${role}`, email: `${role}-${id}@teste.vuumbora.dev`, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'teste' });
  return { id, cookie: grant.rawToken, csrf: grant.csrfToken };
}

/** Motorista APROVADO com veículo ATIVO (mesma receita de `trip-core-db.test.ts`), a partir de uma conta JÁ criada (sessão real via HTTP). */
async function promoteToApprovedDriver(driverAccountId: string): Promise<{ vehicleId: string }> {
  const email = (await owner.query<{ email: string }>(`SELECT email FROM accounts WHERE id = $1`, [driverAccountId])).rows[0]!.email;
  await owner.query(`INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`, [email]);
  await owner.query(`SELECT * FROM link_driver_application($1, $2)`, [driverAccountId, 'natal']);
  await owner.query(
    `UPDATE drivers SET cpf = $2, cnh_number = $3, cnh_category = 'B', cnh_expires_on = current_date + 365,
            address_postal_code = '59020000', address_street = 'Rua de Teste', address_number = '10',
            address_neighborhood = 'Tirol', address_city = 'Natal', address_state = 'RN'
      WHERE account_id = $1`,
    [driverAccountId, randomCpf(), digits(11)],
  );
  const vehicle = await owner.query<{ id: string }>(
    `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`,
    [driverAccountId, randomPlate()],
  );
  const vehicleId = vehicle.rows[0]!.id;
  for (const type of ['cnh', 'crlv', 'criminal_record', 'inss', 'profile_photo']) {
    const doc = await owner.query<{ id: string }>(
      `INSERT INTO driver_documents (driver_id, type_code, vehicle_id, storage_key, content_type, size_bytes, sha256)
       VALUES ($1, $2, $3, $4, 'image/jpeg', 204800, $5) RETURNING id`,
      [driverAccountId, type, type === 'crlv' ? vehicleId : null, `driver-docs/${driverAccountId}/${randomUUID()}.jpg`, 'a'.repeat(64)],
    );
    await owner.query(`UPDATE driver_documents SET status = 'submitted' WHERE id = $1`, [doc.rows[0]!.id]);
    await owner.query(`UPDATE driver_documents SET status = 'approved', reviewed_by = $2, expires_on = $3::date WHERE id = $1`, [
      doc.rows[0]!.id, reviewerId, ['cnh', 'crlv', 'criminal_record'].includes(type) ? VALID_UNTIL : null,
    ]);
  }
  await owner.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [driverAccountId]);
  return { vehicleId };
}

const currentFareVersion = async (): Promise<string> => (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;

const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

/**
 * Cidade PRÓPRIA (nunca 'natal') com tarifa REAL (is_test = false) PUBLICADA — só para fabricar o cenário do
 * I-1 sem tocar na versão vigente de 'natal' que o resto da suíte usa: `fare_quotes_version_current` exige a
 * versão vigente DA CIDADE, e publicar uma versão real em 'natal' é IRREVERSÍVEL (versão publicada é imutável,
 * `fare_rule_versions` 0026) — mudaria `current_fare_rule_version('natal')` para todo teste seguinte neste
 * banco (que persiste entre execuções). Área de serviço cobre `ORIGIN`/`DESTINATION` deste arquivo.
 */
async function insertRealFareQuoteFixture(): Promise<string> {
  const cityCode = `teste-i1-${randomUUID().slice(0, 8)}`;
  const donoId = await admin('dono');
  await owner.query(`INSERT INTO cities (code, name, state, timezone) VALUES ($1, 'Cidade de Teste I-1', 'RN', 'America/Fortaleza')`, [cityCode]);
  await owner.query(
    `INSERT INTO service_areas (city_code, name, polygon, is_active, provisional, source) VALUES
       ($1, 'Área de Teste I-1', '{"type":"Polygon","coordinates":[[[-35.3,-5.9],[-35.1,-5.9],[-35.1,-5.7],[-35.3,-5.7],[-35.3,-5.9]]]}'::jsonb, true, true, 'fixture do teste I-1 (auditoria Órion)')`,
    [cityCode],
  );
  const version = await owner.query<{ id: string }>(`INSERT INTO fare_rule_versions (city_code, is_test, created_by) VALUES ($1, false, $2) RETURNING id`, [cityCode, donoId]);
  const versionId = version.rows[0]!.id;
  // TODAS as categorias do catálogo (não só as ligadas): `ride_categories_guard` (0026) exige, para LIGAR
  // qualquer categoria em QUALQUER cidade, que a versão VIGENTE de TODA cidade publicada tenha valor para
  // ela — uma versão publicada aqui sem 'pet'/'motorista_mulher'/'entrega' travaria para sempre (versão
  // publicada é IMUTÁVEL) o teste de ligar essas categorias em 'natal' (`geo-fare-db.test.ts`).
  for (const slug of ['vuumbora', 'conforto', 'motorista_mulher', 'pet', 'entrega']) {
    await owner.query(
      `INSERT INTO fare_rule_rates (version_id, category_slug, base_cents, per_km_cents, per_minute_cents, minimum_fare_cents) VALUES ($1, $2, 410, 160, 26, 810)`,
      [versionId, slug],
    );
  }
  await owner.query(`UPDATE fare_rule_versions SET valid_from = now() WHERE id = $1`, [versionId]);
  return versionId;
}

/** Cotação fechada (D-06), pronta para `POST /v1/trips` consumir. */
async function insertFareQuote(accountId: string, category = 'vuumbora', ttlSeconds = 300, versionIdOverride?: string): Promise<string> {
  const versionId = versionIdOverride ?? (await currentFareVersion());
  const res = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'Midway Mall', $6, $7, 'Natal Shopping', 4200, 600, 1500, $8,
             clock_timestamp() + ($9 || ' seconds')::interval)
     RETURNING id`,
    [accountId, versionId, category, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, SIGNATURE, ttlSeconds],
  );
  return res.rows[0]!.id;
}

/** Avança a corrida por SQL direto até `status` — simula o que o despacho (C5) faria, só para chegar ao ponto de partida da rota sob teste. */
async function advanceTo(tripId: string, path: readonly string[], driverId?: string, vehicleId?: string): Promise<void> {
  for (const status of path) {
    if (status === 'driver_assigned') {
      await owner.query(`UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3, matched_at = now(), matched_via = 'dispatch' WHERE id = $1`, [tripId, driverId, vehicleId]);
    } else {
      await owner.query(`UPDATE trips SET status = $2 WHERE id = $1`, [tripId, status]);
    }
  }
}

async function pickupCodeOf(tripId: string): Promise<string> {
  return (await owner.query<{ code: string }>(`SELECT code FROM trip_pickup_codes WHERE trip_id = $1`, [tripId])).rows[0]!.code;
}

interface BuiltApp {
  readonly app: FastifyInstance;
  logs(): string;
}

async function build(allowUnbilledTrips: boolean): Promise<BuiltApp> {
  process.env['ALLOW_UNBILLED_TRIPS'] = allowUnbilledTrips ? 'true' : 'false';
  let buffer = '';
  const logStream = new Writable({ write(chunk, _enc, cb) { buffer += chunk.toString(); cb(); } });
  const app = await buildApp({ logStream, mail: mailbox });
  await app.ready();
  return { app, logs: () => buffer };
}

const mailbox = new FakeMailbox();
const opened: FastifyInstance[] = [];

async function call(app: FastifyInstance, method: 'GET' | 'POST', url: string, options: { body?: unknown; bearer?: string; idempotencyKey?: string } = {}) {
  const response = await app.inject({
    method,
    url,
    headers: {
      'x-forwarded-for': randomIp(),
      ...(options.bearer ? { authorization: `Bearer ${options.bearer}` } : {}),
      ...(options.idempotencyKey ? { 'idempotency-key': options.idempotencyKey } : {}),
    },
    ...(options.body !== undefined ? { payload: options.body as object } : {}),
  });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : null };
}

/** Passageiro e motorista (aprovado, com veículo) com sessão de verdade (registro + login reais pelo HTTP). */
async function newPassengerAndDriver(appInstance: FastifyInstance) {
  const client = makeClient({ t: { app: appInstance, logs: () => '' }, mailbox });
  const passenger = await client.registerAndLogin(uniqueEmail('passageiro'), 'passenger');
  const driver = await client.registerAndLogin(uniqueEmail('motorista'), 'driver');
  const { vehicleId } = await promoteToApprovedDriver(driver.account.id);
  return { passenger, driver, vehicleId };
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  await ensureBaseline(owner);
  reviewerId = await admin('revisor_documentos');
});

after(async () => {
  await Promise.all(opened.map((a) => a.close()));
  await shutdown();
  await owner.end();
});

describe('N17: corrida sem cobrança só em homologação', () => {
  test('ALLOW_UNBILLED_TRIPS=false: POST /v1/trips responde 503 trips_not_available antes de tocar o banco', async () => {
    const { app } = await build(false);
    opened.push(app);
    const passenger = await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('n17'), 'passenger');
    const res = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId: randomUUID(), paymentMethodId: 'test' } });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'trips_not_available');
  });
});

describe('§2.1 a §9: ciclo completo da corrida pelas rotas (homologação)', () => {
  let app: FastifyInstance;

  before(async () => {
    const built = await build(true);
    app = built.app;
    opened.push(app);
  });

  test('POST /v1/trips: pedido nasce e já sai buscando (sem Pix no M5) — requested -> searching_driver na mesma chamada', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const res = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.status, 'searching_driver');
    const row = (await owner.query<{ status: string; state_seq: number }>('SELECT status, state_seq FROM trips WHERE id = $1', [res.body.data.tripId])).rows[0]!;
    assert.deepEqual(row, { status: 'searching_driver', state_seq: 2 });
  });

  test('erro 404 not_found: cotação de outra conta (sem distinguir de inexistente)', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const other = await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('dona-da-cotacao'), 'passenger');
    const quoteId = await insertFareQuote(other.account.id);
    const res = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  });

  test('erro 409 quote_expired: cotação vencida pelo relógio do banco', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    // fare_quotes é IMUTÁVEL (gatilho da 0026: "cotação emitida nunca muda") — não dá para UPDATE expires_at para
    // o passado. Mede o relógio do banco de verdade (mesma técnica de `trip-core-db.test.ts` para a TTL da oferta):
    // nasce com TTL mínimo e o teste espera vencer.
    const quoteId = await insertFareQuote(passenger.account.id, 'vuumbora', 1);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const res = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'quote_expired');
  });

  test('erro 409 category_unavailable: categoria desligada entre a cotação e o pedido', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id, 'conforto');
    await owner.query(`UPDATE ride_categories SET is_enabled = false WHERE slug = 'conforto'`);
    try {
      const res = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'category_unavailable');
    } finally {
      await owner.query(`UPDATE ride_categories SET is_enabled = true WHERE slug = 'conforto'`);
    }
  });

  test('I-1 (auditoria Órion): ALLOW_UNBILLED_TRIPS ligada + cotação REAL (não de teste) é 503 trips_not_available, nunca cria a corrida', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const realVersionId = await insertRealFareQuoteFixture();
    const quoteId = await insertFareQuote(passenger.account.id, 'vuumbora', 300, realVersionId);
    const res = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'trips_not_available');
    const trips = await owner.query('SELECT 1 FROM trips WHERE fare_quote_id = $1', [quoteId]);
    assert.equal(trips.rowCount, 0);
  });

  test('erro 409 active_trip_exists (I4 na API): segundo pedido do MESMO passageiro antes de terminar o primeiro', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quote1 = await insertFareQuote(passenger.account.id);
    const first = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId: quote1, paymentMethodId: 'test' } });
    assert.equal(first.status, 200);
    const quote2 = await insertFareQuote(passenger.account.id);
    const second = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId: quote2, paymentMethodId: 'test' } });
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'active_trip_exists');
  });

  test('idempotência (A4): mesma chave + MESMO corpo não duplica a corrida; mesma chave + corpo DIFERENTE é 409', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const key = randomUUID();
    const body = { quoteId, paymentMethodId: 'test' };
    const r1 = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: key, body });
    const r2 = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: key, body });
    assert.equal(r1.status, 200);
    assert.deepEqual(r2.body, r1.body, 'replay devolve EXATAMENTE a mesma resposta');
    const count = (await owner.query('SELECT count(*) FROM trips WHERE fare_quote_id = $1', [quoteId])).rows[0].count;
    assert.equal(count, '1', 'uma chamada repetida nunca cria uma segunda corrida');

    const other = await insertFareQuote(passenger.account.id); // mesma conta teria active_trip_exists; usamos outra conta p/ isolar o teste da chave
    const r3 = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: key, body: { quoteId: other, paymentMethodId: 'test' } });
    assert.equal(r3.status, 409);
    assert.equal(r3.body.error.code, 'idempotency_key_reused');
  });

  test('erro 400 idempotency_key_required: POST /v1/trips sem o cabeçalho', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const res = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, body: { quoteId: randomUUID(), paymentMethodId: 'test' } });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'idempotency_key_required');
  });

  test('visibilidade A3: o motorista NÃO VÊ a corrida antes de ser atribuído, e outro motorista nunca vê', async () => {
    const { passenger, driver } = await newPassengerAndDriver(app);
    const other = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;

    const beforeAssign = await call(app, 'GET', `/v1/driver/trips/${tripId}`, { bearer: driver.accessToken });
    assert.equal(beforeAssign.status, 404);
    const strangerView = await call(app, 'GET', `/v1/driver/trips/${tripId}`, { bearer: other.driver.accessToken });
    assert.equal(strangerView.status, 404);

    const beforeAssignCurrent = await call(app, 'GET', '/v1/driver/trips/current', { bearer: driver.accessToken });
    assert.equal(beforeAssignCurrent.body.data, null, 'sem corrida atribuída, current() é null, nunca 404');
  });

  test('§2.1: driver_en_route -> driver_arrived -> in_progress (PIN) -> completed, com visibilidade e histórico dos dois lados', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);

    // Agora que está atribuído: o motorista VÊ a corrida (A3).
    const nowVisible = await call(app, 'GET', `/v1/driver/trips/${tripId}`, { bearer: driver.accessToken });
    assert.equal(nowVisible.status, 200);
    assert.equal(nowVisible.body.data.status, 'driver_en_route');
    const current = await call(app, 'GET', '/v1/driver/trips/current', { bearer: driver.accessToken });
    assert.equal(current.body.data.tripId, tripId);

    // O passageiro vê o PIN só a partir de driver_assigned (já estamos em driver_en_route).
    const passengerSnapshot = await call(app, 'GET', `/v1/trips/${tripId}`, { bearer: passenger.accessToken });
    assert.ok(/^[0-9]{4}$/.test(passengerSnapshot.body.data.pickupCode), 'PIN visível para o passageiro nesta fase');
    assert.equal(passengerSnapshot.body.data.driver.driverId, driver.account.id);

    const arrived = await call(app, 'POST', `/v1/driver/trips/${tripId}/arrived`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
    assert.equal(arrived.status, 200);
    assert.equal(arrived.body.data.status, 'driver_arrived');
    assert.ok(arrived.body.data.arrivedAt);

    // start: PIN errado conta tentativa e não avança; formato inválido nem toca o banco.
    const badFormat = await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: '12' } });
    assert.equal(badFormat.status, 400);
    assert.ok(badFormat.body.error.fields.pickupCode);

    const wrong = await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: '0000' } });
    assert.equal(wrong.status, 400);
    assert.equal((await owner.query('SELECT count(*) FROM trips WHERE id = $1 AND status = $2', [tripId, 'in_progress'])).rows[0].count, '0');

    const code = await pickupCodeOf(tripId);
    const started = await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: code } });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.data.status, 'in_progress');

    // PIN some ao entrar em in_progress (N16, gatilho) — start de novo (idempotencyKey nova) agora é invalid_transition.
    const afterStart = await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: code } });
    assert.equal(afterStart.status, 409);
    assert.equal(afterStart.body.error.code, 'invalid_transition');

    const completed = await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
    assert.equal(completed.status, 200);
    assert.equal(completed.body.data.status, 'completed');

    // histórico dos dois lados.
    const passengerHistory = await call(app, 'GET', '/v1/trips', { bearer: passenger.accessToken });
    assert.equal(passengerHistory.status, 200);
    const entry = passengerHistory.body.data.items.find((i: { tripId: string }) => i.tripId === tripId);
    assert.ok(entry, 'corrida concluída aparece no histórico do passageiro');
    assert.equal(entry.fare.amountCents, 1500);

    const driverHistory = await call(app, 'GET', '/v1/driver/trips', { bearer: driver.accessToken });
    const driverEntry = driverHistory.body.data.items.find((i: { tripId: string }) => i.tripId === tripId);
    assert.ok(driverEntry, 'corrida concluída aparece no histórico do motorista');
    assert.equal(driverEntry.payout.amountCents, 1500);

    // Terminal: o motorista que concluiu AINDA vê (regra R1 da F08) — e o status do passageiro não tem mais PIN.
    const stillVisible = await call(app, 'GET', `/v1/driver/trips/${tripId}`, { bearer: driver.accessToken });
    assert.equal(stillVisible.status, 200);
    const finalPassengerSnapshot = await call(app, 'GET', `/v1/trips/${tripId}`, { bearer: passenger.accessToken });
    assert.equal(finalPassengerSnapshot.body.data.pickupCode, undefined);
  });

  test('erro 429 rate_limited: 5 tentativas erradas de PIN travam a próxima', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived'], driver.account.id, vehicleId);
    await owner.query(`UPDATE trips SET arrived_at = now() WHERE id = $1`, [tripId]);

    for (let i = 0; i < 5; i += 1) {
      const res = await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: '0000' } });
      assert.equal(res.status, 400, `tentativa ${i + 1}`);
    }
    const sixth = await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: '0000' } });
    assert.equal(sixth.status, 429);
    assert.equal(sixth.body.error.code, 'rate_limited');
    // mesmo o código CERTO não passa depois do teto (a saída é cancelar, §6).
    const code = await pickupCodeOf(tripId);
    const evenCorrect = await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: code } });
    assert.equal(evenCorrect.status, 429);
  });

  test('§7: motorista cancela em driver_en_route -> volta para searching_driver (passageiro não perde o pedido) e some da visão do motorista (A3)', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);

    const cancelled = await call(app, 'POST', `/v1/driver/trips/${tripId}/cancel`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { reason: 'vehicle_issue' } });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.data.status, 'searching_driver');

    const passengerStillHasIt = await call(app, 'GET', `/v1/trips/${tripId}`, { bearer: passenger.accessToken });
    assert.equal(passengerStillHasIt.body.data.status, 'searching_driver');
    assert.equal(passengerStillHasIt.body.data.driver, undefined, 'A2: sem motorista depois da devolução');

    const driverLostVisibility = await call(app, 'GET', `/v1/driver/trips/${tripId}`, { bearer: driver.accessToken });
    assert.equal(driverLostVisibility.status, 404, 'A3: motorista que devolveu não vê mais');

    const excluded = await owner.query(`SELECT reason FROM trip_dispatch_exclusions WHERE trip_id = $1 AND driver_id = $2`, [tripId, driver.account.id]);
    assert.equal(excluded.rows[0]?.reason, 'returned');
  });

  test('§7: passenger_no_show cedo é 400 FORA do cache de idempotência — a MESMA chave volta a valer depois do prazo', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived'], driver.account.id, vehicleId);
    await owner.query(`UPDATE trips SET arrived_at = now() WHERE id = $1`, [tripId]);

    const key = randomUUID();
    const early = await call(app, 'POST', `/v1/driver/trips/${tripId}/cancel`, { bearer: driver.accessToken, idempotencyKey: key, body: { reason: 'passenger_no_show' } });
    assert.equal(early.status, 400);
    assert.equal(early.body.error.fields.reason, 'too_early');

    await owner.query(`UPDATE trips SET arrived_at = now() - interval '6 minutes' WHERE id = $1`, [tripId]);
    const later = await call(app, 'POST', `/v1/driver/trips/${tripId}/cancel`, { bearer: driver.accessToken, idempotencyKey: key, body: { reason: 'passenger_no_show' } });
    assert.equal(later.status, 200, 'a MESMA chave segue valendo quando o prazo passa — não foi cacheada no 400 cedo');
    assert.equal(later.body.data.status, 'cancelled');
  });

  test('passageiro cancela em requested -> cancelled; segundo cancelamento (mesma chave) é idempotente', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    const key = randomUUID();
    const r1 = await call(app, 'POST', `/v1/trips/${tripId}/cancel`, { bearer: passenger.accessToken, idempotencyKey: key, body: { reason: 'change_of_plans' } });
    assert.equal(r1.status, 200);
    const r2 = await call(app, 'POST', `/v1/trips/${tripId}/cancel`, { bearer: passenger.accessToken, idempotencyKey: key, body: { reason: 'change_of_plans' } });
    assert.deepEqual(r2.body, r1.body);
    const current = await call(app, 'GET', '/v1/trips/current', { bearer: passenger.accessToken });
    assert.equal(current.body.data, null, 'corrida terminal não é mais a "atual"');
  });

  test('N18: só admin/sistema sai de in_progress — passageiro recebe 409 invalid_transition', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'], driver.account.id, vehicleId);

    const byPassenger = await call(app, 'POST', `/v1/trips/${tripId}/cancel`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: {} });
    assert.equal(byPassenger.status, 409);
    assert.equal(byPassenger.body.error.code, 'invalid_transition');

    const opAdmin = await adminSession('operacao');
    const byAdmin = await app.inject({
      method: 'POST',
      url: `/v1/admin/trips/${tripId}/cancel`,
      headers: { cookie: `vb_admin_session=${opAdmin.cookie}`, 'x-csrf-token': opAdmin.csrf, 'idempotency-key': randomUUID() },
      payload: { reason: 'corrida travada — teste automatizado' },
    });
    const byAdminBody = JSON.parse(byAdmin.body);
    assert.equal(byAdmin.statusCode, 200, JSON.stringify(byAdminBody));
    assert.equal(byAdminBody.data.status, 'cancelled');

    const detail = await app.inject({ method: 'GET', url: `/v1/admin/trips/${tripId}`, headers: { cookie: `vb_admin_session=${opAdmin.cookie}` } });
    const detailBody = JSON.parse(detail.body);
    assert.equal(detailBody.data.status, 'cancelled');
    assert.ok(detailBody.data.events.some((e: { toStatus: string; actorType: string }) => e.toStatus === 'cancelled' && e.actorType === 'admin'));
  });

  test('I-2 (auditoria Órion): mesma chave de idempotência do cancelamento admin com motivo DIFERENTE é 409 idempotency_key_reused, não o 200 antigo', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'], driver.account.id, vehicleId);

    const opAdmin = await adminSession('operacao');
    const idempotencyKey = randomUUID();
    const first = await app.inject({
      method: 'POST',
      url: `/v1/admin/trips/${tripId}/cancel`,
      headers: { cookie: `vb_admin_session=${opAdmin.cookie}`, 'x-csrf-token': opAdmin.csrf, 'idempotency-key': idempotencyKey },
      payload: { reason: 'motivo original — teste automatizado' },
    });
    assert.equal(first.statusCode, 200, first.body);

    const replayWithDifferentReason = await app.inject({
      method: 'POST',
      url: `/v1/admin/trips/${tripId}/cancel`,
      headers: { cookie: `vb_admin_session=${opAdmin.cookie}`, 'x-csrf-token': opAdmin.csrf, 'idempotency-key': idempotencyKey },
      payload: { reason: 'motivo TROCADO — não deve ser aceito em silêncio' },
    });
    const replayBody = JSON.parse(replayWithDifferentReason.body);
    assert.equal(replayWithDifferentReason.statusCode, 409, replayWithDifferentReason.body);
    assert.equal(replayBody.error.code, 'idempotency_key_reused');

    const reasons = await owner.query<{ reason: string | null }>(`SELECT reason FROM trip_events WHERE trip_id = $1 AND actor_type = 'admin' AND idempotency_key = $2`, [tripId, idempotencyKey]);
    assert.equal(reasons.rowCount, 1);
    assert.equal(reasons.rows[0]!.reason, 'motivo original — teste automatizado');
  });

  test('N18: motivo obrigatório no cancelamento administrativo (400 validation_failed)', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'], driver.account.id, vehicleId);

    const opAdmin = await adminSession('operacao');
    const res = await app.inject({
      method: 'POST',
      url: `/v1/admin/trips/${tripId}/cancel`,
      headers: { cookie: `vb_admin_session=${opAdmin.cookie}`, 'x-csrf-token': opAdmin.csrf, 'idempotency-key': randomUUID() },
      payload: {},
    });
    assert.equal(res.statusCode, 400);
  });

  test('admin: papel suporte não acessa (403 forbidden)', async () => {
    const supportAdmin = await adminSession('suporte');
    const res = await app.inject({ method: 'GET', url: '/v1/admin/trips?status=active', headers: { cookie: `vb_admin_session=${supportAdmin.cookie}` } });
    assert.equal(res.statusCode, 403);
  });
});
