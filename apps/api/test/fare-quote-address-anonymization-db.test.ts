/**
 * A cotação que originou a corrida (fare_quotes, 0026) guarda a MESMA coordenada exata de origem/destino
 * que a corrida — e a 0030 a tirou da purga de 30 dias justamente porque uma corrida a referencia. Sem
 * esta migração (0037), o endereço anonimizado pela 0031 em `trips` sobrava para sempre, com coordenada
 * exata, em `fare_quotes`. Aqui provamos que os dois lados somem juntos, na mesma rodada, e que o resto da
 * cotação (preço, assinatura, rota, versão) continua imutável — inclusive contra um UPDATE que tenta
 * imitar a FORMA da anonimização só para passar pelo gatilho.
 *
 * Roda com a credencial DONA: o gatilho vale até para ela.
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
                               price_cents, signature, expires_at, origin_neighborhood, destination_neighborhood)
     VALUES ($1, $2, 'vuumbora', $3, $4, 'Midway Mall', $5, $6, 'Natal Shopping', 4200, 600, 1500, $7,
             clock_timestamp() + interval '300 seconds', 'Tirol', 'Candelária')
     RETURNING id`,
    [accountId, versionId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, SIGNATURE],
  );
  return res.rows[0]!.id;
}

/** Corrida com endereço real, passageiro sempre presente, motorista só se pedido (driverId). */
async function insertTrip(passengerId: string, driverId?: string): Promise<{ tripId: string; fareQuoteId: string }> {
  const fareQuoteId = await insertFareQuote(passengerId);
  const res = await owner.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, driver_id, category_slug, fare_quote_id, origin_label, origin_address,
                         origin_lat, origin_lng, destination_label, destination_address, destination_lat, destination_lng,
                         origin_neighborhood, destination_neighborhood)
     VALUES ($1, $2, 'vuumbora', $3, 'Midway Mall', 'Av. Bernardo Vieira, 3775, Tirol, Natal - RN', $4, $5,
             'Natal Shopping', 'Av. Sen. Salgado Filho, 2234, Candelária, Natal - RN', $6, $7, 'Tirol', 'Candelária')
     RETURNING id`,
    [passengerId, driverId ?? null, fareQuoteId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
  return { tripId: res.rows[0]!.id, fareQuoteId };
}

async function ageDeletion(accountId: string, yearsAgo: number): Promise<void> {
  await owner.query(`UPDATE accounts SET status = 'deleted', deleted_at = now() - make_interval(years => $2) WHERE id = $1`, [accountId, yearsAgo]);
}
async function setRetention(interval: string): Promise<void> {
  await owner.query(`UPDATE privacy_retention_settings SET trip_address_retention = $1::interval WHERE id = 1`, [interval]);
}
async function run(batch = 5000): Promise<number> {
  return (await owner.query<{ n: number }>(`SELECT anonymize_old_trip_addresses($1) AS n`, [batch])).rows[0]!.n;
}

type QuoteRow = {
  origin_lat: number | null;
  origin_lng: number | null;
  origin_label: string;
  destination_lat: number | null;
  destination_lng: number | null;
  destination_label: string;
  origin_neighborhood: string | null;
  destination_neighborhood: string | null;
  address_anonymized_at: string | null;
  distance_m: number;
  duration_s: number;
  price_cents: number;
  signature: string;
  fare_version_id: string;
  category_slug: string;
  account_id: string;
  created_at: string;
  expires_at: string;
};
async function quoteRow(id: string): Promise<QuoteRow> {
  return (await owner.query<QuoteRow>(`SELECT * FROM fare_quotes WHERE id = $1`, [id])).rows[0]!;
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
});
after(async () => {
  await shutdown();
  await owner.end();
});

describe('0037: a cotação que originou a corrida anonimiza junto (mesma rodada de M5-5)', () => {
  test('passado o prazo: trips e fare_quotes somem juntos, no mesmo lado (sem motorista)', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const { tripId, fareQuoteId } = await insertTrip(passengerId);
    await ageDeletion(passengerId, 6);
    await setRetention('5 years');

    assert.equal(await run(), 1);
    const trip = (await owner.query(`SELECT origin_neighborhood, destination_neighborhood FROM trips WHERE id = $1`, [tripId])).rows[0];
    assert.deepEqual(trip, { origin_neighborhood: null, destination_neighborhood: null }, 'o bairro some também na corrida');
    const q = await quoteRow(fareQuoteId);
    assert.equal(q.origin_lat, null);
    assert.equal(q.origin_lng, null);
    assert.equal(q.destination_lat, null);
    assert.equal(q.destination_lng, null);
    assert.equal(q.origin_label, 'Endereço anonimizado');
    assert.equal(q.destination_label, 'Endereço anonimizado');
    assert.equal(q.origin_neighborhood, null, '0058: bairro também é localização');
    assert.equal(q.destination_neighborhood, null);
    assert.ok(q.address_anonymized_at !== null);
  });

  test('dentro do prazo (ou motorista ainda ativo): a cotação continua intacta, nenhum dos dois lados some', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const { fareQuoteId } = await insertTrip(passengerId);
    await ageDeletion(passengerId, 2); // não venceu
    await setRetention('5 years');

    assert.equal(await run(), 0);
    const q = await quoteRow(fareQuoteId);
    assert.equal(q.origin_lat, ORIGIN.lat);
    assert.equal(q.destination_lng, DESTINATION.lng);
    assert.equal(q.address_anonymized_at, null);
  });

  test('o resto da cotação continua imutável: preço, assinatura, rota e versão não mudam ao anonimizar', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const { fareQuoteId } = await insertTrip(passengerId);
    const before2 = await quoteRow(fareQuoteId);
    await ageDeletion(passengerId, 6);
    await setRetention('5 years');
    assert.equal(await run(), 1);

    const after2 = await quoteRow(fareQuoteId);
    assert.equal(after2.price_cents, before2.price_cents);
    assert.equal(after2.signature, before2.signature);
    assert.equal(after2.distance_m, before2.distance_m);
    assert.equal(after2.duration_s, before2.duration_s);
    assert.equal(after2.fare_version_id, before2.fare_version_id);
    assert.equal(after2.category_slug, before2.category_slug);
    assert.equal(after2.account_id, before2.account_id);
    assert.equal(new Date(after2.created_at).getTime(), new Date(before2.created_at).getTime());
    assert.equal(new Date(after2.expires_at).getTime(), new Date(before2.expires_at).getTime());
  });

  test('anonimizado é definitivo: nem o dono consegue reverter (fare_quotes_guard)', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const { fareQuoteId } = await insertTrip(passengerId);
    await ageDeletion(passengerId, 6);
    await setRetention('5 years');
    assert.equal(await run(), 1);

    await rejectsWith(
      owner.query(`UPDATE fare_quotes SET origin_lat = $2, origin_lng = $3 WHERE id = $1`, [fareQuoteId, ORIGIN.lat, ORIGIN.lng]),
      '42501',
    );
    await rejectsWith(owner.query(`UPDATE fare_quotes SET address_anonymized_at = NULL WHERE id = $1`, [fareQuoteId]), '42501');
    assert.equal(await run(), 0, 'rodar de novo não acha mais candidata (já marcada) e não faz mal');
  });

  test('a exceção do gatilho é pela FORMA exata — mudar preço escondido junto com o endereço continua 42501', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const { fareQuoteId } = await insertTrip(passengerId);

    // Tenta imitar a forma da anonimização (todas as colunas de endereço com os valores certos) mas
    // "aproveita" para mexer no preço — a FORMA exige que TUDO MAIS fique igual, então isto deve recusar.
    await rejectsWith(
      owner.query(
        `UPDATE fare_quotes
            SET origin_lat = NULL, origin_lng = NULL, origin_label = 'Endereço anonimizado',
                destination_lat = NULL, destination_lng = NULL, destination_label = 'Endereço anonimizado',
                origin_neighborhood = NULL, destination_neighborhood = NULL,
                address_anonymized_at = now(), price_cents = 1
          WHERE id = $1`,
        [fareQuoteId],
      ),
      '42501',
    );
    // 0058: anonimizar o endereço e DEIXAR o bairro para trás também não passa.
    await rejectsWith(
      owner.query(
        `UPDATE fare_quotes
            SET origin_lat = NULL, origin_lng = NULL, origin_label = 'Endereço anonimizado',
                destination_lat = NULL, destination_lng = NULL, destination_label = 'Endereço anonimizado',
                address_anonymized_at = now()
          WHERE id = $1`,
        [fareQuoteId],
      ),
      '42501',
    );

    // Confirma que nada vazou: cotação intacta.
    const q = await quoteRow(fareQuoteId);
    assert.equal(q.origin_lat, ORIGIN.lat);
    assert.equal(q.address_anonymized_at, null);
  });

  test('UPDATE qualquer, fora da forma de anonimização, continua recusado (imutabilidade de sempre, D-06)', async () => {
    const passengerId = await insertAccount(owner, 'passenger');
    const { fareQuoteId } = await insertTrip(passengerId);
    await rejectsWith(owner.query(`UPDATE fare_quotes SET price_cents = 1 WHERE id = $1`, [fareQuoteId]), '42501');
  });
});
