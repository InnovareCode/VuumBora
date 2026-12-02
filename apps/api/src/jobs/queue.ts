/**
 * Fila de trabalhos no Postgres (N11, `docs/plano-m5.md` §3.2/§10). `enqueueJob`
 * nasce na MESMA transação que muda a corrida — o índice único parcial da 0038
 * (`jobs_one_free_pending_per_trip_kind`, `UNIQUE (kind, trip_id) WHERE status = 'pending'
 * AND locked_at IS NULL`) garante que nunca há dois trabalhos do mesmo tipo LIVRES
 * (não reivindicados) pendentes para a mesma corrida.
 *
 * `claimAndRun` é o coração da invariante "dois trabalhadores nunca executam o
 * mesmo trabalho": reivindica e PROCESSA um trabalho dentro da MESMA transação,
 * com `SELECT ... FOR UPDATE SKIP LOCKED`. O lock de linha do Postgres é o que
 * decide — não há "status running" nem "dono" em memória para dar dessincronia
 * entre processos; dois processos reais, duas conexões reais, mesmo mecanismo que
 * I1/I2 usam para a oferta de corrida (§3.1). Se o processo cair no meio, a
 * transação nunca comita, a conexão morre, o Postgres libera o lock e a linha
 * continua `pending` — outro trabalhador (ou o mesmo, depois de reiniciar) a pega.
 *
 * **Bug real corrigido na 0038:** enquanto um trabalho está rodando, a linha dele
 * continua `status = 'pending'` (só `locked_at` muda, via `UPDATE` logo após a
 * reivindicação) — ANTES da 0038, isso fazia o índice tratar "pendente esperando"
 * e "pendente em execução" como a MESMA coisa, e um handler que reagenda o PRÓPRIO
 * tipo/corrida (ex.: `dispatch-job.ts` sem candidato) colidia com si mesmo e o
 * reagendamento era descartado em silêncio (`DO NOTHING`)/sobrescrito depois pelo
 * `UPDATE ... status = 'done' WHERE id = $1` de `claimAndRun` (`DO UPDATE` teria o
 * MESMO efeito — mesma linha, mesmo `id`). `locked_at IS NULL` no índice exclui a
 * linha em voo do universo do conflito: o reagendamento cria uma linha NOVA, livre,
 * que sobrevive ao `done` da original.
 */
import type { Pool, PoolClient } from 'pg';
import { publishEvent } from './event-bus.js';
import type { ClaimedJob, EnqueueJobInput, JobHandler, JobKind } from './types.js';

export const JOBS_CHANNEL = 'vuumbora_jobs';

export interface EnqueueResult {
  /** `null` quando já havia um trabalho pendente do mesmo tipo/corrida (não é erro: I* faz a vez). */
  readonly id: string | null;
}

export async function enqueueJob(client: PoolClient, input: EnqueueJobInput): Promise<EnqueueResult> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO jobs (kind, trip_id, payload, run_at)
     VALUES ($1, $2, $3::jsonb, COALESCE($4, now()))
     ON CONFLICT (kind, trip_id) WHERE status = 'pending' AND locked_at IS NULL DO NOTHING
     RETURNING id`,
    [input.kind, input.tripId ?? null, JSON.stringify(input.payload ?? {}), input.runAt ?? null],
  );
  const id = result.rows[0]?.id ?? null;
  if (id) {
    // Fica pendente até o COMMIT desta transação (N12): o trabalhador nunca acorda antes da verdade.
    await publishEvent(client, JOBS_CHANNEL);
  }
  return { id };
}

/**
 * Igual a `enqueueJob`, mas SUBSTITUI o trabalho pendente LIVRE do mesmo tipo/corrida em vez de desistir
 * (`ON CONFLICT ... DO UPDATE`, não `DO NOTHING`). Criado para C5 (`dispatch/**`): `expire_offer` tem
 * exatamente UM trabalho pendente livre por corrida no índice (`jobs_one_free_pending_per_trip_kind`, 0038),
 * mas cada OFERTA nova precisa do PRÓPRIO prazo — sem isto, a 2ª oferta da mesma corrida (depois de uma
 * recusa) nunca ganharia `expire_offer`: o `enqueueJob` comum veria o trabalho da 1ª oferta ainda pendente
 * (agendado para o prazo JÁ CONSUMIDO/irrelevante) e não encaixaria o novo, e a oferta B nunca expiraria
 * sozinha. Reagenda o MESMO trabalho (`attempts`/`last_error` zerados: é um prazo novo, não uma retentativa
 * da entrega anterior) e publica `NOTIFY` de novo (N12: o novo `run_at` pode ser antes do que o worker já
 * tinha em memória).
 *
 * `locked_at IS NULL` no predicado do `ON CONFLICT` (0038) é o que impede este `DO UPDATE` de pegar a linha
 * que está EM EXECUÇÃO (mesmo tipo/corrida, chamando isto de dentro do próprio handler): se pegasse a
 * mesma linha em voo, `claimAndRun` a marcaria `done` pelo `id` capturado na reivindicação ao terminar,
 * apagando o reagendamento — por isso o conflito só pode alvejar uma linha LIVRE; se não houver nenhuma,
 * o `INSERT` cria uma nova, que convive com a em execução até esta virar `done`.
 */
export async function enqueueOrRescheduleJob(client: PoolClient, input: EnqueueJobInput): Promise<EnqueueResult> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO jobs (kind, trip_id, payload, run_at)
     VALUES ($1, $2, $3::jsonb, COALESCE($4, now()))
     ON CONFLICT (kind, trip_id) WHERE status = 'pending' AND locked_at IS NULL
     DO UPDATE SET payload = EXCLUDED.payload, run_at = EXCLUDED.run_at, attempts = 0, last_error = NULL
     RETURNING id`,
    [input.kind, input.tripId ?? null, JSON.stringify(input.payload ?? {}), input.runAt ?? null],
  );
  const id = result.rows[0]?.id ?? null;
  if (id) await publishEvent(client, JOBS_CHANNEL);
  return { id };
}

interface ClaimRow {
  id: string;
  kind: JobKind;
  trip_id: string | null;
  payload: Record<string, unknown>;
  attempts: number;
}

export const DEFAULT_MAX_ATTEMPTS = 8;
const BASE_BACKOFF_SECONDS = 2;
const MAX_BACKOFF_SECONDS = 300;

/** Recuo exponencial com um pouco de jitter — espalha a reentrega, não sincroniza todo mundo no mesmo segundo. */
function backoffSeconds(attempts: number): number {
  const exp = BASE_BACKOFF_SECONDS * 2 ** attempts;
  const jitter = Math.random() * BASE_BACKOFF_SECONDS;
  return Math.min(exp + jitter, MAX_BACKOFF_SECONDS);
}

export type ClaimOutcome = 'worked' | 'idle';

export interface ClaimAndRunOptions {
  readonly maxAttempts?: number;
}

/**
 * Pega e processa UM trabalho pendente e vencido. Devolve `'idle'` sem tocar nada
 * se não havia nenhum (inclusive quando só existiam trabalhos travados por OUTRO
 * trabalhador — `SKIP LOCKED` os ignora silenciosamente, de propósito).
 */
export async function claimAndRun(
  pool: Pool,
  handlerFor: (kind: JobKind) => JobHandler | undefined,
  options: ClaimAndRunOptions = {},
): Promise<ClaimOutcome> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<ClaimRow>(
      `SELECT id, kind, trip_id, payload, attempts
       FROM jobs
       WHERE status = 'pending' AND run_at <= now()
       ORDER BY run_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
    );
    const row = rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return 'idle';
    }
    await client.query(`UPDATE jobs SET locked_at = now() WHERE id = $1`, [row.id]);
    const job: ClaimedJob = { id: row.id, kind: row.kind, tripId: row.trip_id, payload: row.payload, attempts: row.attempts };

    try {
      const handler = handlerFor(row.kind);
      if (!handler) {
        throw new Error(`sem handler registrado para o trabalho "${row.kind}"`);
      }
      await handler(job, client);
      await client.query(`UPDATE jobs SET status = 'done', locked_at = NULL WHERE id = $1`, [row.id]);
      await client.query('COMMIT');
    } catch (err) {
      // Nunca propaga o erro original com contexto do handler sem antes decidir reentrega/falha — mas também
      // nunca silencia: last_error registra a causa para quem opera a fila.
      const message = err instanceof Error ? err.message : String(err);
      const nextAttempts = row.attempts + 1;
      const exhausted = nextAttempts >= maxAttempts;
      await client.query(
        `UPDATE jobs
         SET attempts = $2,
             last_error = $3,
             locked_at = NULL,
             status = $4,
             run_at = CASE WHEN $4 = 'pending' THEN now() + ($5::double precision * interval '1 second') ELSE run_at END
         WHERE id = $1`,
        [row.id, nextAttempts, message, exhausted ? 'failed' : 'pending', backoffSeconds(nextAttempts)],
      );
      await client.query('COMMIT');
      console.error(
        `[jobs] trabalho ${row.id} (${row.kind}) falhou na tentativa ${nextAttempts}/${maxAttempts}` +
          `${exhausted ? ' — esgotado, marcado failed' : ' — reagendado'}: ${message}`,
      );
    }
    return 'worked';
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
