/**
 * Tipos da fila de trabalhos (N11, `docs/plano-m5.md` §3.2 e §10). `JobKind` espelha
 * o CHECK `jobs_kind_valid` da migração 0027 — nenhum valor aqui vale se o banco não
 * aceitar; quando C4 (`trips/**`) e C5 (`dispatch/**`) precisarem de um tipo novo, a
 * migração E este tipo mudam juntos.
 */
import type { PoolClient } from 'pg';

export type JobKind = 'dispatch' | 'expire_offer' | 'search_timeout';

export interface ClaimedJob {
  readonly id: string;
  readonly kind: JobKind;
  readonly tripId: string | null;
  readonly payload: Record<string, unknown>;
  /** Quantas tentativas ANTERIORES já falharam (0 na primeira execução). */
  readonly attempts: number;
}

/**
 * Quem trata o trabalho. Roda DENTRO da transação que o reivindicou (o `client`
 * recebido) — se o handler fizer mais mudanças de banco, elas fazem parte do mesmo
 * COMMIT que marca o trabalho como feito (ou do mesmo ROLLBACK, se o handler lançar).
 */
export type JobHandler = (job: ClaimedJob, client: PoolClient) => Promise<void>;

export interface EnqueueJobInput {
  readonly kind: JobKind;
  /** `null`/omitido para trabalho sem corrida associada (ex.: manutenção). */
  readonly tripId?: string | null;
  readonly payload?: Record<string, unknown>;
  /** Quando executar; padrão agora. Usado para `expire_offer`/retentativa com atraso. */
  readonly runAt?: Date;
}
