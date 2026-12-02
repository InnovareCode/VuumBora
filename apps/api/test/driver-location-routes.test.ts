/**
 * `POST /v1/driver/locations` (M5, fatia C5 — `docs/plano-m5.md` §5/§9 `DriverLocationPort`,
 * `src/dispatch/location-route.ts`). Faltava teste de integração próprio — a rota só aparecia como linha de
 * tabela em `consent-gate-coverage.test.ts`. Contra o Postgres REAL, com o app conectando como o papel
 * restrito `vuumbora_api` (mesmo padrão de `trip-lifecycle-routes.test.ts`/`dispatch-flow.test.ts`).
 *
 * Cobre: `accuracyM` do corpo chega em `driver_presence`/`trip_location_points` (e some pra NULL quando o
 * corpo não manda), faixa inválida é 400 ANTES de gravar, reenvio do mesmo ponto não duplica a trilha
 * (UNIQUE `driver_id, at`, 0028) e um ponto fora da janela aceita pelo gatilho (30s no futuro / 10min no
 * passado) é descartado em silêncio, sem derrubar o resto do lote.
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
import { prepararBanco } from '../src/migrate.js';
import { shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { FakeMailbox, makeClient, randomIp, uniqueEmail } from './helpers/identity-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const SIGNATURE = 'a'.repeat(64);

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const randomPlate = () => `${letters(3)}${digits(1)}${letters(1)}${digits(2)}`;

const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

let app: FastifyInstance;
const mailbox = new FakeMailbox();

/**
 * Cria a linha de `drivers` (status `pending`, sem veículo/documento) a partir de uma conta JÁ registrada
 * pelo HTTP (`driverAccountId`) — é a linha que `driver_presence`/`trip_location_points` exigem via FK
 * (`REFERENCES drivers (account_id)`, 0028); `accounts.account_type = 'driver'` sozinho não basta.
 */
async function makeDriverRow(driverAccountId: string): Promise<void> {
  const email = (await owner.query<{ email: string }>(`SELECT email FROM accounts WHERE id = $1`, [driverAccountId])).rows[0]!.email;
  await owner.query(`INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`, [email]);
  await owner.query(`SELECT * FROM link_driver_application($1, $2)`, [driverAccountId, 'natal']);
}

/** Motorista com sessão de verdade (HTTP) + linha de `drivers` pronta para receber posição. */
async function newDriver(label: string): Promise<{ driverId: string; accessToken: string }> {
  const client = makeClient({ t: { app, logs: () => '' }, mailbox });
  const driver = await client.registerAndLogin(uniqueEmail(label), 'driver');
  await makeDriverRow(driver.account.id);
  return { driverId: driver.account.id, accessToken: driver.accessToken };
}

/** Veículo ATIVO para o motorista (só o necessário para `trips.vehicle_id`, sem documentos/aprovação). */
async function makeVehicle(driverId: string): Promise<string> {
  const vehicle = await owner.query<{ id: string }>(
    `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`,
    [driverId, randomPlate()],
  );
  return vehicle.rows[0]!.id;
}

const currentFareVersion = async (): Promise<string> => (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;

async function insertFareQuote(passengerId: string): Promise<string> {
  const versionId = await currentFareVersion();
  const res = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, 'vuumbora', $3, $4, 'Midway Mall', $5, $6, 'Natal Shopping', 4200, 600, 1500, $7, clock_timestamp() + interval '300 seconds')
     RETURNING id`,
    [passengerId, versionId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, SIGNATURE],
  );
  return res.rows[0]!.id;
}

/**
 * Corrida já ATRIBUÍDA a este motorista (`driver_assigned`, não terminal) — o estado que
 * `findActiveTripIdForDriver` precisa para `/v1/driver/locations` também gravar `trip_location_points`.
 * Direto por SQL (mesma técnica de `advanceTo`/`tripSearching` nos outros arquivos desta fatia): o que está
 * sob teste aqui é a rota de posição, não o despacho.
 */
async function tripAssignedTo(driverId: string, vehicleId: string): Promise<string> {
  const passengerId = await insertAccount(owner, 'passenger', 'loc-passageiro');
  const fareQuoteId = await insertFareQuote(passengerId);
  const trip = await owner.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, 'vuumbora', $2, 'Midway Mall', 'Av. Bernardo Vieira, 3775', $3, $4, 'Natal Shopping', 'Av. Sen. Salgado Filho, 2234', $5, $6)
     RETURNING id`,
    [passengerId, fareQuoteId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
  const tripId = trip.rows[0]!.id;
  // `trips_guard` (0027) só aceita a transição a partir de 'searching_driver' — mesma sequência mínima de
  // `advanceTo`/`tripSearching` nos outros arquivos desta fatia, não o caminho completo do despacho (C5).
  await owner.query(`UPDATE trips SET status = 'searching_driver', search_started_at = now() WHERE id = $1`, [tripId]);
  await owner.query(
    `UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3, matched_at = now(), matched_via = 'dispatch' WHERE id = $1`,
    [tripId, driverId, vehicleId],
  );
  return tripId;
}

interface Fix {
  readonly lat: number;
  readonly lng: number;
  readonly at: string;
  readonly accuracyM?: number;
  readonly mocked?: boolean;
}

function body(fixes: readonly Fix[]) {
  return { fixes: fixes.map((f) => ({ point: { latitude: f.lat, longitude: f.lng }, at: f.at, mocked: f.mocked ?? false, ...(f.accuracyM !== undefined ? { accuracyM: f.accuracyM } : {}) })) };
}

async function postLocations(bearer: string, fixes: readonly Fix[]) {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/driver/locations',
    headers: { authorization: `Bearer ${bearer}`, 'x-forwarded-for': randomIp() },
    payload: body(fixes),
  });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : null };
}

async function presenceOf(driverId: string) {
  return (await owner.query(`SELECT lat, lng, accuracy_m, mocked FROM driver_presence WHERE driver_id = $1`, [driverId])).rows[0] ?? null;
}

async function trackPointsOf(tripId: string) {
  return (await owner.query(`SELECT lat, lng, accuracy_m, at FROM trip_location_points WHERE trip_id = $1 ORDER BY at`, [tripId])).rows;
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  const logStream = new Writable({ write(_chunk, _enc, cb) { cb(); } });
  app = await buildApp({ logStream, mail: mailbox });
  await app.ready();
});

after(async () => {
  await app.close();
  await shutdown();
  await owner.end();
});

describe('POST /v1/driver/locations', () => {
  test('ponto chega em driver_presence com o accuracy_m que veio no corpo', async () => {
    const driver = await newDriver('loc-accuracy');
    const res = await postLocations(driver.accessToken, [{ lat: ORIGIN.lat, lng: ORIGIN.lng, at: new Date().toISOString(), accuracyM: 18.5 }]);
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const row = await presenceOf(driver.driverId);
    assert.ok(row, 'driver_presence deveria ter uma linha para este motorista');
    assert.equal(row.accuracy_m, 18.5, 'o accuracy_m gravado tem de ser o que o corpo mandou — não NULL fixo');
    assert.equal(row.lat, ORIGIN.lat);
    assert.equal(row.lng, ORIGIN.lng);
  });

  test('corpo SEM accuracyM grava NULL (não zero, não o valor de outro lote)', async () => {
    const driver = await newDriver('loc-sem-accuracy');
    const res = await postLocations(driver.accessToken, [{ lat: ORIGIN.lat, lng: ORIGIN.lng, at: new Date().toISOString() }]);
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const row = await presenceOf(driver.driverId);
    assert.ok(row);
    assert.equal(row.accuracy_m, null);
  });

  test('accuracyM fora da faixa (0..100000, CHECK da 0028) é 400 invalid_body — nada é gravado', async () => {
    const driver = await newDriver('loc-faixa');

    const negative = await postLocations(driver.accessToken, [{ lat: ORIGIN.lat, lng: ORIGIN.lng, at: new Date().toISOString(), accuracyM: -1 }]);
    assert.equal(negative.status, 400);
    assert.equal(negative.body.error.code, 'invalid_body');

    const tooHigh = await postLocations(driver.accessToken, [{ lat: ORIGIN.lat, lng: ORIGIN.lng, at: new Date().toISOString(), accuracyM: 100_001 }]);
    assert.equal(tooHigh.status, 400);
    assert.equal(tooHigh.body.error.code, 'invalid_body');

    assert.equal(await presenceOf(driver.driverId), null, 'o lote inválido não pode ter gravado nada');
  });

  test('reenvio do mesmo ponto (mesmo "at") não duplica a trilha — UNIQUE (driver_id, at) da 0028', async () => {
    const driver = await newDriver('loc-reenvio');
    const vehicleId = await makeVehicle(driver.driverId);
    const tripId = await tripAssignedTo(driver.driverId, vehicleId);
    const at = new Date().toISOString();

    const first = await postLocations(driver.accessToken, [{ lat: ORIGIN.lat, lng: ORIGIN.lng, at, accuracyM: 12 }]);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    // Reenvio depois de uma queda de rede: MESMO "at", mesmo app mandando de novo o que não teve confirmação.
    const retry = await postLocations(driver.accessToken, [{ lat: ORIGIN.lat, lng: ORIGIN.lng, at, accuracyM: 12 }]);
    assert.equal(retry.status, 200, JSON.stringify(retry.body));

    const points = await trackPointsOf(tripId);
    assert.equal(points.length, 1, 'o reenvio não pode ter criado uma segunda linha para o mesmo (driver_id, at)');
  });

  test('ponto fora da janela aceita (gatilho 0028: até 30s no futuro, até 10min no passado) é descartado em silêncio — o resto do lote entra, resposta OK', async () => {
    const driver = await newDriver('loc-janela');
    const vehicleId = await makeVehicle(driver.driverId);
    const tripId = await tripAssignedTo(driver.driverId, vehicleId);

    const tooOld = new Date(Date.now() - 60 * 60_000).toISOString(); // 1h no passado: fora da janela de 10min.
    const good = new Date().toISOString();
    const res = await postLocations(driver.accessToken, [
      { lat: ORIGIN.lat, lng: ORIGIN.lng, at: tooOld, accuracyM: 10 },
      { lat: DESTINATION.lat, lng: DESTINATION.lng, at: good, accuracyM: 10 },
    ]);
    // O ponto ruim não pode derrubar o lote inteiro (22007 é engolido por insertTripLocationPoints) nem
    // virar erro do app — a resposta é 200 ok, igual a um lote todo bom.
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const points = await trackPointsOf(tripId);
    assert.equal(points.length, 1, 'só o ponto DENTRO da janela aceita pode ter entrado na trilha durável');
    assert.equal(points[0].lat, DESTINATION.lat);
    assert.equal(points[0].lng, DESTINATION.lng);
  });
});
