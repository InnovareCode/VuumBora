/**
 * Camada de dados da fase L4 — execução da eliminação pelo painel (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §B2/§B6/§B9, LG1-LG3). Além de `privacy-request-repository.ts` (pedido/trilha) e `identity-repository.ts`
 * (`deleteAccountRow`, conta), este arquivo só cuida de candidatura (`driver_applications`) e lista de espera
 * (`waitlist_signups`) — a lógica de `scripts/delete-driver-application.mjs`/`delete-waitlist.mjs`, trazida
 * para o serviço (migração 0056 concede o DELETE que a 0017 havia reservado só ao operador).
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export type DeletionOutcome = 'account_deleted' | 'application_deleted' | 'waitlist_deleted';

export interface LastDeletionAudit {
  readonly idempotencyKey: string | null;
  readonly outcome: DeletionOutcome;
}

/**
 * Mesmo molde de `risk-case-repository.ts#lastResolveAudit`: lê a última execução registrada em
 * `admin_audit_log` para ESTE pedido — a exclusão é irreversível e de mão única (não há "conteúdo" de
 * negócio que legitimamente mude entre duas chamadas), então o serviço decide replay/conflito só pela
 * `Idempotency-Key`, nunca reexecutando a eliminação.
 */
export async function lastDeletionAudit(db: Queryable, requestId: string): Promise<LastDeletionAudit | null> {
  const result = await db.query<{ key: string | null; outcome: string }>(
    `SELECT after ->> 'idempotencyKey' AS key, after ->> 'outcome' AS outcome
       FROM admin_audit_log
      WHERE target_type = 'privacy_request' AND target_id = $1 AND action = 'privacy_request.deletion_executed'
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [requestId],
  );
  const row = result.rows[0];
  return row ? { idempotencyKey: row.key, outcome: row.outcome as DeletionOutcome } : null;
}

/**
 * `drivers.application_id` é `NOT NULL REFERENCES driver_applications (id)` SEM `ON DELETE` (migração 0024):
 * apagar uma candidatura já vinculada a um motorista violaria a integridade referencial (23503). Checar
 * ANTES evita que esse erro vire 503 — quem precisa SAIR é a CONTA (via `delete_account()`), não a
 * candidatura que a originou; o serviço devolve 409 `driver_already_linked` neste caso.
 */
export async function isDriverApplicationLinkedToDriver(db: Queryable, applicationId: string): Promise<boolean> {
  const result = await db.query<{ exists: boolean }>(`SELECT EXISTS(SELECT 1 FROM drivers WHERE application_id = $1) AS exists`, [applicationId]);
  return result.rows[0]!.exists;
}

/** Mesma operação de `scripts/delete-driver-application.mjs` (apaga a linha inteira, não só o e-mail).
 * Idempotente: 0 linhas afetadas (já apagada) não é erro — o chamador decide o que fazer com a contagem. */
export async function deleteDriverApplication(client: PoolClient, id: string): Promise<number> {
  const result = await client.query(`DELETE FROM driver_applications WHERE id = $1`, [id]);
  return result.rowCount ?? 0;
}

/** Mesma operação de `scripts/delete-waitlist.mjs`. Idempotente, mesma razão de `deleteDriverApplication`. */
export async function deleteWaitlistSignup(client: PoolClient, id: string): Promise<number> {
  const result = await client.query(`DELETE FROM waitlist_signups WHERE id = $1`, [id]);
  return result.rowCount ?? 0;
}
