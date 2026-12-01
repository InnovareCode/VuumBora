/**
 * Idempotência de escrita crítica de corrida (N10/A4, `idempotency_keys` da 0027: conta + rota + chave +
 * hash do corpo + resposta gravada, purga em 24h).
 *
 * **Por que trava por `pg_advisory_xact_lock`, não por `SELECT ... FOR UPDATE`:** a chave pode não existir
 * ainda na primeira chamada — `SELECT ... FOR UPDATE` sobre ZERO linhas não trava nada, então duas
 * requisições com a MESMA `Idempotency-Key` disparadas ao mesmo tempo passariam as duas pela checagem "não
 * existe ainda" e as duas executariam o efeito (exatamente o que a idempotência existe para impedir). O
 * `pg_advisory_xact_lock` trava por VALOR (conta+rota+chave), existindo linha ou não; é liberado só no
 * COMMIT/ROLLBACK da transação. A segunda chamada (mesma chave) espera a primeira terminar, e aí encontra a
 * linha já gravada — devolve o resultado em cache, sem rodar `run` de novo.
 *
 * **Contrato com quem chama:** `run` roda DENTRO da mesma transação que grava a idempotência — se `run`
 * fizer `INSERT`/`UPDATE` em `trips`, o COMMIT é UM só (efeito e registro de idempotência juntos; nunca um
 * sem o outro). `run` nunca deve fazer o próprio `COMMIT`.
 */
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';

export class IdempotencyKeyReusedError extends Error {
  constructor() {
    super('idempotency_key_reused');
  }
}

export interface IdempotentWriteInput {
  readonly accountId: string;
  /** Padrão de rota, nunca a URL com parâmetros de valor (ex.: `'POST /v1/trips'`, não `/v1/trips/<id>/cancel`, salvo quando o :id FAZ parte da identidade da operação). */
  readonly route: string;
  readonly idempotencyKey: string;
  /** Corpo relevante da chamada — o que decide "é a MESMA chamada de novo?". */
  readonly requestBody: unknown;
}

export interface IdempotentOutcome<T> {
  readonly status: number;
  readonly body: T;
}

function requestHash(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) sorted[key] = sortDeep((value as Record<string, unknown>)[key]);
    return sorted;
  }
  return value;
}

interface IdempotencyRow {
  readonly request_hash: string;
  readonly response_status: number;
  readonly response_body: unknown;
}

/**
 * `client` já está numa transação (`BEGIN` feito por quem chama). Lança `IdempotencyKeyReusedError` quando a
 * MESMA chave vem com um corpo DIFERENTE (achado A4 da conferência da Nova) — quem chama traduz para `409
 * idempotency_key_reused`.
 */
export async function withIdempotency<T>(
  client: PoolClient,
  input: IdempotentWriteInput,
  run: () => Promise<IdempotentOutcome<T>>,
): Promise<IdempotentOutcome<T>> {
  const lockKey = `${input.accountId}:${input.route}:${input.idempotencyKey}`;
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);

  const hash = requestHash(input.requestBody);
  const existing = await client.query<IdempotencyRow>(
    `SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE account_id = $1 AND route = $2 AND idempotency_key = $3`,
    [input.accountId, input.route, input.idempotencyKey],
  );
  const row = existing.rows[0];
  if (row) {
    if (row.request_hash !== hash) throw new IdempotencyKeyReusedError();
    return { status: row.response_status, body: row.response_body as T };
  }

  const result = await run();
  await client.query(
    `INSERT INTO idempotency_keys (account_id, route, idempotency_key, request_hash, response_status, response_body)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [input.accountId, input.route, input.idempotencyKey, hash, result.status, JSON.stringify(result.body)],
  );
  return result;
}
