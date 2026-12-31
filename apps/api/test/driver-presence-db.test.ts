/**
 * Presença e elegibilidade do motorista (migração 0028, fatia C2 de docs/plano-m5.md §10, linha 2), no
 * banco real. Mesmo contrato de prova de trip-core-db.test.ts (0027): toda regra tem teste NEGATIVO (o
 * banco recusa, não "o código evita chegar lá") com a credencial DONA — a camada 2 (REVOKE) é provada em
 * runtime-role.test.ts.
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
/** CPF válido aleatório (dígitos verificadores certos), mesmo gerador de trip-core-db.test.ts. */
function randomCpf(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (d.every((x) => x === d[0])) d[0] = (d[0]! + 1) % 10;
  for (const len of [9, 10]) d.push(((d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0) * 10) % 11) % 10);
  return d.join('');
}
const isoDaysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const VALID_UNTIL = isoDaysFromNow(300);
const SCRUB_HASH = `$2b$04$${'x'.repeat(53)}`;

async function admin(role: string): Promise<string> {
  const res = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, `$2b$04$${'x'.repeat(53)}`, role],
  );
  return res.rows[0]!.id;
}

/** Motorista num status dado (mesma sequência de trip-core-db.test.ts, resumida). 'pending' para antes de aprovar. */
async function driverWithVehicle(label: string, reviewerId: string, finalStatus: 'pending' | 'approved' = 'approved'): Promise<{ driverId: string; vehicleId: string }> {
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
  if (finalStatus === 'pending') return { driverId, vehicleId };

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

let reviewerId = '';

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  reviewerId = await admin('revisor_documentos');
});
after(async () => {
  await shutdown();
  await owner.end();
});

describe('driver_online_state: online=TRUE sempre re-valida driver_availability_blockers() (0025)', () => {
  test('motorista pending é recusado (23514, driver_online_state_available)', async () => {
    const { driverId } = await driverWithVehicle('dos-pending', reviewerId, 'pending');
    await rejectsWith(
      owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]),
      '23514',
      'driver_online_state_available',
    );
  });

  test('motorista approved fica online; voltar a ficar online zera motivo e contador (N20)', async (): Promise<void> => {
    const { driverId } = await driverWithVehicle('dos-approved', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    let row = (await owner.query(`SELECT online, offline_reason, consecutive_missed_offers FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0];
    assert.deepEqual(row, { online: true, offline_reason: null, consecutive_missed_offers: 0 });

    // N20: o despacho marcaria 2 ofertas perdidas e desligaria sozinho (aqui simulado direto).
    await owner.query(
      `UPDATE driver_online_state SET online = false, offline_reason = 'missed_offers', consecutive_missed_offers = 2 WHERE driver_id = $1`,
      [driverId],
    );
    row = (await owner.query(`SELECT online, offline_reason, consecutive_missed_offers FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0];
    assert.deepEqual(row, { online: false, offline_reason: 'missed_offers', consecutive_missed_offers: 2 });

    // Motorista liga de novo: recomeço, mesmo com blockers zero.
    await owner.query(`UPDATE driver_online_state SET online = true WHERE driver_id = $1`, [driverId]);
    row = (await owner.query(`SELECT online, offline_reason, consecutive_missed_offers FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0];
    assert.deepEqual(row, { online: true, offline_reason: null, consecutive_missed_offers: 0 });
  });

  test('offline_reason fora do vocabulário fechado é recusado (CHECK)', async () => {
    const { driverId } = await driverWithVehicle('dos-reason', reviewerId);
    await rejectsWith(
      owner.query(`INSERT INTO driver_online_state (driver_id, online, offline_reason) VALUES ($1, false, 'porque_sim')`, [driverId]),
      '23514',
      'driver_online_state_offline_reason_valid',
    );
  });
});

describe('A3 (antifraude, docs/arquitetura-antifraude-e-fila-lgpd.md §A3): contenção no_new_offers', () => {
  /** Caso + contenção para o motorista — `ruleCode` precisa existir em `risk_rules` (catálogo fechado). */
  async function openHold(driverId: string, opts: { startsAt?: string; expiresAt?: string; released?: boolean } = {}): Promise<{ caseId: string; holdId: string }> {
    const caseId = (
      await owner.query<{ id: string }>(
        `INSERT INTO risk_cases (subject_account_id, subject_kind, last_signal_at, signal_count) VALUES ($1, 'driver', now(), 1) RETURNING id`,
        [driverId],
      )
    ).rows[0]!.id;
    const holdId = (
      await owner.query<{ id: string }>(
        `INSERT INTO risk_holds (case_id, subject_account_id, kind, rule_code, starts_at, expires_at, released_at, released_by, release_reason)
         VALUES ($1, $2, 'no_new_offers', 'DRV_SAFETY_ALERTS', ${opts.startsAt ?? 'now()'}, ${opts.expiresAt ?? "now() + interval '24 hours'"},
                 ${opts.released ? 'now()' : 'NULL'}, ${opts.released ? '$3' : 'NULL'}, ${opts.released ? "'cleared'" : 'NULL'})
         RETURNING id`,
        opts.released ? [caseId, driverId, reviewerId] : [caseId, driverId],
      )
    ).rows[0]!.id;
    return { caseId, holdId };
  }

  test('driver_availability_blockers() acusa driver_under_review com contenção vigente; tentar ficar online é recusado nas duas camadas', async () => {
    const { driverId } = await driverWithVehicle('a3-under-review', reviewerId);
    await openHold(driverId);

    const blockers = (await owner.query<{ blocker: string }>(`SELECT blocker FROM driver_availability_blockers($1)`, [driverId])).rows.map((r) => r.blocker);
    assert.deepEqual(blockers, ['driver_under_review']);

    // Camada de gatilho (driver_online_state_guard, 0028): recusa QUALQUER caminho até online=TRUE.
    await rejectsWith(
      owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]),
      '23514',
      'driver_online_state_available',
    );
  });

  test('contenção VENCIDA (expirou, ninguém liberou) não bloqueia — AF6: volta sem ação humana', async () => {
    const { driverId } = await driverWithVehicle('a3-expired', reviewerId);
    await openHold(driverId, { startsAt: "now() - interval '2 hours'", expiresAt: "now() - interval '1 hour'" });

    assert.deepEqual((await owner.query<{ blocker: string }>(`SELECT blocker FROM driver_availability_blockers($1)`, [driverId])).rows, []);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    assert.equal((await owner.query<{ online: boolean }>(`SELECT online FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0]!.online, true);
  });

  test('contenção LIBERADA (released_at/released_by) não bloqueia', async () => {
    const { driverId } = await driverWithVehicle('a3-released', reviewerId);
    await openHold(driverId, { released: true });

    assert.deepEqual((await owner.query<{ blocker: string }>(`SELECT blocker FROM driver_availability_blockers($1)`, [driverId])).rows, []);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
  });

  test('risk_holds_force_driver_offline: motorista JÁ online some do ar no instante em que a contenção nasce (offline_reason=under_review)', async () => {
    const { driverId } = await driverWithVehicle('a3-force-offline', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    await owner.query(`UPDATE driver_online_state SET consecutive_missed_offers = 1 WHERE driver_id = $1`, [driverId]);

    await openHold(driverId);

    const state = (await owner.query<{ online: boolean; offline_reason: string | null; consecutive_missed_offers: number }>(
      `SELECT online, offline_reason, consecutive_missed_offers FROM driver_online_state WHERE driver_id = $1`,
      [driverId],
    )).rows[0];
    assert.deepEqual(state, { online: false, offline_reason: 'under_review', consecutive_missed_offers: 0 });
  });

  test('risk_holds com kind=no_new_trips (passageiro) NÃO força nada em driver_online_state', async () => {
    const { driverId } = await driverWithVehicle('a3-no-new-trips', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    const caseId = (
      await owner.query<{ id: string }>(
        `INSERT INTO risk_cases (subject_account_id, subject_kind, last_signal_at, signal_count) VALUES ($1, 'driver', now(), 1) RETURNING id`,
        [driverId],
      )
    ).rows[0]!.id;
    await owner.query(
      `INSERT INTO risk_holds (case_id, subject_account_id, kind, rule_code, expires_at) VALUES ($1, $2, 'no_new_trips', 'DRV_SAFETY_ALERTS', now() + interval '24 hours')`,
      [caseId, driverId],
    );
    assert.equal((await owner.query<{ online: boolean }>(`SELECT online FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0]!.online, true);
  });

  test('offline_reason aceita under_review (CHECK alargado pela 0053)', async () => {
    const { driverId } = await driverWithVehicle('a3-offline-reason', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online, offline_reason) VALUES ($1, false, 'under_review')`, [driverId]);
  });
});

describe('drivers_offline_on_exit: suspender ou excluir o motorista força offline e apaga a posição (§10)', () => {
  test('suspensão: online vira FALSE, offline_reason = suspended, driver_presence some', async () => {
    const { driverId } = await driverWithVehicle('exit-suspend', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    await owner.query(
      `INSERT INTO driver_presence (driver_id, lat, lng, fix_at) VALUES ($1, -5.8, -35.2, now())`,
      [driverId],
    );

    await owner.query(`UPDATE drivers SET status = 'suspended', suspended_at = now(), suspended_by = $2, suspension_reason = 'teste' WHERE account_id = $1`, [
      driverId,
      reviewerId,
    ]);

    const state = (await owner.query(`SELECT online, offline_reason FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0];
    assert.deepEqual(state, { online: false, offline_reason: 'suspended' });
    assert.equal((await owner.query(`SELECT 1 FROM driver_presence WHERE driver_id = $1`, [driverId])).rowCount, 0);
  });

  test('exclusão: além de offline, o atributo sensível de elegibilidade some', async () => {
    const { driverId } = await driverWithVehicle('exit-delete', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    await owner.query(
      `INSERT INTO driver_category_eligibility (driver_id, category_slug, status, attributes) VALUES ($1, 'motorista_mulher', 'pending', '{"genero":"feminino"}'::jsonb)`,
      [driverId],
    );

    // delete_account() (0022/0025), não UPDATE direto: drivers_guard (0025) só aceita drivers.status =
    // 'deleted' depois que a CONTA já está 'deleted' (drivers_deleted_requires_account_deleted) — é
    // exatamente o caminho real que dispara o gatilho desta migração.
    await owner.query(`SELECT delete_account($1, $2)`, [driverId, SCRUB_HASH]);

    const state = (await owner.query(`SELECT online, offline_reason FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0];
    assert.deepEqual(state, { online: false, offline_reason: null });
    assert.equal(
      (await owner.query(`SELECT attributes FROM driver_category_eligibility WHERE driver_id = $1 AND category_slug = 'motorista_mulher'`, [driverId])).rows[0]!
        .attributes,
      null,
    );
  });
});

describe('driver_presence e trip_location_points: ponto dentro de faixas válidas (§10)', () => {
  test('driver_presence recusa latitude fora de -90..90', async () => {
    const { driverId } = await driverWithVehicle('presence-range', reviewerId);
    await rejectsWith(
      owner.query(`INSERT INTO driver_presence (driver_id, lat, lng, fix_at) VALUES ($1, 95, -35.2, now())`, [driverId]),
      '23514',
      'driver_presence_point_range',
    );
  });

  test('UPSERT sobrescreve a posição "agora" (uma linha por motorista)', async () => {
    const { driverId } = await driverWithVehicle('presence-upsert', reviewerId);
    await owner.query(`INSERT INTO driver_presence (driver_id, lat, lng, fix_at) VALUES ($1, -5.80, -35.20, now())`, [driverId]);
    await owner.query(
      `INSERT INTO driver_presence (driver_id, lat, lng, fix_at) VALUES ($1, -5.81, -35.21, now())
         ON CONFLICT (driver_id) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, fix_at = EXCLUDED.fix_at`,
      [driverId],
    );
    const rows = (await owner.query(`SELECT lat FROM driver_presence WHERE driver_id = $1`, [driverId])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.lat, -5.81);
  });
});

describe('trip_location_points: janela de "at" e dedup (§5)', () => {
  async function fixtureTrip(): Promise<{ tripId: string; driverId: string }> {
    const passengerId = await insertAccount(owner, 'passenger', 'tlp-passageiro');
    const { driverId } = await driverWithVehicle('tlp-motorista', reviewerId);
    const version = (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;
    const quote = await owner.query<{ id: string }>(
      `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                                 destination_lat, destination_lng, destination_label, distance_m, duration_s,
                                 price_cents, signature, expires_at)
       VALUES ($1, $2, 'vuumbora', -5.811, -35.2065, 'Midway Mall', -5.8429, -35.2113, 'Natal Shopping', 4200, 600, 1500,
               $3, clock_timestamp() + interval '300 seconds')
       RETURNING id`,
      [passengerId, version, 'a'.repeat(64)],
    );
    const trip = await owner.query<{ id: string }>(
      `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                           destination_label, destination_address, destination_lat, destination_lng)
       VALUES ($1, 'vuumbora', $2, 'Midway Mall', 'Av. Bernardo Vieira, 3775', -5.811, -35.2065,
               'Natal Shopping', 'Av. Sen. Salgado Filho, 2234', -5.8429, -35.2113)
       RETURNING id`,
      [passengerId, quote.rows[0]!.id],
    );
    return { tripId: trip.rows[0]!.id, driverId };
  }

  test('"at" mais de 30s no futuro é recusado (22007)', async () => {
    const { tripId, driverId } = await fixtureTrip();
    await rejectsWith(
      owner.query(
        `INSERT INTO trip_location_points (trip_id, driver_id, lat, lng, at) VALUES ($1, $2, -5.8, -35.2, clock_timestamp() + interval '1 hour')`,
        [tripId, driverId],
      ),
      '22007',
      'trip_location_points_at_window',
    );
  });

  test('"at" mais de 10min no passado é recusado (22007)', async () => {
    const { tripId, driverId } = await fixtureTrip();
    await rejectsWith(
      owner.query(
        `INSERT INTO trip_location_points (trip_id, driver_id, lat, lng, at) VALUES ($1, $2, -5.8, -35.2, clock_timestamp() - interval '1 hour')`,
        [tripId, driverId],
      ),
      '22007',
      'trip_location_points_at_window',
    );
  });

  test('dentro da janela, entra; o MESMO (driver_id, at) de novo é dedup (23505)', async () => {
    const { tripId, driverId } = await fixtureTrip();
    const at = new Date().toISOString();
    await owner.query(`INSERT INTO trip_location_points (trip_id, driver_id, lat, lng, at) VALUES ($1, $2, -5.8, -35.2, $3)`, [tripId, driverId, at]);
    await rejectsWith(
      owner.query(`INSERT INTO trip_location_points (trip_id, driver_id, lat, lng, at) VALUES ($1, $2, -5.81, -35.21, $3)`, [tripId, driverId, at]),
      '23505',
      'trip_location_points_driver_at_key',
    );
  });
});

describe('driver_presence_periods (0061): o gatilho driver_online_state_track_periods abre/fecha sozinho', () => {
  async function openPeriods(driverId: string): Promise<readonly { ended_at: Date | null; end_reason: string | null }[]> {
    return (
      await owner.query<{ ended_at: Date | null; end_reason: string | null }>(
        `SELECT ended_at, end_reason FROM driver_presence_periods WHERE driver_id = $1 ORDER BY started_at`,
        [driverId],
      )
    ).rows;
  }

  test('ligar abre um período (started_at = driver_online_state.updated_at); desligar fecha com end_reason=driver_offline', async () => {
    const { driverId } = await driverWithVehicle('period-liga-desliga', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    const state1 = (await owner.query(`SELECT updated_at FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0]!;
    let periods = await openPeriods(driverId);
    assert.equal(periods.length, 1);
    assert.equal(periods[0]!.ended_at, null);

    await owner.query(`UPDATE driver_online_state SET online = false WHERE driver_id = $1`, [driverId]);
    const state2 = (await owner.query(`SELECT updated_at FROM driver_online_state WHERE driver_id = $1`, [driverId])).rows[0]!;
    periods = await openPeriods(driverId);
    assert.equal(periods.length, 1);
    assert.notEqual(periods[0]!.ended_at, null);
    assert.equal(periods[0]!.end_reason, 'driver_offline');
    assert.ok(state2.updated_at >= state1.updated_at);
  });

  test('queda por 2 ofertas perdidas (N20) fecha o período com end_reason=missed_offers', async () => {
    const { driverId } = await driverWithVehicle('period-missed-offers', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    await owner.query(
      `UPDATE driver_online_state SET online = false, offline_reason = 'missed_offers', consecutive_missed_offers = 2 WHERE driver_id = $1`,
      [driverId],
    );
    const periods = await openPeriods(driverId);
    assert.equal(periods.length, 1);
    assert.equal(periods[0]!.end_reason, 'missed_offers');
  });

  test('suspensão (drivers_offline_on_exit) fecha o período com end_reason=suspended', async () => {
    const { driverId } = await driverWithVehicle('period-suspend', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    await owner.query(`UPDATE drivers SET status = 'suspended', suspended_at = now(), suspended_by = $2, suspension_reason = 'teste' WHERE account_id = $1`, [
      driverId,
      reviewerId,
    ]);
    const periods = await openPeriods(driverId);
    assert.equal(periods.length, 1);
    assert.equal(periods[0]!.end_reason, 'suspended');
  });

  test('religar sem antes desligar não abre um 2º período (só UPDATE de outra coluna, online continua true)', async () => {
    const { driverId } = await driverWithVehicle('period-no-duplicate', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    await owner.query(`UPDATE driver_online_state SET online = true WHERE driver_id = $1`, [driverId]);
    assert.equal((await openPeriods(driverId)).length, 1);
  });

  test('exclusão de conta apaga os períodos do motorista (mesmo padrão de fare_quotes_purge_deleted_account, 0026)', async () => {
    const { driverId } = await driverWithVehicle('period-delete-account', reviewerId);
    await owner.query(`INSERT INTO driver_online_state (driver_id, online) VALUES ($1, true)`, [driverId]);
    await owner.query(`UPDATE driver_online_state SET online = false WHERE driver_id = $1`, [driverId]);
    assert.equal((await openPeriods(driverId)).length, 1);

    await owner.query(`SELECT delete_account($1, $2)`, [driverId, SCRUB_HASH]);
    assert.equal((await openPeriods(driverId)).length, 0);
  });
});

describe('driver_category_eligibility: só categoria modifier, só motorista approved (§3.4, §10)', () => {
  test('categoria base_tier é recusada (não é modifier)', async () => {
    const { driverId } = await driverWithVehicle('cat-basetier', reviewerId);
    await rejectsWith(
      owner.query(`INSERT INTO driver_category_eligibility (driver_id, category_slug) VALUES ($1, 'vuumbora')`, [driverId]),
      '23514',
      'driver_category_eligibility_requires_modifier',
    );
  });

  test('motorista não approved é recusado', async () => {
    const { driverId } = await driverWithVehicle('cat-pending', reviewerId, 'pending');
    await rejectsWith(
      owner.query(`INSERT INTO driver_category_eligibility (driver_id, category_slug) VALUES ($1, 'pet')`, [driverId]),
      '23514',
      'driver_category_eligibility_requires_approved_driver',
    );
  });

  test('motorista approved opta por pet (opt_in, nasce active sem revisor)', async () => {
    const { driverId } = await driverWithVehicle('cat-pet', reviewerId);
    await owner.query(`INSERT INTO driver_category_eligibility (driver_id, category_slug, status) VALUES ($1, 'pet', 'active')`, [driverId]);
    const row = (await owner.query(`SELECT status FROM driver_category_eligibility WHERE driver_id = $1 AND category_slug = 'pet'`, [driverId])).rows[0];
    assert.deepEqual(row, { status: 'active' });
  });

  test('identidade (driver_id, category_slug) é imutável', async () => {
    const { driverId } = await driverWithVehicle('cat-immutable', reviewerId);
    await owner.query(`INSERT INTO driver_category_eligibility (driver_id, category_slug, status) VALUES ($1, 'pet', 'active')`, [driverId]);
    const other = (await driverWithVehicle('cat-immutable-outro', reviewerId)).driverId;
    await rejectsWith(
      owner.query(`UPDATE driver_category_eligibility SET driver_id = $2 WHERE driver_id = $1 AND category_slug = 'pet'`, [driverId, other]),
      '42501',
      'driver_category_eligibility_identity_immutable',
    );
  });

  // Migração 0047 (PG-03/CD-02): antes, "só motorista approved" só era checado no INSERT — reativar uma
  // linha existente por UPDATE (o caminho da concessão do admin) driblava a defesa inteira.
  test('0047: reativar por UPDATE (não só inserir) também exige motorista approved', async () => {
    const { driverId } = await driverWithVehicle('cat-reactivate-pending', reviewerId);
    await owner.query(`INSERT INTO driver_category_eligibility (driver_id, category_slug, status) VALUES ($1, 'pet', 'pending')`, [driverId]);
    await owner.query(
      `UPDATE drivers SET status = 'suspended', suspended_by = $2, suspension_reason = 'Queixa em análise' WHERE account_id = $1`,
      [driverId, reviewerId],
    );
    await rejectsWith(
      owner.query(`UPDATE driver_category_eligibility SET status = 'active' WHERE driver_id = $1 AND category_slug = 'pet'`, [driverId]),
      '23514',
      'driver_category_eligibility_requires_approved_driver',
    );
  });

  test('0047: status aceita "revoked" (concessão retirada), e sair de active não exige nada do motorista', async () => {
    const { driverId } = await driverWithVehicle('cat-revoke', reviewerId);
    await owner.query(`INSERT INTO driver_category_eligibility (driver_id, category_slug, status) VALUES ($1, 'pet', 'active')`, [driverId]);
    await owner.query(`UPDATE driver_category_eligibility SET status = 'revoked' WHERE driver_id = $1 AND category_slug = 'pet'`, [driverId]);
    const row = (await owner.query(`SELECT status FROM driver_category_eligibility WHERE driver_id = $1 AND category_slug = 'pet'`, [driverId])).rows[0];
    assert.deepEqual(row, { status: 'revoked' });
  });
});
