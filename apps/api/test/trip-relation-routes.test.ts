/**
 * Favorito, avaliação, SOS e link compartilhado pelas ROTAS (M5, fatia C11+C12 — `docs/plano-m5.md`
 * §8/§9), contra o Postgres REAL com o app conectando como o papel restrito `vuumbora_api`. Mesma técnica
 * de `trip-lifecycle-routes.test.ts`: transições que o despacho (C5) produziria são simuladas por SQL
 * direto (`advanceTo`) só para chegar ao estado de onde a rota desta fatia parte.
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
import { drainBackgroundTasks } from '../src/lib/background-tasks.js';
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
  return (await adminWithEmail(role)).id;
}

/** Mesmo INSERT de `admin()`, mas devolvendo o e-mail gerado — o aviso do SOS (D-15) precisa dele para checar a caixa `mailbox`. */
async function adminWithEmail(role: string): Promise<{ id: string; email: string }> {
  const email = `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
  const res = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, email, `$2b$04$${'x'.repeat(53)}`, role],
  );
  return { id: res.rows[0]!.id, email };
}

/** Sessão de admin pronta (mesmo atalho de `trip-lifecycle-routes.test.ts`): grava direto pelo serviço, sem passar por login/2FA. */
async function adminSession(role: AdminRole): Promise<{ id: string; cookie: string; csrf: string }> {
  const id = await admin(role);
  const grant = await startAdminSession(apiPool, { id, name: `Admin ${role}`, email: `${role}-${id}@teste.vuumbora.dev`, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'teste' });
  return { id, cookie: grant.rawToken, csrf: grant.csrfToken };
}

/** Motorista APROVADO com veículo ATIVO (mesma receita de `trip-lifecycle-routes.test.ts`). */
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

/** Cotação fechada (D-06), pronta para `POST /v1/trips` consumir. */
async function insertFareQuote(accountId: string, category = 'vuumbora', ttlSeconds = 300): Promise<string> {
  const versionId = await currentFareVersion();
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

/** Avança a corrida por SQL direto até `status` — simula o despacho (C5), só para chegar ao ponto de partida da rota sob teste. */
async function advanceTo(tripId: string, path: readonly string[], driverId?: string, vehicleId?: string): Promise<void> {
  for (const status of path) {
    if (status === 'driver_assigned') {
      await owner.query(`UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3, matched_at = now(), matched_via = 'dispatch' WHERE id = $1`, [tripId, driverId, vehicleId]);
    } else {
      await owner.query(`UPDATE trips SET status = $2 WHERE id = $1`, [tripId, status]);
    }
  }
}

interface BuiltApp {
  readonly app: FastifyInstance;
}

async function build(): Promise<BuiltApp> {
  process.env['ALLOW_UNBILLED_TRIPS'] = 'true';
  const logStream = new Writable({ write(_chunk, _enc, cb) { cb(); } });
  const app = await buildApp({ logStream, mail: mailbox });
  await app.ready();
  return { app };
}

const mailbox = new FakeMailbox();
const opened: FastifyInstance[] = [];

async function call(app: FastifyInstance, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, options: { body?: unknown; bearer?: string; idempotencyKey?: string } = {}) {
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

/** Leva uma corrida até `completed` pelo caminho real (pedido -> aceite simulado -> chegada -> início com PIN -> fim). */
async function completedTrip(app: FastifyInstance) {
  const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
  const quoteId = await insertFareQuote(passenger.account.id);
  const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
  const tripId = requested.body.data.tripId;
  await advanceTo(tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived'], driver.account.id, vehicleId);
  const code = (await owner.query<{ code: string }>(`SELECT code FROM trip_pickup_codes WHERE trip_id = $1`, [tripId])).rows[0]!.code;
  await call(app, 'POST', `/v1/driver/trips/${tripId}/start`, { bearer: driver.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: code } });
  const completed = await call(app, 'POST', `/v1/driver/trips/${tripId}/complete`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
  assert.equal(completed.status, 200, JSON.stringify(completed.body));
  return { tripId, passenger, driver, vehicleId };
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  await ensureBaseline(owner);
  const rev = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Revisor', $1, $2, 'revisor_documentos') RETURNING id`,
    [`revisor-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, `$2b$04$${'x'.repeat(53)}`],
  );
  reviewerId = rev.rows[0]!.id;
});

after(async () => {
  await Promise.all(opened.map((a) => a.close()));
  await shutdown();
  await owner.end();
});

describe('§9: avaliação (POST /v1/trips/:id/rating)', () => {
  let app: FastifyInstance;
  before(async () => {
    const built = await build();
    app = built.app;
    opened.push(app);
  });

  test('corrida completed: avalia com sucesso, e uma segunda avaliação é 409 already_rated', async () => {
    const { tripId, passenger } = await completedTrip(app);
    const res = await call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { stars: 5 } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await owner.query(`SELECT stars FROM trip_ratings WHERE trip_id = $1`, [tripId]);
    assert.equal(row.rows[0]!.stars, 5);

    const again = await call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { stars: 3 } });
    assert.equal(again.status, 409, JSON.stringify(again.body));
    assert.equal(again.body.error.code, 'already_rated');
  });

  test('comentário: guarda o texto limpo, a central lê, e ele sai com a conta (a nota fica)', async () => {
    const { tripId, passenger } = await completedTrip(app);
    const rate = (body: unknown) => call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body });
    const long = await rate({ stars: 4, comment: 'a'.repeat(501) });
    assert.equal(long.status, 400);
    assert.ok(long.body.error.fields.comment);
    assert.equal((await rate({ stars: 4, comment: '  Carro limpo.\u0007\nVolto sempre.  ' })).status, 200);

    const session = await adminSession('operacao');
    const detail = await app.inject({ method: 'GET', url: `/v1/admin/trips/${tripId}`, headers: { cookie: `vb_admin_session=${session.cookie}` } });
    assert.deepEqual(detail.json().data.rating, { stars: 4, comment: 'Carro limpo.\nVolto sempre.' });

    // Nem o dono do banco reescreve a avaliação: só apagar o texto passa.
    await assert.rejects(owner.query(`UPDATE trip_ratings SET comment = 'outro' WHERE trip_id = $1`, [tripId]), { code: '42501' });
    await assert.rejects(owner.query(`UPDATE trip_ratings SET comment = NULL, stars = 1 WHERE trip_id = $1`, [tripId]), { code: '42501' });
    await assert.rejects(owner.query(`DELETE FROM trip_ratings WHERE trip_id = $1`, [tripId]), { code: '42501' });
    await owner.query(`SELECT delete_account($1, $2)`, [passenger.account.id, `$2b$04$${'x'.repeat(53)}`]);
    const left = await owner.query(`SELECT stars, comment FROM trip_ratings WHERE trip_id = $1`, [tripId]);
    assert.deepEqual(left.rows, [{ stars: 4, comment: null }]);
  });

  test('comentário em branco é avaliação sem comentário', async () => {
    const { tripId, passenger } = await completedTrip(app);
    const res = await call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { stars: 5, comment: ' \n ' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await owner.query(`SELECT comment FROM trip_ratings WHERE trip_id = $1`, [tripId])).rows[0]!.comment, null);
  });

  test('409 not_completed: corrida ainda em andamento', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const res = await call(app, 'POST', `/v1/trips/${requested.body.data.tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { stars: 4 } });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'not_completed');
  });

  test('400 validation_failed (fields.stars): fora do cache de idempotência — a MESMA chave volta a valer com nota válida', async () => {
    const { tripId, passenger } = await completedTrip(app);
    const key = randomUUID();
    const bad = await call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: key, body: { stars: 7 } });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.fields.stars);

    const good = await call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: key, body: { stars: 5 } });
    assert.equal(good.status, 200, 'a mesma chave segue valendo: o 400 não foi cacheado');
  });

  test('404 not_found: corrida de outro passageiro', async () => {
    const { tripId } = await completedTrip(app);
    const stranger = await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('estranho'), 'passenger');
    const res = await call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: stranger.accessToken, idempotencyKey: randomUUID(), body: { stars: 5 } });
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  });

  test('janela de avaliação (7 dias): corrida completed há mais de 7 dias é 409 rating_window_closed', async () => {
    const { tripId, passenger } = await completedTrip(app);
    await owner.query(`UPDATE trips SET completed_at = now() - interval '8 days' WHERE id = $1`, [tripId]);
    const res = await call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { stars: 5 } });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'rating_window_closed');
  });

  test('favorite: true favorita o motorista no mesmo golpe (efeito igual a PUT /v1/favorite-driver)', async () => {
    const { tripId, passenger, driver } = await completedTrip(app);
    const res = await call(app, 'POST', `/v1/trips/${tripId}/rating`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { stars: 5, favorite: true } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const favorite = await call(app, 'GET', '/v1/favorite-driver', { bearer: passenger.accessToken });
    assert.equal(favorite.body.data.driverId, driver.account.id);
  });
});

describe('0068: lugares salvos (GET/PUT/DELETE /v1/saved-places)', () => {
  let app: FastifyInstance;
  before(async () => {
    const built = await build();
    app = built.app;
    opened.push(app);
  });
  const register = (type: 'passenger' | 'driver') => makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('lugares'), type);
  const home = { kind: 'home', name: 'Casa', address: 'Rua Dr. José Gonçalves, 100, Lagoa Nova', neighborhood: 'Lagoa Nova', lat: -5.811, lng: -35.2065 };
  const place = (id: string) => `/v1/saved-places/${id}`;

  test('salva, altera e apaga; repetir o envio não duplica; outra casa substitui a anterior', async () => {
    const { accessToken: bearer } = await register('passenger');
    const [homeId, newHomeId, gymId] = [randomUUID(), randomUUID(), randomUUID()];
    const list = async () => (await call(app, 'GET', '/v1/saved-places', { bearer })).body.data.places as { id: string; name: string }[];
    assert.deepEqual(await list(), []);

    const gym = { kind: 'favorite', name: 'Academia', address: 'Av. Salgado Filho, 2000', lat: -5.84, lng: -35.21 };
    assert.equal((await call(app, 'PUT', place(gymId), { bearer, body: gym })).status, 200);
    for (let i = 0; i < 2; i += 1) assert.equal((await call(app, 'PUT', place(homeId), { bearer, body: home })).status, 200);
    assert.deepEqual(await list(), [{ id: homeId, ...home }, { id: gymId, ...gym }]);

    await call(app, 'PUT', place(newHomeId), { bearer, body: { ...home, address: 'Rua Nova, 5' } });
    await call(app, 'PUT', place(gymId), { bearer, body: { ...gym, name: ' Academia\nnova ' } });
    assert.deepEqual((await list()).map((p) => [p.id, p.name]), [[newHomeId, 'Casa'], [gymId, 'Academia nova']]);

    for (let i = 0; i < 2; i += 1) assert.equal((await call(app, 'DELETE', place(newHomeId), { bearer })).status, 200);
    assert.deepEqual((await list()).map((p) => p.id), [gymId]);
  });

  test('cada pessoa só vê e só mexe no que é dela; motorista não tem a função; sem sessão é 401', async () => {
    const [ana, bia, driver] = [await register('passenger'), await register('passenger'), await register('driver')];
    const id = randomUUID();
    await call(app, 'PUT', place(id), { bearer: ana.accessToken, body: home });
    await call(app, 'PUT', place(id), { bearer: bia.accessToken, body: { ...home, address: 'Rua da Bia, 1' } });
    await call(app, 'DELETE', place(id), { bearer: bia.accessToken });
    const mine = await call(app, 'GET', '/v1/saved-places', { bearer: ana.accessToken });
    assert.deepEqual(mine.body.data.places, [{ id, ...home }]);
    assert.equal((await call(app, 'GET', '/v1/saved-places', { bearer: driver.accessToken })).status, 403);
    assert.equal((await call(app, 'GET', '/v1/saved-places')).status, 401);
  });

  test('recusa dado inválido e passa do teto com 409, inclusive com envios ao mesmo tempo', async () => {
    const { accessToken: bearer } = await register('passenger');
    for (const bad of [{ ...home, lat: 91 }, { ...home, name: ' ' }, { ...home, name: 'a'.repeat(41) }, { ...home, kind: 'casa' }, { ...home, address: undefined }]) {
      assert.equal((await call(app, 'PUT', place(randomUUID()), { bearer, body: bad })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await call(app, 'PUT', place('nao-e-uuid'), { bearer, body: home })).status, 404);
    const statuses = await Promise.all(Array.from({ length: 23 }, () => call(app, 'PUT', place(randomUUID()), { bearer, body: { ...home, kind: 'favorite' } }).then((r) => r.status)));
    assert.deepEqual([statuses.filter((s) => s === 200).length, statuses.filter((s) => s === 409).length], [20, 3]);
  });

  test('sair da plataforma apaga os lugares', async () => {
    const { accessToken: bearer, account } = await register('passenger');
    await call(app, 'PUT', place(randomUUID()), { bearer, body: home });
    await owner.query(`SELECT delete_account($1, $2)`, [account.id, `$2b$04$${'x'.repeat(53)}`]);
    assert.equal((await owner.query(`SELECT 1 FROM passenger_saved_places WHERE passenger_id = $1`, [account.id])).rowCount, 0);
  });
});

describe('§9: favorito (GET/PUT/DELETE /v1/favorite-driver)', () => {
  let app: FastifyInstance;
  before(async () => {
    const built = await build();
    app = built.app;
    opened.push(app);
  });

  test('GET sem favorito: null, nunca 404', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const res = await call(app, 'GET', '/v1/favorite-driver', { bearer: passenger.accessToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.data, null);
  });

  test('PUT sem corrida CONCLUÍDA com o motorista: 409 no_completed_trip_with_driver — e NADA é gravado', async () => {
    const { passenger, driver } = await newPassengerAndDriver(app);
    const res = await call(app, 'PUT', '/v1/favorite-driver', { bearer: passenger.accessToken, body: { driverId: driver.account.id } });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'no_completed_trip_with_driver');
    const row = await owner.query(`SELECT 1 FROM passenger_favorite_drivers WHERE passenger_id = $1`, [passenger.account.id]);
    assert.equal(row.rowCount, 0);
  });

  test('PUT com corrida concluída: favorita; resposta nunca traz disponibilidade (N22); set() SOBRESCREVE (nunca lista)', async () => {
    const { passenger, driver } = await completedTrip(app);
    const res = await call(app, 'PUT', '/v1/favorite-driver', { bearer: passenger.accessToken, body: { driverId: driver.account.id } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body.data).sort(), ['driverId', 'firstName'], 'nunca disponibilidade (N22)');
    assert.equal(res.body.data.driverId, driver.account.id);

    // Trocar de favorito: SOBRESCREVE, não acumula — precisa de OUTRA corrida concluída com o segundo motorista.
    const quote2 = await insertFareQuote(passenger.account.id);
    const requested2 = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId: quote2, paymentMethodId: 'test' } });
    const driver2 = await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('motorista2'), 'driver');
    const { vehicleId: vehicleId2 } = await promoteToApprovedDriver(driver2.account.id);
    await advanceTo(requested2.body.data.tripId, ['driver_assigned', 'driver_en_route', 'driver_arrived'], driver2.account.id, vehicleId2);
    const code2 = (await owner.query<{ code: string }>(`SELECT code FROM trip_pickup_codes WHERE trip_id = $1`, [requested2.body.data.tripId])).rows[0]!.code;
    await call(app, 'POST', `/v1/driver/trips/${requested2.body.data.tripId}/start`, { bearer: driver2.accessToken, idempotencyKey: randomUUID(), body: { pickupCode: code2 } });
    await call(app, 'POST', `/v1/driver/trips/${requested2.body.data.tripId}/complete`, { bearer: driver2.accessToken, idempotencyKey: randomUUID() });

    const switched = await call(app, 'PUT', '/v1/favorite-driver', { bearer: passenger.accessToken, body: { driverId: driver2.account.id } });
    assert.equal(switched.status, 200, JSON.stringify(switched.body));
    const count = await owner.query(`SELECT count(*) FROM passenger_favorite_drivers WHERE passenger_id = $1`, [passenger.account.id]);
    assert.equal(count.rows[0].count, '1', 'nunca uma lista — um favorito só, SOBRESCRITO');
    const now = await call(app, 'GET', '/v1/favorite-driver', { bearer: passenger.accessToken });
    assert.equal(now.body.data.driverId, driver2.account.id);
  });

  test('DELETE é idempotente: sem favorito nenhum também é sucesso', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const res = await call(app, 'DELETE', '/v1/favorite-driver', { bearer: passenger.accessToken });
    assert.equal(res.status, 200);
  });

  test('DELETE remove o favorito existente', async () => {
    const { passenger, driver } = await completedTrip(app);
    await call(app, 'PUT', '/v1/favorite-driver', { bearer: passenger.accessToken, body: { driverId: driver.account.id } });
    const del = await call(app, 'DELETE', '/v1/favorite-driver', { bearer: passenger.accessToken });
    assert.equal(del.status, 200);
    const after = await call(app, 'GET', '/v1/favorite-driver', { bearer: passenger.accessToken });
    assert.equal(after.body.data, null);
  });
});

describe('§8: SOS (POST /v1/trips/:id/sos, POST /v1/driver/trips/:id/sos)', () => {
  let app: FastifyInstance;
  before(async () => {
    const built = await build();
    app = built.app;
    opened.push(app);
  });

  test('passageiro: grava o alerta (chega a trip_safety_alerts, a fonte que o painel lê) e repetir com a MESMA chave não duplica', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    const key = randomUUID();
    const first = await call(app, 'POST', `/v1/trips/${tripId}/sos`, { bearer: passenger.accessToken, idempotencyKey: key, body: { point: { latitude: -5.8, longitude: -35.2 } } });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.ok(first.body.data.alertId);

    const replay = await call(app, 'POST', `/v1/trips/${tripId}/sos`, { bearer: passenger.accessToken, idempotencyKey: key, body: { point: { latitude: -5.8, longitude: -35.2 } } });
    assert.deepEqual(replay.body, first.body, 'replay devolve o MESMO alertId');

    const rows = await owner.query(`SELECT raised_by_role, point_lat, point_lng FROM trip_safety_alerts WHERE trip_id = $1`, [tripId]);
    assert.equal(rows.rowCount, 1, 'uma chamada repetida nunca duplica o alerta');
    assert.equal(rows.rows[0]!.raised_by_role, 'passenger');
    assert.equal(Number(rows.rows[0]!.point_lat), -5.8);
  });

  test('passageiro: sem point também é aceito (best effort)', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const res = await call(app, 'POST', `/v1/trips/${requested.body.data.tripId}/sos`, { bearer: passenger.accessToken, idempotencyKey: randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('motorista ATRIBUÍDO grava o alerta do lado dele; outro motorista (não atribuído) recebe 404, nunca 403', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);

    const ok = await call(app, 'POST', `/v1/driver/trips/${tripId}/sos`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const rows = await owner.query(`SELECT raised_by_role FROM trip_safety_alerts WHERE trip_id = $1 AND raised_by_role = 'driver'`, [tripId]);
    assert.equal(rows.rowCount, 1);

    const stranger = await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('motorista-estranho'), 'driver');
    const strangerRes = await call(app, 'POST', `/v1/driver/trips/${tripId}/sos`, { bearer: stranger.accessToken, idempotencyKey: randomUUID() });
    assert.equal(strangerRes.status, 404, JSON.stringify(strangerRes.body));
    assert.equal(strangerRes.body.error.code, 'not_found');
  });

  test('404 not_found: corrida inexistente, nos dois lados', async () => {
    const { passenger, driver } = await newPassengerAndDriver(app);
    const passengerRes = await call(app, 'POST', `/v1/trips/${randomUUID()}/sos`, { bearer: passenger.accessToken, idempotencyKey: randomUUID() });
    assert.equal(passengerRes.status, 404);
    const driverRes = await call(app, 'POST', `/v1/driver/trips/${randomUUID()}/sos`, { bearer: driver.accessToken, idempotencyKey: randomUUID() });
    assert.equal(driverRes.status, 404);
  });
});

describe('§8/D-15: aviso por e-mail do SOS — nunca o próprio alerta', () => {
  let app: FastifyInstance;
  before(async () => {
    const built = await build();
    app = built.app;
    opened.push(app);
  });

  test('grava o alerta e avisa dono/operacao por e-mail; suporte não participa, não recebe', async () => {
    const dono = await adminWithEmail('dono');
    const operacao = await adminWithEmail('operacao');
    const suporte = await adminWithEmail('suporte');
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;

    const res = await call(app, 'POST', `/v1/trips/${tripId}/sos`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { point: { latitude: -5.81, longitude: -35.21 } } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await drainBackgroundTasks();

    assert.equal(mailbox.to(dono.email).length, 1, 'dono recebe o aviso');
    assert.equal(mailbox.to(operacao.email).length, 1, 'operacao recebe o aviso');
    assert.equal(mailbox.to(suporte.email).length, 0, 'suporte não opera o SOS ao vivo, não recebe');

    const sent = mailbox.to(dono.email)[0]!;
    assert.match(sent.subject, /SOS/);
    assert.match(sent.text, new RegExp(tripId));
    assert.match(sent.text, /-5\.81000/);
  });

  test('repetir com a MESMA Idempotency-Key não dispara um segundo e-mail (só a inserção FRESCA avisa)', async () => {
    const dono = await adminWithEmail('dono');
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    const key = randomUUID();

    await call(app, 'POST', `/v1/trips/${tripId}/sos`, { bearer: passenger.accessToken, idempotencyKey: key });
    await drainBackgroundTasks();
    const replay = await call(app, 'POST', `/v1/trips/${tripId}/sos`, { bearer: passenger.accessToken, idempotencyKey: key });
    assert.equal(replay.status, 200);
    await drainBackgroundTasks();

    assert.equal(mailbox.to(dono.email).length, 1, 'o replay não reenvia o aviso');
  });

  test('entrega de e-mail falhando: o alerta é gravado e a resposta continua 200 (e-mail nunca derruba o SOS)', async () => {
    const dono = await adminWithEmail('dono');
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;

    mailbox.failing = true;
    try {
      const res = await call(app, 'POST', `/v1/trips/${tripId}/sos`, { bearer: passenger.accessToken, idempotencyKey: randomUUID() });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      await drainBackgroundTasks();
      const rows = await owner.query(`SELECT 1 FROM trip_safety_alerts WHERE trip_id = $1`, [tripId]);
      assert.equal(rows.rowCount, 1, 'o alerta foi gravado mesmo com a entrega de e-mail falhando');
      assert.equal(mailbox.to(dono.email).length, 0, 'a falha simulada realmente impediu a entrega (prova de que o teste testa o que diz testar)');
    } finally {
      mailbox.failing = false;
    }
  });
});

describe('§9/C12: link de viagem compartilhada (POST /v1/trips/:id/share, GET /v1/share/:token)', () => {
  let app: FastifyInstance;
  before(async () => {
    const built = await build();
    app = built.app;
    opened.push(app);
  });

  test('cria o link; a leitura pública mostra status e motorista, sem passageiro nem PIN', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);

    const shared = await call(app, 'POST', `/v1/trips/${tripId}/share`, { bearer: passenger.accessToken, idempotencyKey: randomUUID() });
    assert.equal(shared.status, 200, JSON.stringify(shared.body));
    assert.ok(shared.body.data.token);
    assert.ok(shared.body.data.expiresAt);

    const view = await call(app, 'GET', `/v1/share/${shared.body.data.token}`);
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.equal(view.body.data.status, 'driver_en_route');
    assert.equal(view.body.data.driver.plate, (await owner.query(`SELECT plate FROM vehicles WHERE id = $1`, [vehicleId])).rows[0]!.plate);
    assert.deepEqual(Object.keys(view.body.data).sort(), ['driver', 'status'], 'nunca passageiro, nunca PIN — só o que SharedTripSnapshot permite (sem GPS do motorista no fixture)');
  });

  test('idempotente: MESMA idempotencyKey e idempotencyKey DIFERENTE devolvem o MESMO token (UNIQUE(trip_id), nunca gera um segundo)', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;

    const first = await call(app, 'POST', `/v1/trips/${tripId}/share`, { bearer: passenger.accessToken, idempotencyKey: randomUUID() });
    const second = await call(app, 'POST', `/v1/trips/${tripId}/share`, { bearer: passenger.accessToken, idempotencyKey: randomUUID() });
    assert.equal(first.body.data.token, second.body.data.token, 'idempotencyKey diferente, MESMO link (regra de negócio, não só cache de replay)');
    const count = await owner.query(`SELECT count(*) FROM trip_share_links WHERE trip_id = $1`, [tripId]);
    assert.equal(count.rows[0].count, '1');
  });

  test('link expira no fim da corrida: depois de completed, a leitura pública é 404 not_found (mesmo com expires_at de 24h ainda no futuro)', async () => {
    const { tripId, passenger } = await completedTrip(app);
    const shared = await call(app, 'POST', `/v1/trips/${tripId}/share`, { bearer: passenger.accessToken, idempotencyKey: randomUUID() });
    assert.equal(shared.status, 200, JSON.stringify(shared.body));
    const expiresAt = new Date(shared.body.data.expiresAt);
    assert.ok(expiresAt.getTime() > Date.now(), 'precondição: o TETO de 24h ainda não venceu');

    const view = await call(app, 'GET', `/v1/share/${shared.body.data.token}`);
    assert.equal(view.status, 404, JSON.stringify(view.body));
    assert.equal(view.body.error.code, 'not_found');
  });

  test('GET /v1/share/:token: token inexistente é 404 not_found, mesma resposta', async () => {
    const res = await call(app, 'GET', '/v1/share/token-que-nao-existe-00000000000000000000000000');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  });

  test('404 not_found: corrida de outro passageiro', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const stranger = await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('estranho-share'), 'passenger');
    const res = await call(app, 'POST', `/v1/trips/${requested.body.data.tripId}/share`, { bearer: stranger.accessToken, idempotencyKey: randomUUID() });
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  });
});

describe('§8/C15: quadro ops.sos no painel (GET /v1/admin/safety-alerts)', () => {
  let app: FastifyInstance;
  before(async () => {
    const built = await build();
    app = built.app;
    opened.push(app);
  });

  test('dono/operacao veem o alerta gravado pela rota do passageiro, mais recente primeiro; suporte leva 403', async () => {
    const { passenger } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    const raised = await call(app, 'POST', `/v1/trips/${tripId}/sos`, { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { point: { latitude: -5.81, longitude: -35.2 } } });
    assert.equal(raised.status, 200, JSON.stringify(raised.body));

    const operacao = await adminSession('operacao');
    const list = await app.inject({ method: 'GET', url: '/v1/admin/safety-alerts', headers: { cookie: `vb_admin_session=${operacao.cookie}` } });
    const listBody = JSON.parse(list.body);
    assert.equal(list.statusCode, 200, list.body);
    const found = listBody.data.items.find((i: { tripId: string }) => i.tripId === tripId);
    assert.ok(found, 'o alerta recém-gravado aparece na listagem do painel');
    assert.equal(found.raisedByRole, 'passenger');
    assert.equal(found.raisedById, passenger.account.id);
    assert.equal(found.point.latitude, -5.81);
    assert.equal(found.alertId, raised.body.data.alertId);

    const suporte = await adminSession('suporte');
    const denied = await app.inject({ method: 'GET', url: '/v1/admin/safety-alerts', headers: { cookie: `vb_admin_session=${suporte.cookie}` } });
    assert.equal(denied.statusCode, 403);
  });

  test('paginação por cursor: limit=1 devolve nextCursor, e a segunda página não repete o primeiro item', async () => {
    const { passenger: p1 } = await newPassengerAndDriver(app);
    const { passenger: p2 } = await newPassengerAndDriver(app);
    for (const passenger of [p1, p2]) {
      const quoteId = await insertFareQuote(passenger.account.id);
      const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
      await call(app, 'POST', `/v1/trips/${requested.body.data.tripId}/sos`, { bearer: passenger.accessToken, idempotencyKey: randomUUID() });
    }
    const dono = await adminSession('dono');
    const firstPage = await app.inject({ method: 'GET', url: '/v1/admin/safety-alerts?limit=1', headers: { cookie: `vb_admin_session=${dono.cookie}` } });
    const firstBody = JSON.parse(firstPage.body);
    assert.equal(firstPage.statusCode, 200, firstPage.body);
    assert.equal(firstBody.data.items.length, 1);
    assert.ok(firstBody.data.nextCursor);

    const secondPage = await app.inject({ method: 'GET', url: `/v1/admin/safety-alerts?limit=5&cursor=${encodeURIComponent(firstBody.data.nextCursor)}`, headers: { cookie: `vb_admin_session=${dono.cookie}` } });
    const secondBody = JSON.parse(secondPage.body);
    assert.equal(secondPage.statusCode, 200, secondPage.body);
    assert.ok(!secondBody.data.items.some((i: { alertId: string }) => i.alertId === firstBody.data.items[0].alertId), 'a 2ª página não repete o item da 1ª');
  });

  test('400 invalid_cursor: cursor adulterado', async () => {
    const dono = await adminSession('dono');
    const res = await app.inject({ method: 'GET', url: '/v1/admin/safety-alerts?cursor=lixo-adulterado', headers: { cookie: `vb_admin_session=${dono.cookie}` } });
    assert.equal(res.statusCode, 400, res.body);
  });
});


describe('A9: conversa da corrida (/v1/trips/:id/messages e /v1/driver/trips/:id/messages)', () => {
  let app: FastifyInstance;
  before(async () => {
    const built = await build();
    app = built.app;
    opened.push(app);
  });

  /** Corrida aceita: as duas contas, e o endereço da conversa de cada lado. */
  async function talking() {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId: string = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned'], driver.account.id, vehicleId);
    const side = (bearer: string, base: string) => ({
      send: (text: unknown, clientId: string = randomUUID()) => call(app, 'POST', base, { bearer, body: { clientId, text } }),
      list: async () => (await call(app, 'GET', base, { bearer })).body.data as { open: boolean; messages: { id: string; mine: boolean; text: string; read: boolean }[] },
      read: (lastId: string) => call(app, 'POST', `${base}/read`, { bearer, body: { lastId } }),
    });
    return { tripId, vehicleId, driver, passenger, p: side(passenger.accessToken, `/v1/trips/${tripId}/messages`), d: side(driver.accessToken, `/v1/driver/trips/${tripId}/messages`) };
  }
  const cancel = (tripId: string) => owner.query(`UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'system' WHERE id = $1`, [tripId]);
  const stored = async (tripId: string) => Number((await owner.query(`SELECT count(*) AS n FROM trip_messages WHERE trip_id = $1`, [tripId])).rows[0].n);

  test('cada lado vê a conversa em ordem e sabe o que é seu; lido vale só até onde a pessoa viu', async () => {
    const { p, d } = await talking();
    const first = await p.send('  Estou no portão azul\u0000 ');
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual([first.body.data.mine, first.body.data.text, first.body.data.read], [true, 'Estou no portão azul', false]);
    await p.send('Blusa vermelha');
    await d.send('Chego em 2 minutos');

    const seen = await d.list();
    assert.equal(seen.open, true);
    assert.deepEqual(seen.messages.map((m) => [m.mine, m.text]), [[false, 'Estou no portão azul'], [false, 'Blusa vermelha'], [true, 'Chego em 2 minutos']]);
    assert.equal((await d.read(seen.messages[0]!.id)).status, 200);
    assert.deepEqual((await p.list()).messages.map((m) => [m.mine, m.read]), [[true, true], [true, false], [false, false]], 'a segunda ainda não foi vista, e a do motorista não é lida por ele mesmo');
  });

  test('o mesmo envio repetido não cria duas mensagens; texto vazio, só espaço ou longo demais é recusado', async () => {
    const { tripId, p } = await talking();
    const clientId = randomUUID();
    const a = await p.send('Oi', clientId);
    const b = await p.send('Oi', clientId);
    assert.equal(a.body.data.id, b.body.data.id);
    assert.equal(a.body.data.clientId, clientId);
    assert.equal(await stored(tripId), 1);
    for (const text of ['', '   \n ', 'x'.repeat(501), 7]) assert.equal((await p.send(text)).body.error.code, 'invalid_body', JSON.stringify(text).slice(0, 20));
    assert.equal((await p.send('x'.repeat(500))).status, 200);
    assert.equal((await p.send('Oi', 'não é uuid')).status, 400);
  });

  test('quem não é da corrida recebe 404 em tudo, e cada papel só usa o próprio caminho', async () => {
    const { tripId, p, passenger } = await talking();
    await p.send('segredo');
    const other = await talking();
    for (const [bearer, base] of [[other.passenger.accessToken, `/v1/trips/${tripId}/messages`], [other.driver.accessToken, `/v1/driver/trips/${tripId}/messages`]] as const) {
      assert.equal((await call(app, 'GET', base, { bearer })).status, 404);
      assert.equal((await call(app, 'POST', base, { bearer, body: { clientId: randomUUID(), text: 'oi' } })).status, 404);
      assert.equal((await call(app, 'POST', `${base}/read`, { bearer, body: { lastId: randomUUID() } })).status, 404);
    }
    assert.equal((await call(app, 'GET', `/v1/driver/trips/${tripId}/messages`, { bearer: passenger.accessToken })).status, 403);
    assert.equal((await call(app, 'GET', `/v1/trips/${tripId}/messages`)).status, 401);
    assert.equal(await stored(tripId), 1);
  });

  test('a conversa some quando a corrida termina, e não dá mais para escrever', async () => {
    const { tripId, p, d } = await talking();
    await p.send('oi');
    await advanceTo(tripId, ['driver_en_route', 'driver_arrived']);
    assert.equal((await p.list()).messages.length, 1, 'continua enquanto a corrida anda');
    await cancel(tripId);
    assert.equal(await stored(tripId), 0);
    assert.deepEqual(await p.list(), { open: false, messages: [] });
    assert.equal((await d.send('tchau')).body.error.code, 'conversation_closed');
  });

  test('motorista que devolve a corrida leva a conversa junto: o próximo começa do zero', async () => {
    const { tripId, p, d } = await talking();
    await p.send('meu recado ao primeiro motorista');
    await owner.query(`UPDATE trips SET status = 'searching_driver', driver_id = NULL, vehicle_id = NULL WHERE id = $1`, [tripId]);
    assert.equal(await stored(tripId), 0);
    assert.equal((await d.send('ainda aqui')).status, 404);
    assert.equal((await p.send('tem alguém?')).body.error.code, 'conversation_closed');
    const next = await newPassengerAndDriver(app);
    await advanceTo(tripId, ['driver_assigned'], next.driver.account.id, next.vehicleId);
    const seen = await call(app, 'GET', `/v1/driver/trips/${tripId}/messages`, { bearer: next.driver.accessToken });
    assert.deepEqual(seen.body.data, { open: true, messages: [] });
  });

  test('mensagem gravada enquanto a corrida termina não sobra no banco', async () => {
    const { tripId, passenger } = await talking();
    const sending = await owner.connect();
    await sending.query('BEGIN');
    await sending.query(`INSERT INTO trip_messages (trip_id, sender_role, sender_id, client_id, body) VALUES ($1, 'passenger', $2, $3, 'no limite')`, [tripId, passenger.account.id, randomUUID()]);
    let ended = false;
    const ending = cancel(tripId).then(() => { ended = true; });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(ended, false, 'o fim da corrida espera o envio terminar');
    await sending.query('COMMIT');
    sending.release();
    await ending;
    assert.equal(await stored(tripId), 0);
  });

  test('o banco recusa sozinho remetente trocado e corrida encerrada', async () => {
    const { tripId, passenger, driver } = await talking();
    const insert = (role: string, id: string) => owner.query(`INSERT INTO trip_messages (trip_id, sender_role, sender_id, client_id, body) VALUES ($1, $2, $3, $4, 'x')`, [tripId, role, id, randomUUID()]);
    await assert.rejects(insert('driver', passenger.account.id), (err: { constraint?: string }) => err.constraint === 'trip_messages_sender_mismatch');
    await insert('driver', driver.account.id);
    await cancel(tripId);
    await assert.rejects(insert('passenger', passenger.account.id), (err: { constraint?: string }) => err.constraint === 'trip_messages_trip_open');
  });

  test('30 mensagens por minuto por conta: a seguinte espera, e o outro lado segue escrevendo', async () => {
    const { p, d } = await talking();
    for (let i = 0; i < 30; i += 1) assert.equal((await p.send(`m${i}`)).status, 200);
    const blocked = await p.send('mais uma');
    assert.deepEqual([blocked.status, blocked.body.error.code], [429, 'too_many_messages']);
    assert.equal((await d.send('calma')).status, 200);
  });
});
