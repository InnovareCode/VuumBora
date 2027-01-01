/**
 * Limpezas diárias de dados, chamadas pelo trabalhador (`src/worker.ts`). Cada regra já existia como função no banco, com
 * o prazo FIXO lá, mas nada a executava: o Easypanel não tem agendador por serviço. Aqui só se repete a função até ela não
 * ter mais o que fazer. Usa o papel restrito `vuumbora_api`, que só tem EXECUTE nelas.
 *
 * Uma limpeza que falha não impede as outras. A trava consultiva é a MESMA dos scripts manuais (`scripts/purge-*.mjs`):
 * script e trabalhador, ou dois trabalhadores, nunca limpam a mesma coisa ao mesmo tempo.
 */
import type { Pool, PoolClient } from 'pg';
import { describeErrorForLog } from '../lib/safe-error.js';

export const RETENTION_FUNCTIONS = [
  'purge_fare_quotes', // 30 dias
  'purge_google_challenges', // 1 dia
  'purge_idempotency_keys', // 24 horas
  'purge_trip_location_points', // 90 dias
  'anonymize_old_trip_addresses', // `privacy_retention_settings` (5 anos)
  'purge_identity_leftovers', // 2 a 180 dias, por tabela (0063)
] as const;
export type RetentionFunction = (typeof RETENTION_FUNCTIONS)[number];

export interface RetentionSweepLog {
  info(obj: Record<string, unknown>): void;
  warn(obj: Record<string, unknown>): void;
}

export interface RetentionSweepDeps {
  readonly pool: Pool;
  readonly log: RetentionSweepLog;
}

/** Linhas afetadas; `skipped` = outra execução segurava a trava; `failed` = erro, já registrado. */
export type RetentionOutcome = number | 'skipped' | 'failed';
export type RetentionSweepReport = Record<RetentionFunction, RetentionOutcome>;

const BATCH = 5_000;
/** Passou disso (50 milhões de linhas num dia), é laço sem fim, não limpeza. */
const MAX_ROUNDS = 10_000;

async function drain(client: PoolClient, fn: RetentionFunction, batch: number): Promise<number | 'skipped'> {
  const key = `vuumbora:${fn}`;
  const lock = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [key]);
  if (!lock.rows[0]?.ok) return 'skipped';
  try {
    let total = 0;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      // `fn` vem só da lista fechada acima, nunca de fora.
      const n = Number((await client.query<{ n: number }>(`SELECT ${fn}($1) AS n`, [batch])).rows[0]?.n ?? 0);
      if (n === 0) return total;
      total += n;
    }
    throw new Error('retention_max_rounds');
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key]);
  }
}

export async function runRetentionSweep(deps: RetentionSweepDeps, options: { readonly batch?: number } = {}): Promise<RetentionSweepReport> {
  const startedAt = Date.now();
  const report = {} as RetentionSweepReport;
  for (const fn of RETENTION_FUNCTIONS) {
    let client: PoolClient | undefined;
    let broken = false;
    try {
      client = await deps.pool.connect();
      report[fn] = await drain(client, fn, options.batch ?? BATCH);
    } catch (err) {
      broken = true;
      report[fn] = 'failed';
      deps.log.warn({ event: 'retention_failed', fn, ...describeErrorForLog(err) });
    } finally {
      // Depois de erro a conexão é descartada: se o destravamento também falhou, a trava morre com ela.
      client?.release(broken);
    }
  }
  deps.log.info({ event: 'retention_swept', ...report, ms: Date.now() - startedAt });
  return report;
}

const DAY_MS = 24 * 60 * 60 * 1_000;

/** Milissegundos até a próxima `hourUtc` cheia, sempre no futuro. */
export function msUntilHourUtc(hourUtc: number, now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc);
  const diff = next - now.getTime();
  return diff > 0 ? diff : diff + DAY_MS;
}

/** Roda `task` todo dia em `hourUtc`. Devolve como parar. Falha dentro de `task` é problema de quem a escreveu. */
export function scheduleDaily(hourUtc: number, task: () => void): () => void {
  let timer: NodeJS.Timeout;
  const arm = (): void => {
    timer = setTimeout(() => {
      task();
      arm();
    }, msUntilHourUtc(hourUtc, new Date()));
  };
  arm();
  return () => clearTimeout(timer);
}
