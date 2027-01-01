/**
 * `GET /v1/realtime` (M5, fatia C6 — `docs/plano-m5.md` §4.2) contra Postgres REAL, com o papel
 * restrito `vuumbora_api` (mesma receita de `trip-lifecycle-routes.test.ts`) e os gatilhos de `NOTIFY`
 * da migração 0032 disparando de verdade (nunca um `publishEvent` chamado à mão pelo teste).
 *
 * `app.ts` AINDA não registra esta rota (zona da C5 nesta rodada) — o app de identidade real
 * (`buildApp`) mint tokens e cria a corrida pelo HTTP de verdade; um Fastify PRÓPRIO, minúsculo, só com
 * `@fastify/websocket` + `registerRealtimeRoute`, é o servidor sob teste. Os dois falam com o MESMO
 * banco — é só o roteamento HTTP que está separado, não o estado.
 *
 * O critério que mais importa (texto da missão): o motorista que DEVOLVE a corrida para de receber
 * `trip.status` dali em diante — ver "C6: motorista que devolveu a corrida para de receber" abaixo.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import { buildApp } from '../src/app.js';
import { prepararBanco } from '../src/migrate.js';
import { acceptOffer } from '../src/dispatch/offer-service.js';
import { insertOffer } from '../src/dispatch/repository.js';
import { registerRealtimeRoute } from '../src/realtime/index.js';
import type { EventBus, EventListener } from '../src/jobs/event-bus.js';
import { signAccessToken } from '../src/lib/token-crypto.js';
import { pool as apiPool, shutdown } from './helpers/harness.js';
import { FakeMailbox, JWT_SECRET, makeClient, randomIp, uniqueEmail } from './helpers/identity-kit.js';
import { ensureBaseline } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const SIGNATURE = 'a'.repeat(64);
const mailbox = new FakeMailbox();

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
async function ensureReviewer(): Promise<string> {
  if (reviewerId) return reviewerId;
  const res = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Revisor de Teste', $1, $2, 'revisor_documentos') RETURNING id`,
    [`revisor-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, `$2b$04$${'x'.repeat(53)}`],
  );
  reviewerId = res.rows[0]!.id;
  return reviewerId;
}

/** Motorista APROVADO com veículo ATIVO — mesma receita de `trip-lifecycle-routes.test.ts`/`trip-core-db.test.ts` (inclusive os DOIS `UPDATE` de `driver_documents`: `submitted` depois `approved` — pular reto para `approved` não é o fluxo real e `driver_approval_blockers()` cobra a data de validade nos tipos que exigem). */
async function promoteToApprovedDriver(driverAccountId: string): Promise<{ vehicleId: string }> {
  const reviewer = await ensureReviewer();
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
      doc.rows[0]!.id, reviewer, ['cnh', 'crlv', 'criminal_record'].includes(type) ? VALID_UNTIL : null,
    ]);
  }
  await owner.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [driverAccountId]);
  return { vehicleId };
}

const currentFareVersion = async (): Promise<string> => (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;
const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

async function insertFareQuote(accountId: string, ttlSeconds = 300): Promise<string> {
  const versionId = await currentFareVersion();
  const res = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, 'vuumbora', $3, $4, 'Midway Mall', $5, $6, 'Natal Shopping', 4200, 600, 1500, $7,
             clock_timestamp() + ($8 || ' seconds')::interval)
     RETURNING id`,
    [accountId, versionId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, SIGNATURE, ttlSeconds],
  );
  return res.rows[0]!.id;
}

/** Avança a corrida por SQL direto (simula o despacho/C5, que ainda não existe) — mesma técnica de `trip-lifecycle-routes.test.ts`/`trip-core-db.test.ts` (cada estado tem CHECK próprio: `cancelled`/`failed` exigem campos companheiros). */
async function advanceTo(tripId: string, status: string, driverId?: string, vehicleId?: string): Promise<void> {
  if (status === 'driver_assigned') {
    await owner.query(`UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3, matched_at = now(), matched_via = 'dispatch' WHERE id = $1`, [tripId, driverId, vehicleId]);
  } else if (status === 'searching_driver') {
    await owner.query(`UPDATE trips SET status = 'searching_driver', driver_id = NULL, vehicle_id = NULL WHERE id = $1`, [tripId]);
  } else if (status === 'cancelled') {
    await owner.query(`UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'system' WHERE id = $1`, [tripId]);
  } else if (status === 'failed') {
    await owner.query(`UPDATE trips SET status = 'failed', failure_reason = 'no_driver_found' WHERE id = $1`, [tripId]);
  } else {
    await owner.query(`UPDATE trips SET status = $2 WHERE id = $1`, [tripId, status]);
  }
}

interface BuiltApp {
  readonly app: FastifyInstance;
}

async function buildIdentityApp(): Promise<BuiltApp> {
  process.env['ALLOW_UNBILLED_TRIPS'] = 'true';
  const logStream = new Writable({ write(_chunk, _enc, cb) { cb(); } });
  const app = await buildApp({ logStream, mail: mailbox });
  await app.ready();
  return { app };
}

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

async function newPassengerAndDriver(appInstance: FastifyInstance) {
  const client = makeClient({ t: { app: appInstance, logs: () => '' }, mailbox });
  const passenger = await client.registerAndLogin(uniqueEmail('passageiro'), 'passenger');
  const driver = await client.registerAndLogin(uniqueEmail('motorista'), 'driver');
  const { vehicleId } = await promoteToApprovedDriver(driver.account.id);
  return { passenger, driver, vehicleId };
}

async function createSearchingTrip(appInstance: FastifyInstance, passengerAccessToken: string, passengerAccountId: string): Promise<string> {
  const quoteId = await insertFareQuote(passengerAccountId);
  const res = await call(appInstance, 'POST', '/v1/trips', { bearer: passengerAccessToken, idempotencyKey: randomUUID(), body: { quoteId, paymentMethodId: 'test' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.tripId as string;
}

/** Deriva um token de acesso de vida CURTA para a MESMA sessão real de `accessToken` (decodifica `sub`/`sid`, assina de novo com outro TTL) — para testar vencimento/reautenticação sem esperar os 15 minutos de verdade. */
function shortLivedTokenFrom(accessToken: string, ttlSeconds: number): string {
  const payload = JSON.parse(Buffer.from(accessToken.split('.')[1]!, 'base64url').toString('utf8')) as { sub: string; sid: string };
  return signAccessToken(JWT_SECRET, { sub: payload.sub, sid: payload.sid }, ttlSeconds).token;
}

const REALTIME_TIMINGS = { authFrameTimeoutMs: 1_500, heartbeatIntervalMs: 60_000, locationThrottleMs: 300, sessionRecheckIntervalMs: 500, maxFramesPerSecond: 5 };

async function buildRealtimeApp(): Promise<{ app: FastifyInstance; port: number }> {
  const app = Fastify({ logger: false });
  await app.register(fastifyWebsocket);
  registerRealtimeRoute(app, { pool: apiPool, log: app.log, timings: REALTIME_TIMINGS });
  await app.ready();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('endereço inesperado');
  return { app, port: addr.port };
}

// ---------- cliente WS mínimo para teste (WebSocket global do Node, como em realtime-echo-route.test.ts) ----------

interface Collected {
  readonly ws: WebSocket;
  readonly frames: unknown[];
  next(predicate?: (frame: any) => boolean, timeoutMs?: number): Promise<any>;
  waitClosed(timeoutMs?: number): Promise<{ code: number; reason: string }>;
}

function connectCollecting(port: number): Collected {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/realtime`);
  const frames: unknown[] = [];
  const waiters: Array<{ predicate: (frame: any) => boolean; resolve: (frame: any) => void }> = [];
  let closeInfo: { code: number; reason: string } | null = null;
  const closeWaiters: Array<(info: { code: number; reason: string }) => void> = [];

  ws.addEventListener('message', (ev) => {
    const frame = JSON.parse(String((ev as MessageEvent).data));
    const idx = waiters.findIndex((w) => w.predicate(frame));
    if (idx !== -1) {
      const [w] = waiters.splice(idx, 1);
      w!.resolve(frame);
    } else {
      frames.push(frame);
    }
  });
  ws.addEventListener('close', (ev) => {
    // `CloseEvent` e tipo de DOM: NAO existe no lib do Node, e o tsconfig de teste do
    // apps/api nao carrega "dom". Por isso o tipo vai estrutural — e so o que lemos aqui.
    const closed = ev as unknown as { readonly code: number; readonly reason: string };
    closeInfo = { code: closed.code, reason: closed.reason };
    for (const resolve of closeWaiters.splice(0)) resolve(closeInfo);
  });

  function next(predicate: (frame: any) => boolean = () => true, timeoutMs = 3_000): Promise<any> {
    const idx = frames.findIndex(predicate);
    if (idx !== -1) {
      const [f] = frames.splice(idx, 1);
      return Promise.resolve(f);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = waiters.findIndex((w) => w.resolve === onResolve);
        if (i !== -1) waiters.splice(i, 1);
        reject(new Error(`sem quadro esperado em ${timeoutMs}ms (recebidos: ${JSON.stringify(frames)})`));
      }, timeoutMs);
      function onResolve(frame: any): void {
        clearTimeout(timer);
        resolve(frame);
      }
      waiters.push({ predicate, resolve: onResolve });
    });
  }

  function waitClosed(timeoutMs = 3_000): Promise<{ code: number; reason: string }> {
    if (closeInfo) return Promise.resolve(closeInfo);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('conexão não fechou a tempo')), timeoutMs);
      closeWaiters.push((info) => {
        clearTimeout(timer);
        resolve(info);
      });
    });
  }

  return { ws, frames, next, waitClosed };
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `subscribe` não tem confirmação por desenho (§4.2: "corrida não visível: não entrega nada e não diz
 * por quê" — e corrida visível também não confirma, para não existir uma diferença observável entre os
 * dois casos). Em produção isso não importa (o `NOTIFY` da transição seguinte sempre chega depois,
 * numa corrida de minutos). No TESTE, onde a próxima mudança de estado é a linha seguinte do código, a
 * janela entre "mandei `subscribe`" e "o handler assíncrono terminou de registrar" é real — este atraso
 * fecha essa janela sem inventar um quadro de confirmação que o protocolo não tem.
 */
async function subscribeAndSettle(c: Collected, tripId: string): Promise<void> {
  c.ws.send(JSON.stringify({ type: 'subscribe', tripId }));
  await delay(150);
}

function waitOpen(ws: WebSocket, timeoutMs = 3_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('não abriu a tempo')), timeoutMs);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve();
    });
    ws.addEventListener('error', (ev) => {
      clearTimeout(timer);
      reject(ev);
    });
  });
}

async function connectAndAuth(port: number, accessToken: string): Promise<Collected & { authOk: any }> {
  const c = connectCollecting(port);
  await waitOpen(c.ws);
  c.ws.send(JSON.stringify({ type: 'auth', token: accessToken }));
  const authOk = await c.next((f) => f.type === 'auth.ok');
  return { ...c, authOk };
}

async function assertNoMoreFrames(c: Collected, timeoutMs = 600): Promise<void> {
  await assert.rejects(c.next(() => true, timeoutMs), /sem quadro esperado/);
}

// ---------- suíte ----------

let identityApp: FastifyInstance;
let realtimeApp: FastifyInstance;
let realtimePort: number;

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  await ensureBaseline(owner);
  identityApp = (await buildIdentityApp()).app;
  const built = await buildRealtimeApp();
  realtimeApp = built.app;
  realtimePort = built.port;
});

after(async () => {
  await identityApp.close();
  await realtimeApp.close();
  await shutdown();
  await owner.end();
});

describe('§4.2: auth por quadro', () => {
  test('token válido: auth.ok com accountType e serverTime; o 1º quadro liga o batimento e a reconferência', async () => {
    const passenger = await makeClient({ t: { app: identityApp, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('auth-ok'), 'passenger');
    const c = await connectAndAuth(realtimePort, passenger.accessToken);
    assert.equal(c.authOk.accountType, 'passenger');
    assert.ok(typeof c.authOk.serverTime === 'number' && c.authOk.serverTime > 0);
    assert.ok(typeof c.authOk.tokenExpiresAt === 'string');
    c.ws.close();
  });

  test('reautenticação (mesma conta, antes de vencer) NÃO reconecta: a mesma conexão continua autenticada', async () => {
    const passenger = await makeClient({ t: { app: identityApp, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('reauth'), 'passenger');
    const c = await connectAndAuth(realtimePort, passenger.accessToken);
    c.ws.send(JSON.stringify({ type: 'auth', token: shortLivedTokenFrom(passenger.accessToken, 120) }));
    const second = await c.next((f) => f.type === 'auth.ok');
    assert.equal(second.accountType, 'passenger');
    c.ws.close();
  });

  test('sem quadro `auth` dentro do prazo: fecha 4408', async () => {
    const c = connectCollecting(realtimePort);
    await waitOpen(c.ws);
    const close = await c.waitClosed(3_000);
    assert.equal(close.code, 4408);
  });

  test('token inválido: fecha 4401', async () => {
    const c = connectCollecting(realtimePort);
    await waitOpen(c.ws);
    c.ws.send(JSON.stringify({ type: 'auth', token: 'lixo.sem.sentido' }));
    const close = await c.waitClosed();
    assert.equal(close.code, 4401);
  });

  test('token vencido sem reautenticar: o SERVIDOR fecha com 4401 sozinho', async () => {
    const passenger = await makeClient({ t: { app: identityApp, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('expira'), 'passenger');
    const c = connectCollecting(realtimePort);
    await waitOpen(c.ws);
    c.ws.send(JSON.stringify({ type: 'auth', token: shortLivedTokenFrom(passenger.accessToken, 1) }));
    await c.next((f) => f.type === 'auth.ok');
    const close = await c.waitClosed(3_000);
    assert.equal(close.code, 4401);
  });

  test('conexão nova da MESMA conta substitui a antiga: a antiga fecha com 4409', async () => {
    const passenger = await makeClient({ t: { app: identityApp, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('replace'), 'passenger');
    const first = await connectAndAuth(realtimePort, passenger.accessToken);
    const second = await connectAndAuth(realtimePort, passenger.accessToken);
    const close = await first.waitClosed();
    assert.equal(close.code, 4409);
    second.ws.close();
  });

  test('revogação da sessão (logout-all) fecha o socket na hora, por NOTIFY da migração 0032', async () => {
    const passenger = await makeClient({ t: { app: identityApp, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('revoke'), 'passenger');
    const c = await connectAndAuth(realtimePort, passenger.accessToken);
    const res = await call(identityApp, 'POST', '/v1/auth/logout-all', { bearer: passenger.accessToken });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const close = await c.waitClosed(3_000);
    assert.equal(close.code, 4401);
  });

  test('mais quadros que o teto por segundo: fecha 4429', async () => {
    const passenger = await makeClient({ t: { app: identityApp, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('flood'), 'passenger');
    const c = await connectAndAuth(realtimePort, passenger.accessToken);
    for (let i = 0; i < REALTIME_TIMINGS.maxFramesPerSecond + 5; i += 1) {
      c.ws.send(JSON.stringify({ type: 'subscribe', tripId: randomUUID() }));
    }
    const close = await c.waitClosed(3_000);
    assert.equal(close.code, 4429);
  });
});

describe('§2.1/§4.2: assinatura com visibilidade e o NOTIFY da 0032 chegando como quadro', () => {
  test('corrida não visível (de outra conta): assinar não entrega nada, nem confirma nem nega', async () => {
    const { passenger: owner1 } = await newPassengerAndDriver(identityApp);
    const tripId = await createSearchingTrip(identityApp, owner1.accessToken, owner1.account.id);

    const stranger = await makeClient({ t: { app: identityApp, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('estranho'), 'passenger');
    const c = await connectAndAuth(realtimePort, stranger.accessToken);
    c.ws.send(JSON.stringify({ type: 'subscribe', tripId }));
    await assertNoMoreFrames(c); // nenhuma confirmação

    await advanceTo(tripId, 'cancelled');
    await assertNoMoreFrames(c); // e nenhum NOTIFY chega para quem nunca foi aceito na assinatura
    c.ws.close();
  });

  test('corrida visível: NOTIFY (gatilho 0032) chega como `trip.status` com o `seq` do banco', async () => {
    const { passenger } = await newPassengerAndDriver(identityApp);
    const tripId = await createSearchingTrip(identityApp, passenger.accessToken, passenger.account.id);
    const c = await connectAndAuth(realtimePort, passenger.accessToken);
    await subscribeAndSettle(c, tripId);

    await advanceTo(tripId, 'failed');
    const frame = await c.next((f) => f.type === 'trip.status');
    assert.equal(frame.tripId, tripId);
    assert.equal(frame.status, 'failed');
    const row = (await owner.query<{ state_seq: number }>('SELECT state_seq FROM trips WHERE id = $1', [tripId])).rows[0]!;
    assert.equal(frame.seq, row.state_seq);
    c.ws.close();
  });

  test('0066: a oferta chega na hora ao motorista dela, e quando um aceita o outro sabe que foi levada', async () => {
    const { passenger, driver: winner } = await newPassengerAndDriver(identityApp);
    const { driver: loser } = await newPassengerAndDriver(identityApp);
    const tripId = await createSearchingTrip(identityApp, passenger.accessToken, passenger.account.id);
    const sockets = { winner: await connectAndAuth(realtimePort, winner.accessToken), loser: await connectAndAuth(realtimePort, loser.accessToken), passenger: await connectAndAuth(realtimePort, passenger.accessToken) };
    await subscribeAndSettle(sockets.passenger, tripId);

    const client = await apiPool.connect();
    await client.query('BEGIN');
    for (const driver of [winner, loser]) await insertOffer(client, { tripId, driverId: driver.account.id, isFavorite: false, ttlSeconds: 15 });
    await client.query('COMMIT');
    client.release();
    const offers = (await owner.query<{ id: string; driver_id: string }>('SELECT id, driver_id FROM trip_offers WHERE trip_id = $1', [tripId])).rows;
    const offerOf = (id: string) => offers.find((offer) => offer.driver_id === id)!.id;
    assert.deepEqual(await sockets.loser.next(), { type: 'offer.changed', offerId: offerOf(loser.account.id), result: 'pending' });
    assert.deepEqual(await sockets.winner.next(), { type: 'offer.changed', offerId: offerOf(winner.account.id), result: 'pending' });

    const accepted = await acceptOffer({ pool: apiPool, log: realtimeApp.log }, winner.account.id, offerOf(winner.account.id), randomUUID());
    assert.equal(accepted.kind, 'ok');
    assert.deepEqual(await sockets.loser.next(), { type: 'offer.changed', offerId: offerOf(loser.account.id), result: 'taken' });
    assert.deepEqual(await sockets.winner.next(), { type: 'offer.changed', offerId: offerOf(winner.account.id), result: 'accepted' });
    await sockets.passenger.next((f) => f.type === 'trip.status');
    assert.ok(!sockets.passenger.frames.some((f) => (f as { type: string }).type === 'offer.changed'), 'o passageiro não vê as ofertas');
    for (const c of Object.values(sockets)) c.ws.close();
  });

  test('0067: mensagem avisa os dois lados sem levar o texto, mesmo sem assinar a corrida; estranho não recebe', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(identityApp);
    const { passenger: stranger } = await newPassengerAndDriver(identityApp);
    const tripId = await createSearchingTrip(identityApp, passenger.accessToken, passenger.account.id);
    await advanceTo(tripId, 'driver_assigned', driver.account.id, vehicleId);
    const [p, d, other] = [await connectAndAuth(realtimePort, passenger.accessToken), await connectAndAuth(realtimePort, driver.accessToken), await connectAndAuth(realtimePort, stranger.accessToken)];

    const sent = await call(identityApp, 'POST', `/v1/trips/${tripId}/messages`, { bearer: passenger.accessToken, body: { clientId: randomUUID(), text: 'portão azul' } });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    for (const conn of [p, d]) assert.deepEqual(await conn.next(), { type: 'chat.changed', tripId });
    const read = await call(identityApp, 'POST', `/v1/driver/trips/${tripId}/messages/read`, { bearer: driver.accessToken, body: { lastId: sent.body.data.id } });
    assert.equal(read.status, 200);
    for (const conn of [p, d]) assert.deepEqual(await conn.next(), { type: 'chat.changed', tripId });
    await assertNoMoreFrames(other);
    for (const conn of [p, d, other]) conn.ws.close();
  });

  test('C6: motorista que devolveu a corrida PARA de receber — passageiro continua recebendo', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(identityApp);
    const tripId = await createSearchingTrip(identityApp, passenger.accessToken, passenger.account.id);
    await advanceTo(tripId, 'driver_assigned', driver.account.id, vehicleId);

    const passengerConn = await connectAndAuth(realtimePort, passenger.accessToken);
    const driverConn = await connectAndAuth(realtimePort, driver.accessToken);
    passengerConn.ws.send(JSON.stringify({ type: 'subscribe', tripId }));
    driverConn.ws.send(JSON.stringify({ type: 'subscribe', tripId }));
    await delay(150); // mesma janela de `subscribeAndSettle` — aqui são duas conexões no mesmo instante

    // Os dois recebem enquanto o motorista está atribuído.
    await advanceTo(tripId, 'driver_en_route');
    const passengerSawEnRoute = await passengerConn.next((f) => f.type === 'trip.status' && f.status === 'driver_en_route');
    const driverSawEnRoute = await driverConn.next((f) => f.type === 'trip.status' && f.status === 'driver_en_route');
    assert.equal(passengerSawEnRoute.status, 'driver_en_route');
    assert.equal(driverSawEnRoute.status, 'driver_en_route');

    // O motorista DEVOLVE a corrida (volta para a busca, driver_id limpo pela própria transição — §2.1).
    await advanceTo(tripId, 'searching_driver');
    const passengerSawReturn = await passengerConn.next((f) => f.type === 'trip.status');
    assert.equal(passengerSawReturn.status, 'searching_driver');
    await assertNoMoreFrames(driverConn); // o motorista NÃO viu a devolução dele mesmo

    // E continua sem ver nada do que acontece depois — mesmo quando o passageiro é avisado de novo.
    await advanceTo(tripId, 'cancelled');
    const passengerSawCancel = await passengerConn.next((f) => f.type === 'trip.status');
    assert.equal(passengerSawCancel.status, 'cancelled');
    await assertNoMoreFrames(driverConn);

    passengerConn.ws.close();
    driverConn.ws.close();
  });

  test('§5: `trip.location` chega ao PASSAGEIRO, coalescido no teto (no máximo 1 por janela), com o ponto mais fresco', async () => {
    const { passenger, driver, vehicleId } = await newPassengerAndDriver(identityApp);
    const tripId = await createSearchingTrip(identityApp, passenger.accessToken, passenger.account.id);
    await advanceTo(tripId, 'driver_assigned', driver.account.id, vehicleId);
    await advanceTo(tripId, 'driver_en_route'); // §5: janela visível começa em driver_assigned, mas já estamos aqui de qualquer forma

    const c = await connectAndAuth(realtimePort, passenger.accessToken);
    await subscribeAndSettle(c, tripId);

    const insertPoint = (lat: number, at: Date) =>
      owner.query(
        `INSERT INTO trip_location_points (trip_id, driver_id, lat, lng, at) VALUES ($1, $2, $3, $4, $5)`,
        [tripId, driver.account.id, lat, DESTINATION.lng, at],
      );

    const t0 = new Date();
    // O PRIMEIRO ponto nunca tem janela anterior para respeitar — sai na hora (não é throttle, é o caso base).
    await insertPoint(-5.81, t0);
    const first = await c.next((f) => f.type === 'trip.location', 2_000);
    assert.equal(first.point.latitude, -5.81);

    // Dois pontos NOVOS, os dois dentro da MESMA janela de 300 ms que o primeiro envio abriu — aqui sim o
    // teto entra: os dois têm de coalescer num envio só, com o ponto MAIS FRESCO (o terceiro), nunca o segundo.
    await insertPoint(-5.82, new Date(t0.getTime() + 50));
    await insertPoint(-5.83, new Date(t0.getTime() + 100));

    const coalesced = await c.next((f) => f.type === 'trip.location', 2_000);
    assert.equal(coalesced.tripId, tripId);
    assert.equal(coalesced.point.latitude, -5.83, 'tem que ser o ponto MAIS FRESCO na hora do envio coalescido, não o que abriu a janela');
    await assertNoMoreFrames(c, 400); // só UM envio para os dois pontos da mesma janela
    c.ws.close();
  });
});

describe('`resync` quando a escuta de NOTIFY reconecta (§4.2)', () => {
  test('reconexão da escuta manda `resync` para toda conexão viva, inscrita ou não', async () => {
    let reconnectListener: (() => void) | undefined;
    const fakeBus: EventBus = {
      ready: Promise.resolve(),
      subscribe: (_channel: string, _listener: EventListener) => () => undefined,
      onReconnect: (listener: () => void) => {
        reconnectListener = listener;
        return () => {
          reconnectListener = undefined;
        };
      },
      close: async () => undefined,
    };

    const app = Fastify({ logger: false });
    await app.register(fastifyWebsocket);
    registerRealtimeRoute(app, { pool: apiPool, log: app.log, eventBus: fakeBus, timings: REALTIME_TIMINGS });
    await app.ready();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('endereço inesperado');

    try {
      const passenger = await makeClient({ t: { app: identityApp, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('resync'), 'passenger');
      const c = await connectAndAuth(addr.port, passenger.accessToken);
      assert.ok(reconnectListener, 'registerRealtimeRoute tem que assinar onReconnect no boot');
      reconnectListener!();
      const frame = await c.next((f) => f.type === 'resync');
      assert.equal(frame.type, 'resync');
      c.ws.close();
    } finally {
      await app.close();
    }
  });
});
