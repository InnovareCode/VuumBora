/**
 * Camada de dados do bloqueio/desbloqueio de passageiro (A-BLOQ) sobre `accounts` (migração 0048). SQL
 * parametrizado só; a regra mora em `services/passenger-moderation-service.ts`.
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export interface PassengerAccountStateRow {
  readonly status: 'active' | 'blocked' | 'deleted';
  readonly email: string;
  readonly blockedAt: Date | null;
  readonly unblockedAt: Date | null;
}

/** Trava a linha até o fim da transação. `null` se o id não existir OU não for conta de PASSAGEIRO (nunca opera sobre motorista por esta porta). */
export async function lockPassengerAccount(client: PoolClient, passengerId: string): Promise<PassengerAccountStateRow | null> {
  const result = await client.query<{ status: PassengerAccountStateRow['status']; email: string; blocked_at: Date | null; unblocked_at: Date | null }>(
    `SELECT status, email, blocked_at, unblocked_at FROM accounts WHERE id = $1 AND account_type = 'passenger' FOR UPDATE`,
    [passengerId],
  );
  const row = result.rows[0];
  return row ? { status: row.status, email: row.email, blockedAt: row.blocked_at, unblockedAt: row.unblocked_at } : null;
}

/** O administrador é a MESMA pessoa (mesmo e-mail normalizado) do passageiro? Conflito de interesse, mesma ideia de `document-review-repository.ts#isSameEmail`. */
export async function isSamePassengerEmail(db: Queryable, adminId: string, passengerEmail: string): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM admin_users WHERE id = $1 AND lower(btrim(email)) = $2`, [adminId, passengerEmail]);
  return (result.rowCount ?? 0) > 0;
}

export async function blockPassengerAccount(client: PoolClient, passengerId: string, adminId: string, reason: string): Promise<Date> {
  const result = await client.query<{ blocked_at: Date }>(
    `UPDATE accounts SET status = 'blocked', blocked_at = now(), blocked_by = $2, block_reason = $3, unblocked_at = NULL, unblocked_by = NULL
      WHERE id = $1 RETURNING blocked_at`,
    [passengerId, adminId, reason],
  );
  return result.rows[0]!.blocked_at;
}

export async function unblockPassengerAccount(client: PoolClient, passengerId: string, adminId: string): Promise<Date> {
  const result = await client.query<{ unblocked_at: Date }>(
    `UPDATE accounts SET status = 'active', unblocked_at = now(), unblocked_by = $2 WHERE id = $1 AND status = 'blocked' RETURNING unblocked_at`,
    [passengerId, adminId],
  );
  return result.rows[0]!.unblocked_at;
}

/**
 * Mata TODAS as sessões (famílias de refresh token) do passageiro na hora do bloqueio — sem isto, o
 * `status <> 'active'` só pegaria no PRÓXIMO refresh (a query de `refresh-cookie`/`rotateRefreshToken` já
 * exige `a.status = 'active'`); explícito aqui deixa o instante do corte visível na linha (`revoked_at`),
 * mesma ideia de `delete_account()` (0022) revogando mesmo sabendo que o JOIN já cobriria implicitamente.
 * `account_inactive` é o motivo RESERVADO para isto desde a 0022 (`rtf_reason_valid`), nunca usado até aqui.
 */
export async function revokeSessionsForBlock(client: PoolClient, passengerId: string): Promise<void> {
  await client.query(
    `UPDATE refresh_token_families SET revoked_at = now(), revoke_reason = 'account_inactive' WHERE account_id = $1 AND revoked_at IS NULL`,
    [passengerId],
  );
}
