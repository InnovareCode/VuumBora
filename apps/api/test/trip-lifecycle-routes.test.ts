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
import { GeoProviderError, type GeoProvider } from '../src/lib/mapbox.js';
import type { GeoSetup } from '../src/routes/geo-route.js';
import type { AdminRole } from '../src/domain/admin.js';
import { setAvailabilityPersisted } from '../src/dispatch/availability-service.js';
import { createDispatchJobHandler, type DispatchJobDeps } from '../src/dispatch/dispatch-job.js';
import { haversineMeters, MAX_PLAUSIBLE_DISTANCE_M, MAX_SPEED_MPS } from '../src/trips/distance-measurement.js';
import { prepararBanco } from '../src/migrate.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { pool as apiPool, shutdown } from './helpers/harness.js';
import { FakeMailbox, makeClient, randomIp, uniqueEmail } from './helpers/identity-kit.js';
import { ensureBaseline } from './helpers/legal-kit.js';
import { testGeoConfig } from './helpers/mapbox-replay.js';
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
    `INSERT INTO service_areas (city_code, name, polygon, is_active, provisional, source, center_lat, center_lng) VALUES
       ($1, 'Área de Teste I-1', '{"type":"Polygon","coordinates":[[[-35.3,-5.9],[-35.1,-5.9],[-35.1,-5.7],[-35.3,-5.7],[-35.3,-5.9]]]}'::jsonb, true, true, 'fixture do teste I-1 (auditoria Órion)', -5.8, -35.2)`,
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

/** Última posição do motorista no servidor: "Cheguei" só vale perto do embarque. */
async function driverAt(driverId: string, lat: number, lng: number, accuracyM: number | null = null): Promise<void> {
  await owner.query(
    `INSERT INTO driver_presence (driver_id, lat, lng, accuracy_m, mocked, fix_at) VALUES ($1, $2, $3, $4, false, now())
     ON CONFLICT (driver_id) DO UPDATE SET lat = $2, lng = $3, accuracy_m = $4, fix_at = now()`,
    [driverId, lat, lng, accuracyM],
  );
}

async function pickupCodeOf(tripId: string): Promise<string> {
  return (await owner.query<{ code: string }>(`SELECT code FROM trip_pickup_codes WHERE trip_id = $1`, [tripId])).rows[0]!.code;
}

interface BuiltApp {
  readonly app: FastifyInstance;
  logs(): string;
}

async function build(allowUnbilledTrips: boolean, geo?: GeoSetup): Promise<BuiltApp> {
  process.env['ALLOW_UNBILLED_TRIPS'] = allowUnbilledTrips ? 'true' : 'false';
  let buffer = '';
  const logStream = new Writable({ write(chunk, _enc, cb) { buffer += chunk.toString(); cb(); } });
  const app = await buildApp({ logStream, mail: mailbox, ...(geo ? { geo } : {}) });
  await app.ready();
  return { app, logs: () => buffer };
}

const mailbox = new FakeMailbox();
const opened: FastifyInstance[] = [];

async function call(app: FastifyInstance, method: 'GET' | 'POST' | 'PUT', url: string, options: { body?: unknown; bearer?: string; idempotencyKey?: string } = {}) {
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

describe('GET /v1/trips/:id/route: o caminho que falta ao motorista', () => {
  const ROUTE = { distanceM: 1234.6, durationS: 321.4, polyline: '_p~iF~ps|U_ulLnnqC' };
  const asked: { origin: unknown; destination: unknown }[] = [];
  let failure: GeoProviderError | null = null;
  const provider: GeoProvider = {
    forward: async () => [],
    reverse: async () => ({ label: null }),
    directions: async (origin, destination) => {
      asked.push({ origin, destination });
      if (failure) throw failure;
      return ROUTE;
    },
  };

  async function tripWith(app: FastifyInstance) {
    const actors = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(actors.passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: actors.passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    return { ...actors, tripId: requested.body.data.tripId as string };
  }
  const addPoint = (tripId: string, driverId: string, lat: number) =>
    owner.query(`INSERT INTO trip_location_points (trip_id, driver_id, lat, lng, at) VALUES ($1, $2, $3, -35.2, now())`, [tripId, driverId, lat]);

  test('só o dono da corrida, a caminho e na viagem, com a última posição; falha do Mapbox não vira 500 e nada vai para o log', async () => {
    const { app, logs } = await build(true, { config: testGeoConfig(), provider });
    opened.push(app);
    const { passenger, driver, vehicleId, tripId } = await tripWith(app);
    const url = `/v1/trips/${tripId}/route`;
    const get = (bearer?: string) => call(app, 'GET', url, bearer ? { bearer } : {});

    const searching = await get(passenger.accessToken);
    assert.equal(searching.status, 200);
    assert.equal(searching.body.data, null, 'ainda sem motorista');

    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);
    assert.equal((await get(passenger.accessToken)).body.data, null, 'motorista ainda sem posição');
    assert.equal(asked.length, 0, 'nenhuma chamada paga antes de haver o que calcular');

    await addPoint(tripId, driver.account.id, -5.8301234);
    const route = await get(passenger.accessToken);
    assert.equal(route.status, 200, JSON.stringify(route.body));
    assert.deepEqual(route.body.data, { distanceM: 1235, durationS: 321, polyline: ROUTE.polyline });
    assert.deepEqual(asked, [{ origin: { lat: -5.8301234, lng: -35.2 }, destination: ORIGIN }], 'do motorista ao embarque, nesta ordem');

    const stranger = (await newPassengerAndDriver(app)).passenger;
    assert.equal((await get(stranger.accessToken)).status, 404, 'outro passageiro não vê nem que a corrida existe');
    assert.equal((await get(driver.accessToken)).status, 403);
    assert.equal((await get()).status, 401);
    assert.equal(asked.length, 1, 'recusa não gasta chamada');

    failure = new GeoProviderError('timeout');
    const failed = await get(passenger.accessToken);
    failure = null;
    assert.equal(failed.body.error.code, 'route_unavailable');

    await advanceTo(tripId, ['driver_arrived']);
    assert.equal((await get(passenger.accessToken)).body.data, null, 'chegou: não há mais caminho');

    await advanceTo(tripId, ['in_progress']);
    const before = asked.length;
    assert.equal((await get(passenger.accessToken)).status, 200);
    const { rows } = await owner.query<{ lat: number; lng: number }>('SELECT destination_lat AS lat, destination_lng AS lng FROM trips WHERE id = $1', [tripId]);
    assert.deepEqual(asked.slice(before), [{ origin: { lat: -5.8301234, lng: -35.2 }, destination: rows[0] }], 'na viagem o caminho é até o destino');
    assert.notDeepEqual(rows[0], ORIGIN);
    assert.ok(!logs().includes('5.8301234') && !logs().includes(ROUTE.polyline), 'posição e rota fora do log');
  });

  test('limite por conta: a sétima chamada no mesmo minuto recebe 429', async () => {
    const { app } = await build(true, { config: testGeoConfig(), provider });
    opened.push(app);
    const { passenger, tripId } = await tripWith(app);
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) statuses.push((await call(app, 'GET', `/v1/trips/${tripId}/route`, { bearer: passenger.accessToken })).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 429]);
  });

  test('reserva da cotação: com 80% do teto diário gasto, o caminho para e a cota restante fica', async () => {
    const base = testGeoConfig();
    const { app } = await build(true, { config: { ...base, dailyBudget: { ...base.dailyBudget, directions: 2 } }, provider });
    opened.push(app);
    const { passenger, driver, vehicleId, tripId } = await tripWith(app);
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);
    await addPoint(tripId, driver.account.id, -5.83);
    const before = asked.length;
    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await call(app, 'GET', `/v1/trips/${tripId}/route`, { bearer: passenger.accessToken })).status);
    assert.deepEqual(statuses, [200, 200, 503]);
    assert.equal(asked.length - before, 2);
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

    // App reaberto: `current` devolve o trajeto; a rota consultada em laço continua sem endereço.
    const reopened = await call(app, 'GET', '/v1/trips/current', { bearer: passenger.accessToken });
    assert.equal(reopened.body.data.tripId, tripId);
    assert.equal(reopened.body.data.origin.label, 'Midway Mall');
    assert.ok(reopened.body.data.tripDurationS > 0, 'a duração da cotação vai junto para prever a chegada');
    assert.ok(!('startedAt' in reopened.body.data), 'sem hora de embarque antes de embarcar');
    assert.deepEqual(reopened.body.data.destination.point, { latitude: DESTINATION.lat, longitude: DESTINATION.lng });
    assert.ok(!('origin' in passengerSnapshot.body.data) && !('destination' in passengerSnapshot.body.data));

    await driverAt(driver.account.id, ORIGIN.lat, ORIGIN.lng);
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
    // Hora do embarque igual dos dois lados, e a duração da viagem para prever a chegada.
    assert.ok(Math.abs(Date.now() - Date.parse(started.body.data.startedAt)) < 60_000);
    assert.ok(started.body.data.tripDurationS > 0);
    const boarded = await call(app, 'GET', `/v1/trips/${tripId}`, { bearer: passenger.accessToken });
    assert.equal(boarded.body.data.startedAt, started.body.data.startedAt);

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

  /**
   * Regressão (bug real, encontrado pelo Atlas em produção, 03/12/2026): `acceptOffer` parava a corrida em
   * `driver_assigned` e NUNCA fazia a segunda transição automática `-> driver_en_route` que §2.1 exige do
   * `system`, na MESMA transação do aceite. Como `trip_status_transitions` (0027) só tem a aresta
   * `driver_assigned -> driver_en_route` (não `searching_driver -> driver_en_route` direto), toda corrida
   * ficava TRAVADA em `driver_assigned` depois do aceite — `arrived()`/`start()`/`complete()` caíam SEMPRE
   * em `invalid_transition`, para QUALQUER cliente (não só o app). Ninguém via isso porque a suíte de
   * despacho fabrica `driver_en_route` por SQL (`advanceTo`/`completedTripBetween`) e nunca passa por
   * `acceptOffer` de verdade seguido da rota de `arrived()`.
   *
   * Este teste NÃO fabrica `driver_assigned`/`driver_en_route` por SQL: o pedido nasce por `POST /v1/trips`,
   * a oferta nasce do job de despacho REAL (`createDispatchJobHandler`, o mesmo código do `worker.ts`), o
   * aceite é a ROTA `POST /v1/driver/offers/:id/accept`, e `arrived()` também é a rota — a cadeia completa
   * pela porta da frente que faltava.
   */
  test('§2.1/C5: acceptOffer (pela rota) deixa a corrida em driver_en_route; arrived() (pela rota) funciona na sequência, sem fabricar estado por SQL', async () => {
    const { passenger, driver } = await newPassengerAndDriver(app);
    const onlineOutcome = await setAvailabilityPersisted(apiPool, driver.account.id, true, { latitude: ORIGIN.lat, longitude: ORIGIN.lng });
    assert.equal(onlineOutcome.kind, 'ok', JSON.stringify(onlineOutcome));

    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    assert.equal(requested.status, 200, JSON.stringify(requested.body));
    const tripId = requested.body.data.tripId;

    // Despacho REAL (produção, não SQL) para ESTE trip especificamente — nunca `claimAndRun`/a fila
    // genérica aqui: o banco persiste entre execuções e outros testes de despacho (`dispatch-flow.test.ts`)
    // deixam trabalhos `dispatch` antigos pendentes na MESMA tabela; drenar a fila inteira correria o risco
    // de um trabalho de OUTRA corrida (na mesma área de serviço) reivindicar este motorista primeiro.
    const dispatchDeps: DispatchJobDeps = { cityCode: 'natal', matrix: null };
    const client = await apiPool.connect();
    try {
      await client.query('BEGIN');
      await createDispatchJobHandler(dispatchDeps)({ id: randomUUID(), kind: 'dispatch', tripId, payload: {}, attempts: 0 }, client);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    const offer = (await owner.query<{ id: string }>(`SELECT id FROM trip_offers WHERE trip_id = $1 AND status = 'pending'`, [tripId])).rows[0];
    assert.ok(offer, 'o despacho real deveria ter gerado uma oferta pendente para o motorista online');

    // Aceite PELA ROTA — é exatamente o código que tinha o bug (offer-service.ts#acceptOffer).
    const accepted = await call(app, 'POST', `/v1/driver/offers/${offer!.id}/accept`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));

    const afterAccept = (await owner.query<{ status: string }>(`SELECT status FROM trips WHERE id = $1`, [tripId])).rows[0]!;
    assert.equal(afterAccept.status, 'driver_en_route', 'acceptOffer precisa deixar a corrida em driver_en_route (§2.1), não travada em driver_assigned');

    // arrived() PELA ROTA: sem a segunda transição do aceite, isto caía SEMPRE em 409 invalid_transition.
    await driverAt(driver.account.id, ORIGIN.lat, ORIGIN.lng);
    const arrived = await call(app, 'POST', `/v1/driver/trips/${tripId}/arrived`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
    assert.equal(arrived.status, 200, JSON.stringify(arrived.body));
    assert.equal(arrived.body.data.status, 'driver_arrived');
  });

  test('"Cheguei ao embarque" só vale no local do passageiro; recusa não muda a corrida nem avisa o passageiro', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);
    const arrive = (key: string = randomUUID()) => call(app, 'POST', `/v1/driver/trips/${tripId}/arrived`, { bearer: driver.accessToken, idempotencyKey: key });
    const refused = async (why: string) => {
      const reply = await arrive();
      assert.equal(reply.status, 409, why);
      assert.equal(reply.body.error.code, 'too_far_from_pickup', why);
      const { rows } = await owner.query<{ status: string; arrived_at: Date | null }>('SELECT status, arrived_at FROM trips WHERE id = $1', [tripId]);
      assert.deepEqual(rows[0], { status: 'driver_en_route', arrived_at: null }, why);
    };
    const METERS = 1 / 111_195; // graus de latitude por metro

    await owner.query('DELETE FROM driver_presence WHERE driver_id = $1', [driver.account.id]);
    await refused('sem posição conhecida');
    await driverAt(driver.account.id, ORIGIN.lat + 160 * METERS, ORIGIN.lng);
    await refused('a 160 m');
    await driverAt(driver.account.id, ORIGIN.lat + 500 * METERS, ORIGIN.lng, 5_000);
    await refused('a 500 m com GPS ruim');

    await driverAt(driver.account.id, ORIGIN.lat + 140 * METERS, ORIGIN.lng);
    const key = randomUUID();
    assert.equal((await arrive(key)).status, 200, 'a 140 m, dentro da folga do servidor');
    await driverAt(driver.account.id, ORIGIN.lat + 900 * METERS, ORIGIN.lng);
    assert.equal((await arrive(key)).status, 200, 'repetir a mesma chave depois de sair do lugar devolve o mesmo resultado');
  });

  /**
   * Leva uma corrida até `in_progress` pela rota de verdade (mesmo caminho do teste acima) e backdata
   * `started_at` 5 minutos — só para abrir espaço real para uma trilha de alguns pontos entre `started_at`
   * e o `completed_at` que o `/complete` vai gravar a seguir. UPDATE direto por fora da transição de
   * status (trips_guard só valida mudança de STATUS) — nenhuma regra de negócio é contornada.
   */
  async function setupRunningTrip(startedAgoSeconds = 300): Promise<{ tripId: string; driverId: string; driverToken: string }> {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);
    await driverAt(driver.account.id, ORIGIN.lat, ORIGIN.lng);
    await call(app, 'POST', `/v1/driver/trips/${tripId}/arrived`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
    const code = await pickupCodeOf(tripId);
    const started = await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: code } });
    assert.equal(started.status, 200);
    await owner.query(`UPDATE trips SET started_at = now() - ($2 || ' seconds')::interval WHERE id = $1`, [tripId, startedAgoSeconds]);
    return { tripId, driverId: driver.account.id, driverToken: driver.accessToken };
  }

  /**
   * Insere um ponto da trilha PULANDO o gatilho de janela (0028: até 30s no futuro, até 10min no passado) —
   * só para fabricar, de propósito, um rastro cuja SOMA passa de 500km (N23/implausible_track). Mesma
   * técnica de `quote-purge.test.ts#age` (`SET LOCAL session_replication_role = replica`, credencial dona):
   * sem isto não dá para ter dois pontos "at" distantes o bastante no tempo para uma soma plausível (a
   * velocidade teria de ficar sob MAX_SPEED_MPS) sem violar o próprio gatilho que a 0028 impõe em toda
   * inserção normal.
   */
  async function insertFarTrackPointBypassingGuard(tripId: string, driverId: string, p: { lat: number; lng: number; agoSeconds: number }): Promise<void> {
    const c = await owner.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL session_replication_role = replica');
      await c.query(
        `INSERT INTO trip_location_points (trip_id, driver_id, lat, lng, accuracy_m, mocked, at)
         VALUES ($1, $2, $3, $4, 10, false, now() - ($5 || ' seconds')::interval)`,
        [tripId, driverId, p.lat, p.lng, p.agoSeconds],
      );
      await c.query('COMMIT');
    } finally {
      c.release();
    }
  }

  async function insertTrackPoint(tripId: string, driverId: string, p: { lat: number; lng: number; agoSeconds: number; accuracyM?: number | null; mocked?: boolean }): Promise<void> {
    await owner.query(
      `INSERT INTO trip_location_points (trip_id, driver_id, lat, lng, accuracy_m, mocked, at)
       VALUES ($1, $2, $3, $4, $5, $6, now() - ($7 || ' seconds')::interval)`,
      [tripId, driverId, p.lat, p.lng, p.accuracyM ?? 10, p.mocked ?? false, p.agoSeconds],
    );
  }

  async function finalTripRow(tripId: string) {
    const result = await owner.query<{ final_distance_m: number | null; final_distance_source: string | null; final_duration_s: number | null; final_price_cents: number | null }>(
      `SELECT final_distance_m, final_distance_source, final_duration_s, final_price_cents FROM trips WHERE id = $1`,
      [tripId],
    );
    return result.rows[0]!;
  }

  describe('medição NOSSA de final_distance_m/final_duration_s (0036) — não mais cópia da Mapbox', () => {
    test('rastro bom: mede do rastro real, preço continua o da cotação (1500, não o da medição)', async () => {
      const { tripId, driverId, driverToken } = await setupRunningTrip();
      // 5 pontos de ORIGIN a DESTINATION, ~60s entre cada (velocidade bem dentro do plausível) — todos dentro
      // da janela aceita pelo gatilho de trip_location_points (0028: até 10min no passado) e da janela
      // started_at..completed_at que `findTripLocationPointsForDistance` filtra.
      const waypoints = [0, 0.25, 0.5, 0.75, 1].map((t) => ({ lat: ORIGIN.lat + (DESTINATION.lat - ORIGIN.lat) * t, lng: ORIGIN.lng + (DESTINATION.lng - ORIGIN.lng) * t }));
      const agoSeconds = [240, 180, 120, 60, 5];
      for (let i = 0; i < waypoints.length; i += 1) {
        await insertTrackPoint(tripId, driverId, { ...waypoints[i]!, agoSeconds: agoSeconds[i]! });
      }
      let expectedDistanceM = 0;
      for (let i = 1; i < waypoints.length; i += 1) expectedDistanceM += haversineMeters(waypoints[i - 1]!, waypoints[i]!);
      expectedDistanceM = Math.round(expectedDistanceM);

      const completed = await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driverToken, idempotencyKey: randomUUID() });
      assert.equal(completed.status, 200);

      const row = await finalTripRow(tripId);
      assert.equal(row.final_distance_source, 'measured_gps');
      assert.equal(row.final_distance_m, expectedDistanceM);
      assert.equal(row.final_price_cents, 1500, 'preço é o da cotação, nunca o da medição');
      // ~300s (started_at foi backdatado 5min), NUNCA 600 (o duration_s da cotação, que era o valor antigo).
      assert.ok(row.final_duration_s !== null && row.final_duration_s >= 290 && row.final_duration_s <= 420, `final_duration_s inesperado: ${row.final_duration_s}`);
      assert.notEqual(row.final_duration_s, 600, 'não pode mais copiar o duration_s da cotação');
    });

    test('rastro vazio: final_distance_m fica NULL com origem insufficient_track; preço não muda', async () => {
      const { tripId, driverToken } = await setupRunningTrip();
      const completed = await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driverToken, idempotencyKey: randomUUID() });
      assert.equal(completed.status, 200);
      const row = await finalTripRow(tripId);
      assert.equal(row.final_distance_m, null);
      assert.equal(row.final_distance_source, 'insufficient_track');
      assert.equal(row.final_price_cents, 1500);
    });

    test('rastro de 1 ponto: insuficiente para medir deslocamento; preço não muda', async () => {
      const { tripId, driverId, driverToken } = await setupRunningTrip();
      await insertTrackPoint(tripId, driverId, { lat: ORIGIN.lat, lng: ORIGIN.lng, agoSeconds: 60 });
      const completed = await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driverToken, idempotencyKey: randomUUID() });
      assert.equal(completed.status, 200);
      const row = await finalTripRow(tripId);
      assert.equal(row.final_distance_m, null);
      assert.equal(row.final_distance_source, 'insufficient_track');
      assert.equal(row.final_price_cents, 1500);
    });

    test('ponto mocked é descartado da medição: sobra 1 ponto usável, fica insufficient_track; preço não muda', async () => {
      const { tripId, driverId, driverToken } = await setupRunningTrip();
      await insertTrackPoint(tripId, driverId, { lat: ORIGIN.lat, lng: ORIGIN.lng, agoSeconds: 120 });
      await insertTrackPoint(tripId, driverId, { lat: DESTINATION.lat, lng: DESTINATION.lng, agoSeconds: 60, mocked: true });
      const completed = await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driverToken, idempotencyKey: randomUUID() });
      assert.equal(completed.status, 200);
      const row = await finalTripRow(tripId);
      assert.equal(row.final_distance_m, null);
      assert.equal(row.final_distance_source, 'insufficient_track');
      assert.equal(row.final_price_cents, 1500);
    });

    test('rastro soma acima de 500km: implausible_track, distância NULA, e a corrida FECHA (não trava em in_progress)', async () => {
      // started_at bem mais no passado que os outros testes deste bloco — precisa de espaço de tempo real
      // entre os dois pontos para a soma (>500km) não ser descartada como salto implausível (§ distance-
      // measurement.ts: velocidade = distância / tempo tem de ficar sob MAX_SPEED_MPS).
      const startedAgoSeconds = 5 * 3600;
      const { tripId, driverId, driverToken } = await setupRunningTrip(startedAgoSeconds);
      const FAR = { lat: ORIGIN.lat - 5.4, lng: ORIGIN.lng }; // ~600km ao sul de ORIGIN, mesma longitude.
      const farDistanceM = haversineMeters(ORIGIN, FAR);
      const secondPointAgoSeconds = 120;
      const dtSeconds = startedAgoSeconds - secondPointAgoSeconds;
      assert.ok(farDistanceM > MAX_PLAUSIBLE_DISTANCE_M, `fixture do teste precisa somar mais que o teto, somou ${farDistanceM}`);
      assert.ok(farDistanceM / dtSeconds < MAX_SPEED_MPS, 'fixture do teste precisa ficar plausível em velocidade, senão prova insufficient_track em vez de implausible_track');

      await insertFarTrackPointBypassingGuard(tripId, driverId, { ...ORIGIN, agoSeconds: startedAgoSeconds });
      await insertFarTrackPointBypassingGuard(tripId, driverId, { ...FAR, agoSeconds: secondPointAgoSeconds });

      const completed = await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driverToken, idempotencyKey: randomUUID() });
      assert.equal(completed.status, 200, JSON.stringify(completed.body));
      assert.equal(completed.body.data.status, 'completed', 'a corrida tem de FECHAR mesmo com medição implausível — nunca travar em in_progress (o CHECK de 0 a 500000km recusaria o UPDATE com o valor medido)');

      const row = await finalTripRow(tripId);
      assert.equal(row.final_distance_m, null);
      assert.equal(row.final_distance_source, 'implausible_track');
      assert.equal(row.final_price_cents, 1500, 'preço continua o da cotação, nunca afetado pela medição implausível');
    });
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

  test('GET /v1/trips/:id/receipt: corrida completed devolve o MESMO item que apareceria no histórico', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived'], driver.account.id, vehicleId);
    const code = await pickupCodeOf(tripId);
    await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: code } });
    await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });

    const history = await call(app, 'GET', '/v1/trips', { bearer: passenger.accessToken });
    const historyEntry = history.body.data.items.find((i: { tripId: string }) => i.tripId === tripId);
    assert.ok(historyEntry, 'precondição: a corrida concluída aparece no histórico');

    const receipt = await call(app, 'GET', `/v1/trips/${tripId}/receipt`, { bearer: passenger.accessToken });
    assert.equal(receipt.status, 200, JSON.stringify(receipt.body));
    assert.deepEqual(receipt.body.data, historyEntry, 'mesmo DTO do item de histórico, sem forma nova');
    assert.equal(receipt.body.data.pickupCode, undefined, 'nenhum pickupCode no comprovante (minimização PP-14)');

    // Não vaza endereço anonimizado: o comprovante usa o MESMO `toPassengerHistoryEntry` do histórico.
    const other = await newPassengerAndDriver(app);
    const strangerReceipt = await call(app, 'GET', `/v1/trips/${tripId}/receipt`, { bearer: other.passenger.accessToken });
    assert.equal(strangerReceipt.status, 404);
    assert.equal(strangerReceipt.body.error.code, 'not_found');
  });

  test('GET /v1/driver/trips: o período filtra pelo FIM da corrida, não pelo pedido (a que vira a meia-noite fica em "Hoje")', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived'], driver.account.id, vehicleId);
    await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: await pickupCodeOf(tripId) } });
    await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
    const { rows } = await owner.query<{ created_at: Date; completed_at: Date }>('SELECT created_at, completed_at FROM trips WHERE id = $1', [tripId]);
    const midnight = new Date(rows[0]!.created_at.getTime() + 1);
    assert.ok(midnight < rows[0]!.completed_at, 'precondição: a "meia-noite" cai entre o pedido e o fim');

    const idsWith = async (query: string): Promise<string[]> => {
      const reply = await call(app, 'GET', `/v1/driver/trips?${query}`, { bearer: driver.accessToken });
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      return reply.body.data.items.map((i: { tripId: string }) => i.tripId);
    };
    assert.deepEqual(await idsWith(`from=${midnight.toISOString()}`), [tripId]);
    assert.deepEqual(await idsWith(`to=${midnight.toISOString()}`), []);
  });

  test('GET /v1/driver/trips: ordena e pagina pelo FIM da corrida (a pedida antes e terminada depois vem primeiro)', async () => {
    const { passenger: first, driver, vehicleId } = await newPassengerAndDriver(app);
    const { passenger: second } = await newPassengerAndDriver(app);
    const request = async (passenger: typeof first): Promise<string> => {
      const quoteId = await insertFareQuote(passenger.account.id);
      const reply = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
      return reply.body.data.tripId;
    };
    const finish = async (tripId: string): Promise<void> => {
      await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived'], driver.account.id, vehicleId);
      await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: await pickupCodeOf(tripId) } });
      const done = await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
      assert.equal(done.status, 200, JSON.stringify(done.body));
    };
    const requestedFirst = await request(first);
    const requestedSecond = await request(second);
    await finish(requestedSecond);
    await finish(requestedFirst);

    const page1 = await call(app, 'GET', '/v1/driver/trips?limit=1', { bearer: driver.accessToken });
    assert.deepEqual(page1.body.data.items.map((i: { tripId: string }) => i.tripId), [requestedFirst]);
    const page2 = await call(app, 'GET', `/v1/driver/trips?limit=1&cursor=${encodeURIComponent(page1.body.data.nextCursor)}`, { bearer: driver.accessToken });
    assert.deepEqual(page2.body.data.items.map((i: { tripId: string }) => i.tripId), [requestedSecond]);
  });

  test('GET /v1/trips/:id/receipt: 404 not_found — corrida inexistente, mesma resposta de corrida de outra conta', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const missing = await call(app, 'GET', `/v1/trips/${randomUUID()}/receipt`, { bearer: passenger.accessToken });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'not_found');
  });

  test('GET /v1/trips/:id/receipt: 409 not_completed — corrida própria ainda em andamento', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;

    const tooEarly = await call(app, 'GET', `/v1/trips/${tripId}/receipt`, { bearer: passenger.accessToken });
    assert.equal(tooEarly.status, 409);
    assert.equal(tooEarly.body.error.code, 'not_completed');
  });

  test('GET /v1/trips/:id/receipt: corrida cancelled também tem comprovante (não é "só completed")', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await call(app, 'POST', `/v1/trips/${tripId}/cancel`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { reason: 'change_of_plans' } });

    const receipt = await call(app, 'GET', `/v1/trips/${tripId}/receipt`, { bearer: passenger.accessToken });
    assert.equal(receipt.status, 200, JSON.stringify(receipt.body));
    assert.equal(receipt.body.data.status, 'cancelled');
    assert.equal(receipt.body.data.fare, undefined, 'P2: corrida cancelada nunca foi cobrada');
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

  test('admin: papel suporte também não acessa o DETALHE nem o CANCELAMENTO (403 nas 3 rotas, não só na lista)', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;

    const supportAdmin = await adminSession('suporte');
    const detail = await app.inject({ method: 'GET', url: `/v1/admin/trips/${tripId}`, headers: { cookie: `vb_admin_session=${supportAdmin.cookie}` } });
    assert.equal(detail.statusCode, 403, 'GET /trips/:id deveria ser 403 para papel sem acesso');

    const cancel = await app.inject({
      method: 'POST',
      url: `/v1/admin/trips/${tripId}/cancel`,
      headers: { cookie: `vb_admin_session=${supportAdmin.cookie}`, 'x-csrf-token': supportAdmin.csrf, 'idempotency-key': randomUUID() },
      payload: { reason: 'tentativa sem papel — teste automatizado' },
    });
    assert.equal(cancel.statusCode, 403, 'POST /trips/:id/cancel deveria ser 403 para papel sem acesso, ANTES de qualquer efeito');

    const untouched = await owner.query<{ status: string }>(`SELECT status FROM trips WHERE id = $1`, [tripId]);
    assert.notEqual(untouched.rows[0]!.status, 'cancelled', 'a corrida não pode ter sido cancelada pela tentativa sem papel');
  });

  test('N18: admin cancela de QUALQUER fase não terminal, não só in_progress (achado da Íris na C15) — e grava admin_audit_log', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    // Só até driver_assigned (bem antes de in_progress) — a régua é `CANCELLABLE_FROM.admin` (@vuumbora/domain),
    // não um cheque fixo em "in_progress".
    await advanceTo(tripId, ['driver_assigned'], driver.account.id, vehicleId);

    const opAdmin = await adminSession('operacao');
    const cancel = await app.inject({
      method: 'POST',
      url: `/v1/admin/trips/${tripId}/cancel`,
      headers: { cookie: `vb_admin_session=${opAdmin.cookie}`, 'x-csrf-token': opAdmin.csrf, 'idempotency-key': randomUUID() },
      payload: { reason: 'cancelamento em driver_assigned — teste automatizado' },
    });
    const cancelBody = JSON.parse(cancel.body);
    assert.equal(cancel.statusCode, 200, JSON.stringify(cancelBody));
    assert.equal(cancelBody.data.status, 'cancelled');

    const audit = await owner.query<{ action: string; target_type: string; target_id: string; after: { reason?: string } }>(
      `SELECT action, target_type, target_id, after FROM admin_audit_log WHERE admin_id = $1 AND action = 'trip.admin_cancelled' AND target_id = $2`,
      [opAdmin.id, tripId],
    );
    assert.equal(audit.rowCount, 1, 'o cancelamento administrativo precisa deixar rastro em admin_audit_log');
    assert.equal(audit.rows[0]!.target_type, 'trip');
    assert.equal(audit.rows[0]!.after.reason, 'cancelamento em driver_assigned — teste automatizado');
  });

  test('A-BLOQ: bloquear o passageiro com corrida EM ANDAMENTO cancela a corrida na MESMA chamada (admin, trip_events e os dois admin_audit_log)', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'], driver.account.id, vehicleId);

    const opAdmin = await adminSession('operacao');
    const block = await app.inject({
      method: 'POST',
      url: `/v1/admin/passengers/${passenger.account.id}/block`,
      headers: { cookie: `vb_admin_session=${opAdmin.cookie}`, 'x-csrf-token': opAdmin.csrf, 'idempotency-key': randomUUID() },
      payload: { reason: 'bloqueio com corrida em andamento — teste automatizado' },
    });
    const blockBody = JSON.parse(block.body);
    assert.equal(block.statusCode, 200, JSON.stringify(blockBody));
    assert.equal(blockBody.data.status, 'blocked');
    assert.equal(blockBody.data.cancelledTripId, tripId, 'a resposta do bloqueio precisa apontar a corrida que cancelou');

    const trip = await owner.query<{ status: string; cancelled_by: string | null }>(`SELECT status, cancelled_by FROM trips WHERE id = $1`, [tripId]);
    assert.equal(trip.rows[0]!.status, 'cancelled');
    assert.equal(trip.rows[0]!.cancelled_by, 'admin');

    const event = await owner.query<{ actor_type: string; actor_id: string; to_status: string }>(
      `SELECT actor_type, actor_id, to_status FROM trip_events WHERE trip_id = $1 AND to_status = 'cancelled' ORDER BY created_at DESC LIMIT 1`,
      [tripId],
    );
    assert.deepEqual(event.rows[0], { actor_type: 'admin', actor_id: opAdmin.id, to_status: 'cancelled' });

    const blockAudit = await owner.query(`SELECT 1 FROM admin_audit_log WHERE admin_id = $1 AND action = 'passenger.blocked' AND target_id = $2`, [opAdmin.id, passenger.account.id]);
    assert.equal(blockAudit.rowCount, 1, 'o bloqueio da conta precisa deixar rastro em admin_audit_log');

    const tripAudit = await owner.query(`SELECT 1 FROM admin_audit_log WHERE admin_id = $1 AND action = 'trip.cancelled_by_passenger_block' AND target_id = $2`, [opAdmin.id, tripId]);
    assert.equal(tripAudit.rowCount, 1, 'o cancelamento da corrida (efeito do bloqueio) também precisa de uma linha PRÓPRIA em admin_audit_log (CR-09)');

    // O motorista não vê mais a corrida (mesma visibilidade A3 de qualquer corrida terminal: `current` vira null).
    const driverView = await call(app, 'GET', '/v1/driver/trips/current', { bearer: driver.accessToken });
    assert.equal(driverView.status, 200);
    assert.equal(driverView.body.data, null);
  });
});

describe('GET /v1/driver/summary/today (0061): ganhos/corridas/avaliação/tempo online do próprio motorista', () => {
  let app: FastifyInstance;

  before(async () => {
    const built = await build(true);
    app = built.app;
    opened.push(app);
  });

  test('sem corrida nenhuma: zerado e SEM avaliação (null, nunca 0); ligar/desligar pelas rotas reais soma onlineSeconds', async () => {
    const { driver } = await newPassengerAndDriver(app);

    const online = await call(app, 'PUT', '/v1/driver/availability', { bearer: driver.accessToken, body: { online: true, point: { latitude: -5.79, longitude: -35.2 } } });
    assert.equal(online.status, 200, JSON.stringify(online.body));
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const offline = await call(app, 'PUT', '/v1/driver/availability', { bearer: driver.accessToken, body: { online: false } });
    assert.equal(offline.status, 200, JSON.stringify(offline.body));

    const summary = await call(app, 'GET', '/v1/driver/summary/today', { bearer: driver.accessToken });
    assert.equal(summary.status, 200, JSON.stringify(summary.body));
    assert.equal(summary.body.data.completedTrips, 0);
    assert.equal(summary.body.data.earningsCents, 0);
    assert.equal(summary.body.data.rating, null, 'sem nota nenhuma recebida: null, nunca 0');
    assert.ok(summary.body.data.onlineSeconds >= 1, 'o período ligado->desligado (fechado de verdade) entrou no total');
    assert.equal(summary.body.data.onlineSince, null, 'está offline agora: o app não deve somar relógio nenhum sozinho');
    assert.ok(new Date(summary.body.data.asOf).getTime() > 0);
  });

  test('corrida concluída HOJE: ganho = o MESMO valor do histórico do motorista; avaliação recebida entra na média', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived'], driver.account.id, vehicleId);
    const code = await pickupCodeOf(tripId);
    await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: code } });
    const completed = await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
    assert.equal(completed.status, 200, JSON.stringify(completed.body));

    const driverHistory = await call(app, 'GET', '/v1/driver/trips', { bearer: driver.accessToken });
    const historyEntry = driverHistory.body.data.items.find((i: { tripId: string }) => i.tripId === tripId);
    assert.ok(historyEntry.payout);

    const afterTrip = await call(app, 'GET', '/v1/driver/summary/today', { bearer: driver.accessToken });
    assert.equal(afterTrip.body.data.completedTrips, 1);
    assert.equal(afterTrip.body.data.earningsCents, historyEntry.payout.amountCents, 'o resumo não pode inventar um ganho diferente do histórico');

    const rate = await call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { stars: 5 } });
    assert.equal(rate.status, 200, JSON.stringify(rate.body));

    const withRating = await call(app, 'GET', '/v1/driver/summary/today', { bearer: driver.accessToken });
    assert.deepEqual(withRating.body.data.rating, { average: 5, count: 1 });
  });
});

describe('Limite de consultas dos apps: por conta, não por endereço (01/01/2027)', () => {
  test('dois motoristas no MESMO endereço consultam a cada segundo sem se bloquear; quem abusa é contido sozinho', async () => {
    const { app } = await build(true);
    opened.push(app);
    const [one, two, rider] = await Promise.all([newPassengerAndDriver(app), newPassengerAndDriver(app), newPassengerAndDriver(app)]);
    const ip = randomIp();
    const ask = async (url: string, bearer: string) =>
      (await app.inject({ method: 'GET', url, headers: { 'x-forwarded-for': ip, authorization: `Bearer ${bearer}` } }));

    // Um minuto de app aberto em cada celular: 60 consultas de oferta, mais a corrida.
    for (let second = 0; second < 60; second += 1) {
      for (const driver of [one.driver, two.driver]) assert.equal((await ask('/v1/driver/offers/current', driver.accessToken)).statusCode, 200, `segundo ${second}`);
      assert.equal((await ask('/v1/trips/current', rider.passenger.accessToken)).statusCode, 200);
    }

    let refused = 0;
    for (let i = 0; i < 70; i += 1) {
      const res = await ask('/v1/driver/offers/current', one.driver.accessToken);
      if (res.statusCode !== 429) continue;
      refused += 1;
      assert.equal(res.json().error.code, 'rate_limited');
      assert.ok(Number(res.headers['retry-after']) > 0);
    }
    assert.equal(refused, 10, 'o teto é 120 por minuto por conta');
    assert.equal((await ask('/v1/driver/offers/current', two.driver.accessToken)).statusCode, 200, 'o vizinho de endereço segue normal');
  });
});
