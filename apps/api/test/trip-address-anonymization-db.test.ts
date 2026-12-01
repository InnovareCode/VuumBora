/**
 * Anonimização do endereço de corrida 5 anos após a exclusão da conta (migração 0031, M5-5 em
 * docs/decisoes-do-dono.md). Roda com a credencial DONA (o gatilho e a função valem até para ela).
 *
 * O relógio é `accounts.deleted_at`, não a data da corrida — por isso os testes "envelhecem" a conta
 * diretamente (UPDATE accounts), sem passar por `delete_account()` (que sempre grava `now()`). O prazo
 * (`privacy_retention_settings.trip_address_retention`) é DADO: um teste prova que o operador troca sem
 * migração.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import pg from 'pg';
import { after, before, describe, test } from 'node:test';
import { prepararBanco } from '../src/migrate.js';
import { shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const SIGNATURE = 'a'.repeat(64);

type Failure = { code?: string; constraint?: string };
async function rejectsWith(promise: Promise<unknown>, code: string, constraint?: string): Promise<void> {
  await assert.rejects(promise, (err: Failure) => {
    assert.equal(err.code, code, `SQLSTATE esperado ${code}, veio ${err.code}`);
    if (constraint !== undefined) assert.equal(err.constraint, constraint);
    return true;
  });
}

const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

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
    [accountId, versionId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, SIGNATURE],
  );
  return res.rows[0]!.id;
}

/** Corrida com endereço real, passageiro sempre presente, motorista+veículo só se pedido (driver_id/vehicle_id). */
async function insertTrip(passengerId: string, driver?: { driverId: string; vehicleId: string }): Promise<string> {
  const fareQuoteId = await insertFareQuote(passengerId);
  const res = await owner.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, driver_id, vehicle_id, category_slug, fare_quote_id, origin_label, origin_address,
                         origin_lat, origin_lng, destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, $2, $3, 'vuumbora', $4, 'Midway Mall', 'Av. Bernardo Vieira, 3775, Tirol, Natal - RN', $5, $6,
             'Natal Shopping', 'Av. Sen. Salgado Filho, 2234, Candelária, Natal - RN', $7, $8)
     RETURNING id`,
    [passengerId, driver?.driverId ?? null, driver?.vehicleId ?? null, fareQuoteId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
  return res.rows[0]!.id;
}

/**
 * Motorista mínimo (status 'pending' basta: a FK de `trips.driver_id` não exige aprovação) com um veículo —
 * só o suficiente para existir a linha em `drivers`/`vehicles` que a corrida referencia.
 */
async function minimalDriverWithVehicle(label: string): Promise<{ driverId: string; vehicleId: string }> {
  const driverId = await insertAccount(owner, 'driver', label);
  const email = (
    await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [driverId])
  ).rows[0]!.email;
  await owner.query(
    `INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`,
    [email],
  );
  const linked = await owner.query<{ result: string }>(`SELECT * FROM link_driver_application($1, $2)`, [driverId, 'natal']);
  assert.equal(linked.rows[0]!.result, 'linked', 'fixture: vínculo do motorista');
  const vehicle = await owner.query<{ id: string }>(
    `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`,
    [driverId, `TST${Math.floor(Math.random() * 9000 + 1000)}`],
  );
  return { driverId, vehicleId: vehicle.rows[0]!.id };
}

/** Envelhece a exclusão da conta DIRETO (sem passar por delete_account, que sempre grava now()). */
async function ageDeletion(accountId: string, yearsAgo: number): Promise<void> {
  await owner.query(`UPDATE accounts SET status = 'deleted', deleted_at = now() - make_interval(years => $2) WHERE id = $1`, [accountId, yearsAgo]);
}
async function markActive(accountId: string): Promise<void> {
  await owner.query(`UPDATE accounts SET status = 'active', deleted_at = NULL WHERE id = $1`, [accountId]);
}

async function setRetention(interval: string): Promise<void> {
  await owner.query(`UPDATE privacy_retention_settings SET trip_address_retention = $1::interval WHERE id = 1`, [interval]);
}

async function run(batch = 5000): Promise<number> {
  return (await owner.query<{ n: number }>(`SELECT anonymize_old_trip_addresses($1) AS n`, [batch])).rows[0]!.n;
}

async function tripRow(tripId: string) {
  return (
    await owner.query<{ origin_lat: number | null; origin_label: string; address_anonymized_at: string | null }>(
      `SELECT origin_lat, origin_label, address_anonymized_at FROM trips WHERE id = $1`,
      [tripId],
    )
  ).rows[0]!;
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
});
after(async () => {
  await shutdown();
  await owner.end();
});

describe('M5-5: anonimização do endereço 5 anos após a conta excluída', () => {
  test('dentro do prazo: a conta já está excluída, mas o endereço continua', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const tripId = await insertTrip(passengerId);
    await ageDeletion(passengerId, 4); // excluída há 4 anos, retenção padrão é 5
    await setRetention('5 years');

    assert.equal(await run(), 0);
    const row = await tripRow(tripId);
    assert.equal(row.origin_lat, ORIGIN.lat);
    assert.equal(row.address_anonymized_at, null);
  });

  test('sem motorista (corrida nunca casou): passado o prazo, o endereço some', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const tripId = await insertTrip(passengerId);
    await ageDeletion(passengerId, 6); // excluída há 6 anos, passou da retenção de 5
    await setRetention('5 years');

    assert.equal(await run(), 1);
    const row = await tripRow(tripId);
    assert.equal(row.origin_lat, null);
    assert.equal(row.origin_label, 'Endereço anonimizado');
    assert.ok(row.address_anonymized_at !== null);
  });

  test('com motorista: só o passageiro excluído (e vencido) NÃO basta — o motorista ainda está ativo', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const driver = await minimalDriverWithVehicle('motorista-ativo');
    const tripId = await insertTrip(passengerId, driver);
    await ageDeletion(passengerId, 10);
    await setRetention('5 years');

    assert.equal(await run(), 0, 'motorista ainda ativo: a corrida pode interessar à defesa dele');
    assert.equal((await tripRow(tripId)).origin_lat, ORIGIN.lat);
  });

  test('com motorista: as duas contas excluídas, mas a MAIS RECENTE ainda não venceu — GREATEST, não a mais antiga', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const driver = await minimalDriverWithVehicle('motorista-recente');
    const tripId = await insertTrip(passengerId, driver);
    await ageDeletion(passengerId, 10); // passageiro: há muito tempo
    await ageDeletion(driver.driverId, 1); // motorista: excluiu há só 1 ano
    await setRetention('5 years');

    assert.equal(await run(), 0, 'o relógio é a exclusão MAIS TARDE entre os dois lados');

    await ageDeletion(driver.driverId, 6); // agora o motorista também passou do prazo
    assert.equal(await run(), 1);
    assert.equal((await tripRow(tripId)).origin_lat, null);
  });

  test('anonimizado é definitivo: nem o dono consegue reverter (trips_guard)', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const tripId = await insertTrip(passengerId);
    await ageDeletion(passengerId, 6);
    await setRetention('5 years');
    assert.equal(await run(), 1);

    await rejectsWith(
      owner.query(`UPDATE trips SET origin_lat = $2, origin_lng = $3 WHERE id = $1`, [tripId, ORIGIN.lat, ORIGIN.lng]),
      '42501',
      'trips_address_anonymization_final',
    );
    await rejectsWith(owner.query(`UPDATE trips SET address_anonymized_at = NULL WHERE id = $1`, [tripId]), '42501', 'trips_address_anonymization_final');
    // rodar de novo não acha mais candidata (já marcada) e não faz mal.
    assert.equal(await run(), 0);
  });

  test('o prazo é DADO: o operador troca sem migração, e a próxima rodada já usa o novo valor', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const tripId = await insertTrip(passengerId);
    await ageDeletion(passengerId, 2);
    await setRetention('5 years');
    await run();
    assert.equal((await tripRow(tripId)).origin_lat, ORIGIN.lat, 'com retenção de 5 anos, 2 anos não basta');

    // "o advogado disse 1 ano" — só UPDATE em privacy_retention_settings, sem CREATE OR REPLACE FUNCTION. Olha
    // a PRÓPRIA linha, não a contagem agregada: outra corrida desta suíte (deliberadamente ainda não vencida
    // com retenção de 5 anos) também passa a valer e entra na mesma rodada — o ponto aqui é só esta linha.
    await setRetention('1 year');
    await run();
    assert.equal((await tripRow(tripId)).origin_lat, null, 'com retenção de 1 ano, os mesmos 2 anos já passaram do prazo');
  });

  test('lote inválido: recusado antes de tocar qualquer linha (22023)', async () => {
    await rejectsWith(owner.query(`SELECT anonymize_old_trip_addresses(0)`), '22023');
    await rejectsWith(owner.query(`SELECT anonymize_old_trip_addresses(50001)`), '22023');
  });

  test('em lote: processa as mais antigas primeiro e para quando o lote enche', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const passengerId = await insertAccount(owner, 'passenger', `lote-${i}`);
      const tripId = await insertTrip(passengerId);
      await ageDeletion(passengerId, 7 + i); // a primeira criada é a mais antiga excluída
      ids.push(tripId);
    }
    await setRetention('5 years');

    assert.equal(await run(1), 1, 'lote 1: só uma linha por chamada');
    const rows = await Promise.all(ids.map(tripRow));
    assert.equal(rows.filter((r) => r.address_anonymized_at !== null).length, 1);

    assert.equal(await run(2), 2, 'o resto sai no próximo lote');
    assert.equal(await run(5000), 0, 'rodar de novo não acha mais nada');
  });

  // Limpeza: `markActive` evita que contas desta suíte poluam outras (nenhuma outra suíte depende de
  // `accounts.deleted_at`, mas o banco é compartilhado entre arquivos — melhor deixar como achou).
  test('bônus: devolver a conta a ativa não resgata o endereço já anonimizado', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const tripId = await insertTrip(passengerId);
    await ageDeletion(passengerId, 6);
    await setRetention('5 years');
    assert.equal(await run(), 1);
    await markActive(passengerId);
    assert.equal((await tripRow(tripId)).origin_lat, null, 'reativar a conta não desfaz: não existe "desanonimizar"');
  });
});
