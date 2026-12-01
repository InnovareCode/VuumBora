/**
 * PIN de embarque (N16, D-12). Gerado no servidor (`crypto.randomInt`) no PEDIDO; some (gatilho
 * `trips_purge_pickup_code`, 0027) ao entrar em `in_progress` ou fase terminal — a API nunca tem `DELETE`
 * nestas duas tabelas (REVOKE da 0027), então "apagar" não é responsabilidade deste módulo.
 */
import { randomInt } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { PICKUP_CODE_LENGTH } from '@vuumbora/domain';

/** Leitura funciona com `pool` OU com um `client` já em transação — só a escrita (`insert*`) exige transação. */
type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

function generateCode(): string {
  return String(randomInt(0, 10 ** PICKUP_CODE_LENGTH)).padStart(PICKUP_CODE_LENGTH, '0');
}

export async function insertPickupCode(client: PoolClient, tripId: string): Promise<string> {
  const code = generateCode();
  await client.query(`INSERT INTO trip_pickup_codes (trip_id, code) VALUES ($1, $2)`, [tripId, code]);
  return code;
}

/** `null` quando a corrida já não tem PIN ativo (saiu de `driver_arrived`, ou nunca teve — corrida mais antiga que a 0027, não deveria ocorrer). */
export async function findPickupCode(db: Queryable, tripId: string): Promise<string | null> {
  const result = await db.query<{ code: string }>(`SELECT code FROM trip_pickup_codes WHERE trip_id = $1`, [tripId]);
  return result.rows[0]?.code ?? null;
}

/** Quantas tentativas (corretas ou erradas) este motorista já fez nesta corrida — teto 5 antes do `429` (N16). */
export async function countPickupAttempts(client: PoolClient, tripId: string, driverId: string): Promise<number> {
  const result = await client.query<{ count: string }>(`SELECT count(*) FROM trip_pickup_attempts WHERE trip_id = $1 AND driver_id = $2`, [tripId, driverId]);
  return Number(result.rows[0]?.count ?? '0');
}

/** Grava a tentativa ERRADA (código certo não conta tentativa — a corrida avança e o PIN some). */
export async function insertPickupAttempt(client: PoolClient, tripId: string, driverId: string): Promise<void> {
  await client.query(`INSERT INTO trip_pickup_attempts (trip_id, driver_id) VALUES ($1, $2)`, [tripId, driverId]);
}
