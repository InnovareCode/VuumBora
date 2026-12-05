/**
 * Fase L4 da fila LGPD (docs/arquitetura-antifraude-e-fila-lgpd.md §B6/§B8, LG1-LG3): `delete_account()`
 * (migração 0055) passa a recusar a exclusão enquanto o titular tem corrida NÃO TERMINAL — como passageiro
 * OU como motorista, porque é a MESMA função para os dois tipos de conta. Terminal é o conjunto de I3/I4
 * (0027): 'completed', 'cancelled', 'failed'.
 *
 * Roda com a credencial de RUNTIME da API (`vuumbora_api`, `helpers/runtime-role-env.js`) ao chamar
 * `deleteAccountRow` — é o papel real que a rota usa — e com a credencial DONA só para montar as fixtures
 * de corrida (passageiro, motorista aprovado, veículo, cotação, oferta), do mesmo jeito que
 * `trip-core-db.test.ts` e `runtime-role.test.ts` já fazem.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import { after, before, describe, test } from 'node:test';
import { prepararBanco } from '../src/migrate.js';
import { loadAuthConfig } from '../src/lib/auth-config.js';
import { deleteAccountRow } from '../src/repositories/identity-repository.js';
import * as identity from '../src/services/identity-service.js';
import { recordSelfServiceDeletionWithClient } from '../src/services/privacy-request-service.js';
import { pool, shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const SIGNATURE = 'a'.repeat(64);
const SCRUB_HASH = () => '$2b$04$' + randomUUID().replace(/-/g, '').padEnd(53, 'x').slice(0, 53);

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const randomPlate = () => `${letters(3)}${digits(1)}${letters(1)}${digits(2)}`;
/** CPF válido aleatório (dígitos verificadores certos) — mesmo gerador de trip-core-db.test.ts. */
function randomCpf(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (d.every((x) => x === d[0])) d[0] = (d[0]! + 1) % 10;
  for (const len of [9, 10]) d.push(((d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0) * 10) % 11) % 10);
  return d.join('');
}
const isoDaysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const VALID_UNTIL = isoDaysFromNow(300);
const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

async function admin(role: string): Promise<string> {
  const res = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, `$2b$04$${'x'.repeat(53)}`, role],
  );
  return res.rows[0]!.id;
}

/** Motorista APROVADO com veículo ATIVO — mesma sequência resumida de trip-core-db.test.ts. */
async function approvedDriverWithVehicle(reviewerId: string): Promise<{ driverId: string; vehicleId: string }> {
  const driverId = await insertAccount(owner, 'driver', 'motorista-l4');
  const email = (
    await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [driverId])
  ).rows[0]!.email;
  await owner.query(
    `INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista L4', $1, '84999990000', 'Natal', 'RN', 'approved')`,
    [email],
  );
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
      doc.rows[0]!.id,
      reviewerId,
      ['cnh', 'crlv', 'criminal_record'].includes(type) ? VALID_UNTIL : null,
    ]);
  }
  await owner.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [driverId]);
  return { driverId, vehicleId };
}

async function insertFareQuote(accountId: string, category = 'vuumbora'): Promise<string> {
  const versionId = (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;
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

/** Corrida nova, em 'requested'. */
async function insertTrip(passengerId: string): Promise<string> {
  const fareQuoteId = await insertFareQuote(passengerId);
  const res = await owner.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, 'vuumbora', $2, 'Midway Mall', 'Av. Bernardo Vieira, 3775, Tirol, Natal - RN', $3, $4,
             'Natal Shopping', 'Av. Sen. Salgado Filho, 2234, Candelária, Natal - RN', $5, $6)
     RETURNING id`,
    [passengerId, fareQuoteId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
  return res.rows[0]!.id;
}

/** Avança a corrida até 'driver_assigned' com o motorista dado (aceite atômico, mesma sequência de trip-core-db.test.ts). */
async function assignDriver(tripId: string, driverId: string, vehicleId: string): Promise<void> {
  await owner.query(`UPDATE trips SET status = 'searching_driver', search_started_at = now() WHERE id = $1`, [tripId]);
  const offer = await owner.query<{ id: string }>(
    `INSERT INTO trip_offers (trip_id, driver_id, expires_at) VALUES ($1, $2, clock_timestamp() + interval '15 seconds') RETURNING id`,
    [tripId, driverId],
  );
  const offerId = offer.rows[0]!.id;
  await owner.query(`UPDATE trip_offers SET status = 'accepted' WHERE id = $1`, [offerId]);
  await owner.query(
    `UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3, matched_at = now(), matched_via = 'dispatch', current_offer_id = $4
      WHERE id = $1`,
    [tripId, driverId, vehicleId, offerId],
  );
}

/** Corrida inteira até 'completed': só chega lá passando pela cadeia de transições (trips_guard, I6). */
async function completeTrip(passengerId: string, reviewer: string): Promise<string> {
  const { driverId, vehicleId } = await approvedDriverWithVehicle(reviewer);
  const tripId = await insertTrip(passengerId);
  await assignDriver(tripId, driverId, vehicleId);
  await owner.query(`UPDATE trips SET status = 'driver_en_route' WHERE id = $1`, [tripId]);
  await owner.query(`UPDATE trips SET status = 'driver_arrived' WHERE id = $1`, [tripId]);
  await owner.query(`UPDATE trips SET status = 'in_progress', started_at = now() WHERE id = $1`, [tripId]);
  await owner.query(`UPDATE trips SET status = 'completed', completed_at = now(), final_price_cents = 1500, engaged_seconds = 600 WHERE id = $1`, [tripId]);
  return tripId;
}

const accountRow = (id: string) => owner.query(`SELECT * FROM accounts WHERE id = $1`, [id]).then((r) => r.rows[0]);

let reviewerId = '';
before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  reviewerId = await admin('revisor_documentos');
});
after(async () => {
  await shutdown();
  await owner.end();
});

describe('delete_account(): corrida não terminal recusa (L4, LG1-LG3)', () => {
  test('passageiro com corrida em "requested": active_trip, e a conta fica 100% intacta', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'l4-passageiro');
    await insertTrip(passengerId);
    const before = await accountRow(passengerId);

    const result = await deleteAccountRow(pool, passengerId, SCRUB_HASH());
    assert.equal(result, 'active_trip');

    const after = await accountRow(passengerId);
    assert.deepEqual(after, before, 'nada mudou: nem status, nem e-mail, nem deleted_at');
  });

  test('passageiro com corrida em "in_progress" (fase intermediária, não só a inicial): active_trip', async () => {
    const reviewer2 = await admin('revisor_documentos');
    const { driverId, vehicleId } = await approvedDriverWithVehicle(reviewer2);
    const passengerId = await insertAccount(owner, 'passenger', 'l4-passageiro-voo');
    const tripId = await insertTrip(passengerId);
    await assignDriver(tripId, driverId, vehicleId);
    await owner.query(`UPDATE trips SET status = 'driver_en_route' WHERE id = $1`, [tripId]);
    await owner.query(`UPDATE trips SET status = 'driver_arrived' WHERE id = $1`, [tripId]);
    await owner.query(`UPDATE trips SET status = 'in_progress', started_at = now() WHERE id = $1`, [tripId]);

    assert.equal(await deleteAccountRow(pool, passengerId, SCRUB_HASH()), 'active_trip');
  });

  test('motorista com corrida em "driver_assigned": active_trip (a trava vale pros dois lados da corrida)', async () => {
    const { driverId, vehicleId } = await approvedDriverWithVehicle(reviewerId);
    const passengerId = await insertAccount(owner, 'passenger', 'l4-passageiro-motorista');
    const tripId = await insertTrip(passengerId);
    await assignDriver(tripId, driverId, vehicleId);
    const before = await accountRow(driverId);

    const result = await deleteAccountRow(pool, driverId, SCRUB_HASH());
    assert.equal(result, 'active_trip');

    const after = await accountRow(driverId);
    assert.deepEqual(after, before, 'conta do motorista intacta');
    assert.equal((await owner.query(`SELECT status FROM drivers WHERE account_id = $1`, [driverId])).rows[0]!.status, 'approved', 'drivers também intacto');
  });
});

describe('delete_account(): corrida TERMINAL não bloqueia', () => {
  test('passageiro com a ÚNICA corrida "completed": exclui normalmente (ok)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'l4-passageiro-ok');
    await completeTrip(passengerId, reviewerId);

    assert.equal(await deleteAccountRow(pool, passengerId, SCRUB_HASH()), 'ok');
    const after = await accountRow(passengerId);
    assert.equal(after.status, 'deleted');
    assert.ok(after.deleted_at);
  });

  test('passageiro com histórico de corridas TERMINAIS ("cancelled" e "failed", nenhuma em voo): exclui normalmente', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'l4-passageiro-historico');
    const t1 = await insertTrip(passengerId);
    await owner.query(`UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'passenger' WHERE id = $1`, [t1]);
    // I4 só permite UMA corrida não terminal por vez — a segunda só nasce depois da primeira ter fechado.
    const t2 = await insertTrip(passengerId);
    await owner.query(`UPDATE trips SET status = 'searching_driver', search_started_at = now() WHERE id = $1`, [t2]);
    await owner.query(`UPDATE trips SET status = 'failed', failure_reason = 'no_driver_found' WHERE id = $1`, [t2]);

    assert.equal(await deleteAccountRow(pool, passengerId, SCRUB_HASH()), 'ok');
  });
});

describe('delete_account(): already_deleted continua idempotente (I-6 do L4: a trava nova não regride isso)', () => {
  test('chamar duas vezes: a 2ª devolve already_deleted, sem erro e sem reexecutar nada', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'l4-passageiro-idemp');
    assert.equal(await deleteAccountRow(pool, passengerId, SCRUB_HASH()), 'ok');
    const deletedAt = (await accountRow(passengerId)).deleted_at;

    const second = await deleteAccountRow(pool, passengerId, SCRUB_HASH());
    assert.equal(second, 'already_deleted');
    assert.deepEqual((await accountRow(passengerId)).deleted_at, deletedAt, 'não reexecuta nada');
  });

  test('não dá pra simular "já excluída + corrida em voo" por SQL: fare_quotes_passenger_account (0026) já recusa cotação pra conta não-ativa, e toda corrida nasce de uma cotação — a própria cadeia de CHECKs torna o estado inatingível', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'l4-passageiro-inatingivel');
    assert.equal(await deleteAccountRow(pool, passengerId, SCRUB_HASH()), 'ok');
    await assert.rejects(insertTrip(passengerId), (err: { code?: string; constraint?: string }) => {
      assert.equal(err.code, '23514');
      assert.equal(err.constraint, 'fare_quotes_passenger_account');
      return true;
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// LG2/LG10 pela camada do SERVIÇO (identity-service.ts#deleteAccount — a mesma função que
// `POST /v1/auth/delete-account` chama; a tradução para 409 `active_trip` é um `if` de uma linha na rota,
// já coberto por `test/identity-account-delete.test.ts`). As contas aqui nascem por `insertAccount` (sem
// credencial nem sessão): monta-se à mão o mínimo que `deleteAccount` precisa — hash de senha real e conta
// ativa/verificada (senão `wrong_password` mascararia o teste).
// ---------------------------------------------------------------------------------------------------------------------

const PASSWORD_L4 = 'Senha-de-teste-L4-908070';

async function makeDeletableAccount(label: string): Promise<{ id: string; email: string }> {
  const id = await insertAccount(owner, 'passenger', label);
  const email = (
    await owner.query<{ email: string }>(`UPDATE accounts SET status = 'active', email_verified_at = now() WHERE id = $1 RETURNING email`, [id])
  ).rows[0]!.email;
  await owner.query(`INSERT INTO account_credentials (account_id, password_hash) VALUES ($1, $2)`, [id, await bcrypt.hash(PASSWORD_L4, 4)]);
  return { id, email };
}

describe('identity-service.ts#deleteAccount: LG2 (active_trip) e LG10 (registro automático) na camada do serviço', () => {
  test('LG2: corrida em voo devolve { kind: "active_trip" }; conta intacta e NENHUM pedido LGPD nasce', async () => {
    const { id: passengerId } = await makeDeletableAccount('l4-servico-voo');
    await insertTrip(passengerId);
    const before = await accountRow(passengerId);

    const config = loadAuthConfig();
    assert.ok(config, 'AUTH_* precisa estar configurado (helpers/auth-env.js)');
    const result = await identity.deleteAccount(pool, config!, passengerId, PASSWORD_L4, { ipHash: null, userAgentFamily: 'teste', requestId: randomUUID() });
    assert.deepEqual(result, { kind: 'active_trip' });

    assert.deepEqual(await accountRow(passengerId), before, 'nada mudou — mesma garantia de deleteAccountRow, agora pela camada do serviço');
    assert.equal((await owner.query(`SELECT 1 FROM privacy_requests WHERE subject_account_id = $1`, [passengerId])).rowCount, 0);
  });

  test('LG10: exclusão bem-sucedida grava, na MESMA transação, um pedido deletion/self_service já fulfilled — com o e-mail REAL (antes da anonimização)', async () => {
    const { id: passengerId, email } = await makeDeletableAccount('l4-servico-ok');

    const config = loadAuthConfig();
    const result = await identity.deleteAccount(pool, config!, passengerId, PASSWORD_L4, { ipHash: null, userAgentFamily: 'teste', requestId: randomUUID() });
    assert.deepEqual(result, { kind: 'ok' });

    const request = (await owner.query(
      `SELECT protocol, type, channel, subject_kind, subject_account_id, identity_status, identity_method, status, requester_email
         FROM privacy_requests WHERE subject_account_id = $1`,
      [passengerId],
    )).rows[0];
    assert.ok(request, 'o pedido LGPD nasceu junto com a exclusão');
    assert.equal(request.type, 'deletion');
    assert.equal(request.channel, 'self_service');
    assert.equal(request.subject_kind, 'account');
    assert.equal(request.identity_status, 'verified');
    assert.equal(request.identity_method, 'app_session');
    assert.equal(request.status, 'fulfilled');
    assert.equal(request.requester_email, email, 'e-mail REAL, capturado ANTES de delete_account() anonimizar a coluna');
    assert.match(request.protocol, /^LGPD-\d{4}-\d+$/);

    const events = await owner.query<{ kind: string; actor: string; admin_id: string | null }>(
      `SELECT kind, actor, admin_id FROM privacy_request_events
        WHERE request_id = (SELECT id FROM privacy_requests WHERE subject_account_id = $1)`,
      [passengerId],
    );
    assert.equal(events.rowCount, 1);
    assert.equal(events.rows[0]!.kind, 'deletion_executed');
    assert.equal(events.rows[0]!.actor, 'system');
    assert.equal(events.rows[0]!.admin_id, null);
  });

  test('LG10: falha forçada DEPOIS do INSERT do pedido desfaz TUDO (nem pedido, nem exclusão) — mesma composição "*WithClient" de recordSelfServiceDeletionWithClient', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'l4-servico-rollback');
    const before = await accountRow(passengerId);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const outcome = await deleteAccountRow(client, passengerId, SCRUB_HASH());
      assert.equal(outcome, 'ok', 'delete_account() roda primeiro, DENTRO da transação (ainda não comitada)');
      await recordSelfServiceDeletionWithClient(client, passengerId, before.email);
      // Força uma falha DEPOIS do INSERT do pedido, na MESMA transação — protocolo fora do formato
      // aceito (privacy_requests_protocol_format) é um jeito honesto de provar isso sem mexer no código.
      await assert.rejects(client.query(
        `INSERT INTO privacy_requests (protocol, type, channel, subject_kind, received_at, due_at, deadline_days_applied)
         VALUES ('protocolo-invalido', 'other', 'other', 'unidentified', now(), now() + interval '1 day', 1)`,
      ));
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }

    assert.deepEqual(await accountRow(passengerId), before, 'a exclusão foi desfeita junto com o pedido — nem INSERT nem UPDATE sobrevivem ao ROLLBACK');
    assert.equal((await owner.query(`SELECT id FROM privacy_requests WHERE subject_account_id = $1`, [passengerId])).rowCount, 0, 'nenhum pedido LGPD sobrou');
  });
});
