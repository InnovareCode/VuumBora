/**
 * O bairro atravessa o caminho INTEIRO: cotação (`POST /v1/quotes`) → pedido (`POST /v1/trips`) → despacho → oferta do
 * motorista. A oferta mostra só o bairro (decisão do dono, 22/11/2026) e, até a 0058, dizia sempre "Bairro não informado":
 * cada camada passava no próprio teste e ninguém fazia o percurso. Banco REAL, com o papel restrito `vuumbora_api`.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { buildApp } from '../src/app.js';
import { setAvailabilityPersisted } from '../src/dispatch/availability-service.js';
import { createDispatchJobHandler } from '../src/dispatch/dispatch-job.js';
import { getCurrentOffer } from '../src/dispatch/offer-service.js';
import type { GeoProvider } from '../src/lib/mapbox.js';
import { prepararBanco } from '../src/migrate.js';
import { pool as apiPool, shutdown } from './helpers/harness.js';
import { FakeMailbox, makeClient, randomIp, uniqueEmail } from './helpers/identity-kit.js';
import { ensureBaseline, insertAccount } from './helpers/legal-kit.js';
import { testGeoConfig } from './helpers/mapbox-replay.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
const mailbox = new FakeMailbox();
const ORIGIN = { lat: -5.811, lng: -35.2065, label: 'Av. Bernardo Vieira, 3775, Tirol, Natal - RN' };
const DESTINATION = { lat: -5.871, lng: -35.1825, label: 'Av. Eng. Roberto Freire, 100, Ponta Negra, Natal - RN' };

const provider: GeoProvider = {
  forward: async () => [],
  reverse: async () => ({ label: null }),
  directions: async () => ({ distanceM: 9000, durationS: 1200, polyline: 'abc' }),
};

let app: FastifyInstance;
let driverId = '';

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
function randomCpf(): string {
  const d = [1, ...Array.from({ length: 8 }, () => Math.floor(Math.random() * 10))];
  for (const len of [9, 10]) d.push(((d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0) * 10) % 11) % 10);
  return d.join('');
}

/** Motorista APROVADO com veículo e documentos (mesma receita de `dispatch-flow.test.ts`). */
async function approvedDriver(): Promise<string> {
  const reviewer = (await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Revisor', $1, $2, 'revisor_documentos') RETURNING id`,
    [`revisor-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, `$2b$04$${'x'.repeat(53)}`],
  )).rows[0]!.id;
  const id = await insertAccount(owner, 'driver', 'bairro-oferta');
  const email = (await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [id])).rows[0]!.email;
  await owner.query(`INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`, [email]);
  await owner.query(`SELECT * FROM link_driver_application($1, $2)`, [id, 'natal']);
  await owner.query(
    `UPDATE drivers SET cpf = $2, cnh_number = $3, cnh_category = 'B', cnh_expires_on = current_date + 365,
            address_postal_code = '59020000', address_street = 'Rua de Teste', address_number = '10',
            address_neighborhood = 'Alecrim', address_city = 'Natal', address_state = 'RN'
      WHERE account_id = $1`,
    [id, randomCpf(), digits(11)],
  );
  const vehicleId = (await owner.query<{ id: string }>(
    `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`,
    [id, `QGZ${digits(1)}A${digits(2)}`],
  )).rows[0]!.id;
  for (const type of ['cnh', 'crlv', 'criminal_record', 'inss', 'profile_photo']) {
    const doc = (await owner.query<{ id: string }>(
      `INSERT INTO driver_documents (driver_id, type_code, vehicle_id, storage_key, content_type, size_bytes, sha256)
       VALUES ($1, $2, $3, $4, 'image/jpeg', 204800, $5) RETURNING id`,
      [id, type, type === 'crlv' ? vehicleId : null, `driver-docs/${id}/${randomUUID()}.jpg`, 'a'.repeat(64)],
    )).rows[0]!.id;
    await owner.query(`UPDATE driver_documents SET status = 'submitted' WHERE id = $1`, [doc]);
    await owner.query(`UPDATE driver_documents SET status = 'approved', reviewed_by = $2, expires_on = CASE WHEN $3 THEN current_date + 300 END WHERE id = $1`, [
      doc, reviewer, ['cnh', 'crlv', 'criminal_record'].includes(type),
    ]);
  }
  await owner.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [id]);
  return id;
}

async function post(url: string, token: string, body: object, headers: Record<string, string> = {}) {
  const response = await app.inject({ method: 'POST', url, headers: { 'x-forwarded-for': randomIp(), authorization: `Bearer ${token}`, ...headers }, payload: body });
  return { status: response.statusCode, body: JSON.parse(response.body), raw: response.body };
}

/** Cota e pede pelo HTTP, despacha de verdade, e devolve a oferta que o motorista leria. */
async function offerFor(origin: object, destination: object) {
  const passenger = await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail('bairro'), 'passenger');
  const token = passenger.accessToken as string;
  const quoted = await post('/v1/quotes', token, { origin, destination, categorySlugs: ['vuumbora'] });
  assert.equal(quoted.status, 200, quoted.raw);
  const requested = await post('/v1/trips', token, { quoteId: quoted.body.data.quotes[0].quoteId, paymentMethodId: 'test' }, { 'idempotency-key': randomUUID() });
  assert.equal(requested.status, 200, requested.raw);
  const tripId = (await owner.query<{ id: string }>(`SELECT id FROM trips WHERE passenger_id = $1`, [passenger.account.id])).rows[0]!.id;

  const online = await setAvailabilityPersisted(apiPool, driverId, true, { latitude: ORIGIN.lat, longitude: ORIGIN.lng });
  assert.equal(online.kind, 'ok', JSON.stringify(online));
  const client = await apiPool.connect();
  try {
    await client.query('BEGIN');
    await createDispatchJobHandler({ cityCode: 'natal', matrix: null })({ id: randomUUID(), kind: 'dispatch', tripId, payload: {}, attempts: 0 }, client);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
  const offer = await getCurrentOffer(apiPool, driverId);
  assert.ok(offer, 'o motorista deveria ter recebido a oferta');
  assert.equal(offer.tripId, tripId);
  return offer;
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  await ensureBaseline(owner);
  process.env['ALLOW_UNBILLED_TRIPS'] = 'true';
  app = await buildApp({ mail: mailbox, geo: { config: testGeoConfig(), provider } });
  await app.ready();
});
after(async () => {
  await app?.close();
  await shutdown();
  await owner.end();
});
afterEach(async () => {
  // Fila e presença vazias para o próximo teste (o banco persiste entre execuções).
  await owner.query(`DELETE FROM jobs`);
  await owner.query(`UPDATE driver_online_state SET online = false WHERE driver_id = $1`, [driverId]);
});

describe('bairro na oferta, da cotação ao motorista', () => {
  test('cotação com bairro: a oferta mostra os dois bairros e nenhum endereço', async () => {
    driverId = await approvedDriver();
    const offer = await offerFor({ ...ORIGIN, neighborhood: 'Tirol' }, { ...DESTINATION, neighborhood: '  Ponta Negra  ' });
    assert.equal(offer.pickup.neighborhood, 'Tirol');
    assert.equal(offer.destination.neighborhood, 'Ponta Negra');
    const raw = JSON.stringify(offer);
    for (const secret of ['Bernardo Vieira', '3775', 'Roberto Freire']) assert.ok(!raw.includes(secret), `a oferta vazou "${secret}"`);
  });

  test('app antigo (sem bairro): o pedido segue funcionando e a oferta usa o texto neutro, nunca o endereço', async () => {
    driverId = await approvedDriver();
    const offer = await offerFor(ORIGIN, DESTINATION);
    assert.equal(offer.pickup.neighborhood, 'Bairro não informado');
    assert.equal(offer.destination.neighborhood, 'Bairro não informado');
    assert.ok(!JSON.stringify(offer).includes('Bernardo Vieira'));
  });
});
