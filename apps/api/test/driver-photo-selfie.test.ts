/**
 * Foto do motorista e selfie de conferência pelas ROTAS (docs/contrato-foto-motorista.md, migração 0065), com o
 * armazenamento em volume numa pasta temporária e o app no papel restrito `vuumbora_api`.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { AdminRole } from '../src/domain/admin.js';
import { drainBackgroundTasks } from '../src/lib/background-tasks.js';
import { createVolumeDocumentStorage } from '../src/lib/document-storage-volume.js';
import { driverPhotoUrl, isValidDriverPhotoUrl } from '../src/lib/driver-photo-url.js';
import { stripJpegMetadata } from '../src/lib/strip-jpeg-metadata.js';
import { purgeSelfieFiles } from '../src/services/identity-check-service.js';
import { prepararBanco } from '../src/migrate.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { pool as apiPool, shutdown } from './helpers/harness.js';
import { withDriver, type PushPayload } from '../src/services/push-notification-service.js';
import { FakeMailbox, makeClient, PASSWORD, randomIp, uniqueEmail } from './helpers/identity-kit.js';
import { ensureBaseline } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const PUBLIC_URL = process.env['API_PUBLIC_URL']!;
const dir = mkdtempSync(join(tmpdir(), 'vb-fotos-'));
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
  const storage = createVolumeDocumentStorage({ dir, publicUrl: PUBLIC_URL, masterKey: Buffer.alloc(32, 9) });
  const app = await buildApp({ logStream, mail: mailbox, documents: { storage, urlTtlSeconds: 300 } });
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
  rmSync(dir, { recursive: true, force: true });
});

type App = FastifyInstance;
const HERE = { latitude: ORIGIN.lat, longitude: ORIGIN.lng };
const segment = (marker: number, data: string) => Buffer.concat([Buffer.from([0xff, marker, 0, data.length + 2]), Buffer.from(data, 'latin1')]);
/** JPEG mínimo: cabeçalho, quadro e dados, sem metadados. */
const picture = (text: string, extra: readonly Buffer[] = []) =>
  Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe0, 'JFIF'), ...extra, segment(0xda, 'x'), Buffer.from(`${text}-${randomUUID()}`), Buffer.from([0xff, 0xd9])]);
const pathOf = (url: string) => url.slice(PUBLIC_URL.length);
const filesOf = (driverId: string) => { try { return readdirSync(join(dir, 'driver-docs', driverId)); } catch { return []; } };
const goOnline = (app: App, bearer: string) => call(app, 'PUT', '/v1/driver/availability', { bearer, body: { online: true, point: HERE } });
const checksOf = async (driverId: string) => (await owner.query(`SELECT id, status, reason, trip_id, storage_key FROM driver_identity_checks WHERE driver_id = $1 ORDER BY created_at`, [driverId])).rows;

async function raw(app: App, method: 'GET' | 'PUT', url: string, headers: Record<string, string> = {}, payload?: Buffer) {
  return app.inject({ method, url, headers: { 'x-forwarded-for': randomIp(), ...headers }, ...(payload ? { payload } : {}) });
}

async function upload(app: App, bearer: string, url: string, body: Buffer, extra: object = {}) {
  const sha256 = createHash('sha256').update(body).digest('hex');
  const asked = await call(app, 'POST', url, { bearer, body: { contentType: 'image/jpeg', sizeBytes: body.length, sha256, ...extra } });
  if (asked.status !== 200) return asked;
  const sent = await raw(app, 'PUT', pathOf(asked.body.data.uploadUrl), asked.body.data.headers, body);
  assert.equal(sent.statusCode, 200, sent.body);
  return asked;
}

async function sendSelfie(app: App, bearer: string, body = picture('selfie')): Promise<string> {
  const asked = await upload(app, bearer, '/v1/driver/identity-check/upload-url', body);
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  const done = await call(app, 'POST', `/v1/driver/identity-check/${asked.body.data.checkId}/submit`, { bearer });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return asked.body.data.checkId;
}

/** Troca a foto aprovada da semente (sem arquivo) por uma enviada pelo caminho real. */
async function sendPhoto(app: App, driver: { accessToken: string; account: { id: string } }, body = picture('foto')): Promise<string> {
  const asked = await upload(app, driver.accessToken, '/v1/driver/documents/upload-url', body, { typeCode: 'profile_photo' });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  const id = asked.body.data.documentId as string;
  assert.equal((await call(app, 'POST', `/v1/driver/documents/${id}/submit`, { bearer: driver.accessToken })).status, 200);
  return id;
}
const dropPhoto = (driverId: string) => owner.query(`UPDATE driver_documents SET status = 'superseded' WHERE driver_id = $1 AND type_code = 'profile_photo' AND status = 'approved'`, [driverId]);

async function asAdmin(app: App, session: { cookie: string; csrf: string }, method: 'GET' | 'POST', url: string, body?: unknown, csrf = session.csrf) {
  const res = await app.inject({
    method, url: `/v1/admin${url}`,
    headers: { cookie: `vb_admin_session=${session.cookie}`, 'x-csrf-token': csrf, 'idempotency-key': randomUUID(), 'x-forwarded-for': randomIp() },
    ...(body !== undefined ? { payload: body as object } : {}),
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function tripWithDriver(app: App) {
  const pair = await newPassengerAndDriver(app);
  const quoteId = await insertFareQuote(pair.passenger.account.id);
  const requested = await call(app, 'POST', '/v1/trips', { bearer: pair.passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
  const tripId = requested.body.data.tripId as string;
  await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], pair.driver.account.id, pair.vehicleId);
  return { ...pair, tripId };
}
const report = (app: App, bearer: string, tripId: string) => call(app, 'POST', `/v1/trips/${tripId}/driver-mismatch`, { bearer, idempotencyKey: randomUUID(), body: {} });

let app: App;
before(async () => {
  app = (await build()).app;
  opened.push(app);
});

describe('Foto do motorista', () => {
  test('sem foto não fica online; em análise explica; aprovada no painel, o passageiro da corrida a vê', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(app);
    await dropPhoto(driver.account.id);
    assert.equal((await goOnline(app, driver.accessToken)).body.error.code, 'photo_required');

    const photo = picture('foto');
    const documentId = await sendPhoto(app, driver, photo);
    assert.equal((await goOnline(app, driver.accessToken)).body.error.code, 'photo_under_review');

    const [file] = filesOf(driver.account.id);
    assert.ok(!readFileSync(join(dir, 'driver-docs', driver.account.id, file!)).includes(photo.subarray(4)), 'o arquivo no disco está cifrado');

    const reviewer = await adminSession('revisor_documentos');
    const url = await asAdmin(app, reviewer, 'POST', `/documents/${documentId}/view-url`, {});
    assert.deepEqual((await raw(app, 'GET', pathOf(url.body.data.url))).rawPayload, photo);
    assert.equal((await asAdmin(app, reviewer, 'POST', `/documents/${documentId}/approve`, {})).status, 200);
    assert.equal((await goOnline(app, driver.accessToken)).status, 200);

    const quoteId = await insertFareQuote(passenger.account.id);
    const requested = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    const tripId = requested.body.data.tripId;
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);
    for (const path of [`/v1/trips/${tripId}`, '/v1/trips/current']) {
      const seen = (await call(app, 'GET', path, { bearer: passenger.accessToken })).body.data.driver.photoUrl;
      const image = await raw(app, 'GET', pathOf(seen));
      assert.equal(image.statusCode, 200, path);
      assert.equal(image.headers['content-type'], 'image/jpeg');
      assert.deepEqual(image.rawPayload, photo);
    }
    // A que foi enviada com GPS chega ao passageiro sem ele, e sem nada pendurado depois do fim.
    const withGps = Buffer.concat([photo.subarray(0, 2), segment(0xe1, 'Exif GPS -5.811'), segment(0xfe, 'nota'), photo.subarray(2), Buffer.from('resto')]);
    assert.deepEqual(stripJpegMetadata(withGps), photo);
    assert.equal(stripJpegMetadata(Buffer.from('<svg onload=x>')), null);
    assert.equal(stripJpegMetadata(photo.subarray(0, -2)), null, 'arquivo cortado não passa');
    const ownPhoto = async () => (await call(app, 'GET', '/v1/driver/verification', { bearer: driver.accessToken })).body.data.photoUrl;
    assert.match(await ownPhoto(), new RegExp(`/driver-photos/${documentId}/`), 'o motorista vê a própria foto');
    // Trocar: a atual segue valendo (e a pessoa, online) até a nova ser aprovada; aí o endereço antigo deixa de servir.
    const old = driverPhotoUrl(documentId)!;
    const replacement = await sendPhoto(app, driver);
    assert.match(await ownPhoto(), new RegExp(`/driver-photos/${documentId}/`), 'em análise, continua a aprovada');
    assert.equal((await raw(app, 'GET', pathOf(old))).statusCode, 200);
    assert.equal((await goOnline(app, driver.accessToken)).status, 200);
    assert.equal((await asAdmin(app, reviewer, 'POST', `/documents/${replacement}/approve`, {})).status, 200);
    assert.equal((await raw(app, 'GET', pathOf(old))).statusCode, 404);
  });

  test('aviso do passageiro leva nome, carro, placa e a foto; sem motorista, sai o texto de sempre', async () => {
    const { driver, tripId } = await tripWithDriver(app);
    const plate = (await owner.query(`SELECT plate FROM vehicles WHERE driver_id = $1`, [driver.account.id])).rows[0].plate;
    const base: PushPayload = { channelId: 'corrida-aceita', tag: 'corrida-atual', title: 't', body: 'texto de sempre', data: {}, priority: 'high', ttlSeconds: 1 };
    const sent = await withDriver(base, tripId, (d) => `${d.name}|${d.car}|${d.plate}`);
    assert.match(sent.body, new RegExp(`^\\S+\\|Argo prata\\|${plate}$`));
    assert.ok(sent.imageUrl!.startsWith(`${PUBLIC_URL}/v1/driver-photos/`));
    assert.deepEqual(await withDriver(base, randomUUID(), () => 'x'), base);
  });

  test('endereço da foto: adulterado, vencido ou de outro documento não abre', async () => {
    const id = randomUUID();
    const now = Date.parse('2027-01-01T12:30:00Z');
    const [expires, file] = driverPhotoUrl(id, now)!.split('/').slice(-2) as [string, string];
    const signature = file.slice(0, -4);
    assert.ok(isValidDriverPhotoUrl(id, expires, signature, now));
    assert.equal(driverPhotoUrl(id, now), driverPhotoUrl(id, now + 29 * 60_000), 'o mesmo endereço dentro da hora');
    assert.ok(!isValidDriverPhotoUrl(randomUUID(), expires, signature, now));
    assert.ok(!isValidDriverPhotoUrl(id, String(Number(expires) + 3600), signature, now));
    assert.ok(!isValidDriverPhotoUrl(id, expires, signature, now + 2 * 3_600_000));
    assert.equal((await raw(app, 'GET', `/v1/driver-photos/${id}/${expires}/${'a'.repeat(43)}.jpg`)).statusCode, 404);
  });

  test('URL de arquivo: assinatura de envio não lê, outro conteúdo não entra, fora do prefixo é 404', async () => {
    const { driver } = await newPassengerAndDriver(app);
    const body = picture('foto');
    const sha256 = createHash('sha256').update(body).digest('hex');
    const asked = (await call(app, 'POST', '/v1/driver/documents/upload-url', { bearer: driver.accessToken, body: { typeCode: 'profile_photo', contentType: 'image/jpeg', sizeBytes: body.length, sha256 } })).body.data;
    const url = pathOf(asked.uploadUrl);
    const swapped = Buffer.from(body); swapped[10] = swapped[10]! ^ 1;
    assert.equal((await raw(app, 'PUT', url, asked.headers, swapped)).statusCode, 400);
    assert.equal((await raw(app, 'PUT', url, { ...asked.headers, 'Content-Length': String(body.length * 2) }, Buffer.concat([body, body]))).statusCode, 403);
    assert.equal((await raw(app, 'PUT', url.replace(/s=./, 's=!'), asked.headers, body)).statusCode, 403);
    assert.deepEqual(filesOf(driver.account.id), []);
    assert.equal((await raw(app, 'PUT', url, asked.headers, body)).statusCode, 200);
    assert.equal((await raw(app, 'GET', url)).statusCode, 403);
    assert.equal((await raw(app, 'GET', '/v1/files/driver-docs/..%2F..%2Fsegredo?e=9999999999&s=x')).statusCode, 404);
    const pdf = await call(app, 'POST', '/v1/driver/documents/upload-url', { bearer: driver.accessToken, body: { typeCode: 'profile_photo', contentType: 'application/pdf', sizeBytes: 10, sha256 } });
    assert.equal(pdf.status, 400);
  });
});

describe('Selfie de conferência', () => {
  const makeDue = (driverId: string) => owner.query(`UPDATE driver_identity_checks SET submitted_at = now() - interval '8 days' WHERE driver_id = $1 AND submitted_at IS NOT NULL`, [driverId]);
  /** A foto da semente foi "tirada" agora; envelhecer exige pular o gatilho que congela o documento. */
  async function agePhoto(driverId: string) {
    const client = await owner.connect();
    try {
      await client.query(`BEGIN; SET LOCAL session_replication_role = 'replica'`);
      await client.query(`UPDATE driver_documents SET submitted_at = now() - interval '8 days' WHERE driver_id = $1 AND type_code = 'profile_photo'`, [driverId]);
      await client.query('COMMIT');
    } finally { client.release(); }
  }

  test('de rotina: pede, aceita e libera na hora; confirmada, o arquivo é apagado; volta a pedir depois do prazo', async () => {
    const { driver } = await newPassengerAndDriver(app);
    const bearer = driver.accessToken;
    assert.equal((await goOnline(app, bearer)).status, 200, 'foto recém-tirada dispensa a selfie');
    const none = await call(app, 'POST', '/v1/driver/identity-check/upload-url', { bearer, body: { contentType: 'image/jpeg', sizeBytes: 10, sha256: 'a'.repeat(64) } });
    assert.equal(none.body.error.code, 'selfie_not_required');

    await agePhoto(driver.account.id);
    for (let i = 0; i < 2; i++) assert.equal((await goOnline(app, bearer)).body.error.code, 'selfie_required');
    assert.equal((await checksOf(driver.account.id)).length, 1, 'tocar duas vezes não abre dois pedidos');

    const first = await upload(app, bearer, '/v1/driver/identity-check/upload-url', picture('borrada'));
    const checkId = await sendSelfie(app, bearer);
    assert.equal(checkId, first.body.data.checkId);
    assert.equal(filesOf(driver.account.id).length, 1, 'a tentativa anterior foi apagada');
    assert.equal((await goOnline(app, bearer)).status, 200);

    const reviewer = await adminSession('revisor_documentos');
    const queue = await asAdmin(app, reviewer, 'GET', '/identity-checks');
    const item = queue.body.data.items.find((row: { checkId: string }) => row.checkId === checkId);
    assert.equal(item.reason, 'periodic');
    assert.equal(item.driverId, driver.account.id);
    const view = (await asAdmin(app, reviewer, 'POST', `/identity-checks/${checkId}/view`, {})).body.data;
    assert.equal((await raw(app, 'GET', pathOf(view.selfieUrl))).statusCode, 200);
    for (let i = 0; i < 2; i++) assert.equal((await asAdmin(app, reviewer, 'POST', `/identity-checks/${checkId}/decide`, { decision: 'match' })).status, 200);
    assert.equal((await asAdmin(app, reviewer, 'POST', `/identity-checks/${checkId}/decide`, { decision: 'different_person' })).status, 409);

    assert.deepEqual(filesOf(driver.account.id), []);
    assert.equal((await checksOf(driver.account.id))[0]!.storage_key, null);

    await makeDue(driver.account.id);
    assert.equal((await goOnline(app, bearer)).body.error.code, 'selfie_required');
  });

  test('aviso do passageiro: um por corrida, tira do ar, e "outra pessoa" suspende', async () => {
    const { passenger, driver, tripId } = await tripWithDriver(app);
    assert.equal((await goOnline(app, driver.accessToken)).status, 200);
    const stranger = await newPassengerAndDriver(app);
    assert.equal((await report(app, stranger.passenger.accessToken, tripId)).status, 404);
    const first = await report(app, passenger.accessToken, tripId);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal((await report(app, passenger.accessToken, tripId)).body.data.alertId, first.body.data.alertId);

    const state = await call(app, 'GET', '/v1/driver/availability', { bearer: driver.accessToken });
    assert.deepEqual(state.body.data, { phase: 'offline', reason: 'selfie_required' });
    assert.equal((await call(app, 'GET', `/v1/trips/${tripId}`, { bearer: passenger.accessToken })).body.data.status, 'driver_en_route', 'a corrida segue');
    assert.equal((await goOnline(app, driver.accessToken)).body.error.code, 'selfie_required');

    const ops = await adminSession('operacao');
    const alerts = await asAdmin(app, ops, 'GET', '/safety-alerts');
    assert.equal(alerts.body.data.items.find((row: { alertId: string }) => row.alertId === first.body.data.alertId).kind, 'driver_mismatch');
    assert.equal((await asAdmin(app, ops, 'GET', '/identity-checks')).status, 403);

    const checkId = await sendSelfie(app, driver.accessToken);
    const reviewer = await adminSession('dono');
    assert.equal((await asAdmin(app, reviewer, 'POST', `/identity-checks/${checkId}/decide`, { decision: 'different_person' }, 'errado')).status, 403, 'sem CSRF não decide');
    assert.equal((await asAdmin(app, reviewer, 'POST', `/identity-checks/${checkId}/decide`, { decision: 'different_person' })).status, 200);
    assert.equal((await goOnline(app, driver.accessToken)).body.error.code, 'driver_not_approved');
    assert.equal((await owner.query(`SELECT status FROM drivers WHERE account_id = $1`, [driver.account.id])).rows[0].status, 'suspended');
    await purgeSelfieFiles(apiPool, createVolumeDocumentStorage({ dir, publicUrl: PUBLIC_URL, masterKey: Buffer.alloc(32, 9) }), { warn: (entry) => assert.fail(JSON.stringify(entry)) });
    assert.equal(filesOf(driver.account.id).length, 1, 'a prova da suspensão fica guardada');
  });

  test('o mesmo passageiro não derruba o mesmo motorista em toda corrida: o segundo aviso só chega à equipe', async () => {
    const { passenger, driver, vehicleId, tripId } = await tripWithDriver(app);
    await report(app, passenger.accessToken, tripId);
    const checkId = await sendSelfie(app, driver.accessToken);
    const reviewer = await adminSession('dono');
    assert.equal((await asAdmin(app, reviewer, 'POST', `/identity-checks/${checkId}/decide`, { decision: 'match' })).status, 200);
    await owner.query(`UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'passenger' WHERE id = $1`, [tripId]);
    assert.equal((await goOnline(app, driver.accessToken)).status, 200);

    const quoteId = await insertFareQuote(passenger.account.id);
    const again = await call(app, 'POST', '/v1/trips', { bearer: passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    await advanceTo(again.body.data.tripId, ['driver_assigned', 'driver_en_route'], driver.account.id, vehicleId);
    const second = await report(app, passenger.accessToken, again.body.data.tripId);
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal((await owner.query(`SELECT count(*)::int AS n FROM trip_safety_alerts WHERE id = $1`, [second.body.data.alertId])).rows[0].n, 1);
    assert.equal((await call(app, 'GET', '/v1/driver/availability', { bearer: driver.accessToken })).body.data.phase, 'online');
  });

  test('"não deu para ver" pede outra; selfie de outro motorista é 404; corrida sem motorista recusa o aviso', async () => {
    const { passenger, driver, tripId } = await tripWithDriver(app);
    await report(app, passenger.accessToken, tripId);
    const checkId = await sendSelfie(app, driver.accessToken);
    const other = await newPassengerAndDriver(app);
    assert.equal((await call(app, 'POST', `/v1/driver/identity-check/${checkId}/submit`, { bearer: other.driver.accessToken })).status, 404);
    const reviewer = await adminSession('dono');
    assert.equal((await asAdmin(app, reviewer, 'POST', `/identity-checks/${checkId}/decide`, { decision: 'unclear' })).status, 200);
    assert.deepEqual((await checksOf(driver.account.id)).map((row) => [row.status, row.reason]), [['unclear', 'passenger_report'], ['requested', 'passenger_report']]);
    assert.equal((await goOnline(app, driver.accessToken)).body.error.code, 'selfie_required');

    const quoteId = await insertFareQuote(other.passenger.account.id);
    const searching = await call(app, 'POST', '/v1/trips', { bearer: other.passenger.accessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
    assert.equal((await report(app, other.passenger.accessToken, searching.body.data.tripId)).body.error.code, 'invalid_transition');
  });

  test('conta excluída: a selfie sai de uso e o arquivo é apagado', async () => {
    const { passenger, driver, tripId } = await tripWithDriver(app);
    await report(app, passenger.accessToken, tripId);
    await sendSelfie(app, driver.accessToken);
    await owner.query(`UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'passenger' WHERE id = $1`, [tripId]);
    const deleted = await call(app, 'POST', '/v1/auth/delete-account', { bearer: driver.accessToken, body: { password: PASSWORD } });
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
    assert.equal((await checksOf(driver.account.id))[0]!.status, 'withdrawn');
    await purgeSelfieFiles(apiPool, createVolumeDocumentStorage({ dir, publicUrl: PUBLIC_URL, masterKey: Buffer.alloc(32, 9) }), { warn: (entry) => assert.fail(JSON.stringify(entry)) });
    assert.deepEqual(filesOf(driver.account.id), []);
  });
});
