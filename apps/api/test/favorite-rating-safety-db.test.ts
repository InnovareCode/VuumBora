/**
 * Favorito, avaliação e segurança da corrida (migração 0029, fatia C2 de docs/plano-m5.md §10, linha 3),
 * no banco real. Mesmo contrato de prova de trip-core-db.test.ts (0027) e driver-presence-db.test.ts
 * (0028): toda regra tem teste NEGATIVO com a credencial DONA, e o favorito tem os DOIS lados provados
 * (recusado sem corrida concluída do par; aceito com ela).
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
type Db = Pick<pg.Pool, 'query'>;

type Failure = { code?: string; constraint?: string };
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
function randomCpf(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (d.every((x) => x === d[0])) d[0] = (d[0]! + 1) % 10;
  for (const len of [9, 10]) d.push(((d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0) * 10) % 11) % 10);
  return d.join('');
}
const isoDaysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const VALID_UNTIL = isoDaysFromNow(300);
const SCRUB_HASH = `$2b$04$${'x'.repeat(53)}`;
const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

async function admin(role: string): Promise<string> {
  const res = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, `$2b$04$${'x'.repeat(53)}`, role],
  );
  return res.rows[0]!.id;
}

/** Motorista APROVADO com veículo ativo (mesma sequência de trip-core-db.test.ts). */
async function approvedDriverWithVehicle(label: string, reviewerId: string): Promise<{ driverId: string; vehicleId: string }> {
  const driverId = await insertAccount(owner, 'driver', label);
  const email = (
    await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [driverId])
  ).rows[0]!.email;
  await owner.query(
    `INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`,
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

const currentFareVersion = async (): Promise<string> =>
  (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;

async function insertFareQuote(accountId: string): Promise<string> {
  const versionId = await currentFareVersion();
  const res = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, 'vuumbora', $3, $4, 'Midway Mall', $5, $6, 'Natal Shopping', 4200, 600, 1500, $7,
             clock_timestamp() + interval '300 seconds')
     RETURNING id`,
    [accountId, versionId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, 'a'.repeat(64)],
  );
  return res.rows[0]!.id;
}

async function insertTrip(db: Db, passengerId: string): Promise<string> {
  const fareQuoteId = await insertFareQuote(passengerId);
  const res = await db.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, 'vuumbora', $2, 'Midway Mall', 'Av. Bernardo Vieira, 3775', $3, $4,
             'Natal Shopping', 'Av. Sen. Salgado Filho, 2234', $5, $6)
     RETURNING id`,
    [passengerId, fareQuoteId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
  return res.rows[0]!.id;
}

function setStatus(db: Db, tripId: string, status: string): Promise<unknown> {
  if (status === 'completed') {
    return db.query(`UPDATE trips SET status = 'completed', completed_at = now(), final_price_cents = 1500, engaged_seconds = 600 WHERE id = $1`, [tripId]);
  }
  return db.query(`UPDATE trips SET status = $2 WHERE id = $1`, [tripId, status]);
}

/** Corrida CONCLUÍDA entre um passageiro e um motorista — a única porta de entrada do favorito/avaliação. */
async function completedTrip(passengerId: string, driverId: string, vehicleId: string): Promise<string> {
  const tripId = await insertTrip(owner, passengerId);
  await setStatus(owner, tripId, 'searching_driver');
  await owner.query(`UPDATE trips SET driver_id = $2, vehicle_id = $3, matched_at = now(), matched_via = 'dispatch' WHERE id = $1`, [
    tripId,
    driverId,
    vehicleId,
  ]);
  for (const status of ['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress', 'completed']) {
    await setStatus(owner, tripId, status);
  }
  return tripId;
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

describe('passenger_favorite_drivers: favoritar exige corrida completed do par — provado nos DOIS lados', () => {
  test('lado recusado: sem corrida concluída, o INSERT é recusado (23514)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'fav-sem-corrida');
    const { driverId } = await approvedDriverWithVehicle('fav-sem-corrida-motorista', reviewerId);
    await rejectsWith(
      owner.query(`INSERT INTO passenger_favorite_drivers (passenger_id, driver_id) VALUES ($1, $2)`, [passengerId, driverId]),
      '23514',
      'passenger_favorite_drivers_requires_completed_trip',
    );
  });

  test('lado aceito: com corrida concluída, o INSERT passa; set() seguinte sobrescreve (um só favorito)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'fav-com-corrida');
    const d1 = await approvedDriverWithVehicle('fav-com-corrida-d1', reviewerId);
    await completedTrip(passengerId, d1.driverId, d1.vehicleId);
    await owner.query(`INSERT INTO passenger_favorite_drivers (passenger_id, driver_id) VALUES ($1, $2)`, [passengerId, d1.driverId]);
    assert.equal(
      (await owner.query(`SELECT driver_id FROM passenger_favorite_drivers WHERE passenger_id = $1`, [passengerId])).rows[0]!.driver_id,
      d1.driverId,
    );

    // Trocar de favorito SEM corrida concluída com o novo motorista continua recusado (mesmo em UPDATE).
    const d2 = await approvedDriverWithVehicle('fav-com-corrida-d2', reviewerId);
    await rejectsWith(
      owner.query(
        `INSERT INTO passenger_favorite_drivers (passenger_id, driver_id) VALUES ($1, $2)
           ON CONFLICT (passenger_id) DO UPDATE SET driver_id = EXCLUDED.driver_id`,
        [passengerId, d2.driverId],
      ),
      '23514',
      'passenger_favorite_drivers_requires_completed_trip',
    );
  });

  test('clear() é idempotente: DELETE sem favorito nenhum também é sucesso (0 linhas, sem erro)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'fav-clear');
    await assert.doesNotReject(owner.query(`DELETE FROM passenger_favorite_drivers WHERE passenger_id = $1`, [passengerId]));
  });

  test('excluir a conta de QUALQUER lado apaga a linha (§10)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'fav-exclusao-passageiro');
    const d1 = await approvedDriverWithVehicle('fav-exclusao-motorista', reviewerId);
    await completedTrip(passengerId, d1.driverId, d1.vehicleId);
    await owner.query(`INSERT INTO passenger_favorite_drivers (passenger_id, driver_id) VALUES ($1, $2)`, [passengerId, d1.driverId]);

    // delete_account() (0022/0025), não UPDATE direto: é o caminho real que a API usa, e o que marca
    // accounts.status = 'deleted' (o gatilho AFTER UPDATE OF status desta migração dispara a partir daí).
    await owner.query(`SELECT delete_account($1, $2)`, [passengerId, SCRUB_HASH]);
    assert.equal((await owner.query(`SELECT 1 FROM passenger_favorite_drivers WHERE passenger_id = $1`, [passengerId])).rowCount, 0);

    // Mesma prova pelo lado do MOTORISTA favoritado.
    const passenger2Id = await insertAccount(owner, 'passenger', 'fav-exclusao-passageiro-2');
    const d2 = await approvedDriverWithVehicle('fav-exclusao-motorista-2', reviewerId);
    await completedTrip(passenger2Id, d2.driverId, d2.vehicleId);
    await owner.query(`INSERT INTO passenger_favorite_drivers (passenger_id, driver_id) VALUES ($1, $2)`, [passenger2Id, d2.driverId]);
    await owner.query(`SELECT delete_account($1, $2)`, [d2.driverId, SCRUB_HASH]);
    assert.equal((await owner.query(`SELECT 1 FROM passenger_favorite_drivers WHERE passenger_id = $1`, [passenger2Id])).rowCount, 0);
  });
});

describe('trip_ratings: só completed, só o par real, só dentro da janela de 7 dias', () => {
  test('fora de completed é recusado', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'rate-incompleta');
    const d = await approvedDriverWithVehicle('rate-incompleta-motorista', reviewerId);
    const tripId = await insertTrip(owner, passengerId);
    await rejectsWith(
      owner.query(`INSERT INTO trip_ratings (trip_id, rater_id, ratee_id, stars) VALUES ($1, $2, $3, 5)`, [tripId, passengerId, d.driverId]),
      '23514',
      'trip_ratings_requires_completed_trip',
    );
  });

  test('ator que não é o par da corrida é recusado', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'rate-mismatch');
    const d = await approvedDriverWithVehicle('rate-mismatch-motorista', reviewerId);
    const tripId = await completedTrip(passengerId, d.driverId, d.vehicleId);
    const outro = await insertAccount(owner, 'passenger', 'rate-mismatch-outro');
    await rejectsWith(
      owner.query(`INSERT INTO trip_ratings (trip_id, rater_id, ratee_id, stars) VALUES ($1, $2, $3, 5)`, [tripId, outro, d.driverId]),
      '23514',
      'trip_ratings_actor_mismatch',
    );
  });

  test('avaliação válida entra; a 2ª tentativa na MESMA corrida é unique_violation (already_rated)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'rate-ok');
    const d = await approvedDriverWithVehicle('rate-ok-motorista', reviewerId);
    const tripId = await completedTrip(passengerId, d.driverId, d.vehicleId);
    await owner.query(`INSERT INTO trip_ratings (trip_id, rater_id, ratee_id, stars, comment) VALUES ($1, $2, $3, 5, 'Ótima corrida')`, [
      tripId,
      passengerId,
      d.driverId,
    ]);
    await rejectsWith(
      owner.query(`INSERT INTO trip_ratings (trip_id, rater_id, ratee_id, stars) VALUES ($1, $2, $3, 1)`, [tripId, passengerId, d.driverId]),
      '23505',
      'trip_ratings_trip_key',
    );
  });

  test('janela de 7 dias encerrada é recusada', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'rate-janela');
    const d = await approvedDriverWithVehicle('rate-janela-motorista', reviewerId);
    const tripId = await completedTrip(passengerId, d.driverId, d.vehicleId);
    await owner.query(`UPDATE trips SET completed_at = now() - interval '8 days' WHERE id = $1`, [tripId]);
    await rejectsWith(
      owner.query(`INSERT INTO trip_ratings (trip_id, rater_id, ratee_id, stars) VALUES ($1, $2, $3, 5)`, [tripId, passengerId, d.driverId]),
      '23514',
      'trip_ratings_window_closed',
    );
  });

  test('append-only: UPDATE e DELETE são recusados até para o dono (42501)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'rate-imutavel');
    const d = await approvedDriverWithVehicle('rate-imutavel-motorista', reviewerId);
    const tripId = await completedTrip(passengerId, d.driverId, d.vehicleId);
    await owner.query(`INSERT INTO trip_ratings (trip_id, rater_id, ratee_id, stars) VALUES ($1, $2, $3, 5)`, [tripId, passengerId, d.driverId]);
    await rejectsWith(owner.query(`UPDATE trip_ratings SET stars = 1 WHERE trip_id = $1`, [tripId]), '42501');
    await rejectsWith(owner.query(`DELETE FROM trip_ratings WHERE trip_id = $1`, [tripId]), '42501');
  });
});

describe('trip_safety_alerts (§8): só o passageiro ou o motorista ATRIBUÍDO alertam', () => {
  test('ator que não é desta corrida é recusado', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'sos-mismatch');
    const tripId = await insertTrip(owner, passengerId);
    const outro = await insertAccount(owner, 'passenger', 'sos-mismatch-outro');
    await rejectsWith(
      owner.query(`INSERT INTO trip_safety_alerts (trip_id, raised_by_role, raised_by_id) VALUES ($1, 'passenger', $2)`, [tripId, outro]),
      '23514',
      'trip_safety_alerts_actor_mismatch',
    );
  });

  test('o passageiro da corrida alerta com sucesso; ponto é opcional', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'sos-ok');
    const tripId = await insertTrip(owner, passengerId);
    const res = await owner.query<{ id: string }>(
      `INSERT INTO trip_safety_alerts (trip_id, raised_by_role, raised_by_id) VALUES ($1, 'passenger', $2) RETURNING id`,
      [tripId, passengerId],
    );
    assert.ok(res.rows[0]!.id);
  });

  test('append-only: UPDATE e DELETE são recusados até para o dono (42501)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'sos-imutavel');
    const tripId = await insertTrip(owner, passengerId);
    await owner.query(`INSERT INTO trip_safety_alerts (trip_id, raised_by_role, raised_by_id) VALUES ($1, 'passenger', $2)`, [tripId, passengerId]);
    await rejectsWith(owner.query(`UPDATE trip_safety_alerts SET raised_by_role = 'driver' WHERE trip_id = $1`, [tripId]), '42501');
    await rejectsWith(owner.query(`DELETE FROM trip_safety_alerts WHERE trip_id = $1`, [tripId]), '42501');
  });
});

describe('trip_share_links (§9, C12): um link por corrida, para sempre', () => {
  test('o 2º share() da MESMA corrida é unique_violation (a API relê em vez de gerar token novo)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'share-unico');
    const tripId = await insertTrip(owner, passengerId);
    await owner.query(`INSERT INTO trip_share_links (trip_id, token, created_by) VALUES ($1, $2, $3)`, [tripId, randomUUID(), passengerId]);
    await rejectsWith(
      owner.query(`INSERT INTO trip_share_links (trip_id, token, created_by) VALUES ($1, $2, $3)`, [tripId, randomUUID(), passengerId]),
      '23505',
      'trip_share_links_trip_key',
    );
  });

  test('token fora do formato é recusado (CHECK)', async () => {
    const passengerId = await insertAccount(owner, 'passenger', 'share-formato');
    const tripId = await insertTrip(owner, passengerId);
    await rejectsWith(
      owner.query(`INSERT INTO trip_share_links (trip_id, token, created_by) VALUES ($1, 'curto', $2)`, [tripId, passengerId]),
      '23514',
      'trip_share_links_token_format',
    );
  });
});
