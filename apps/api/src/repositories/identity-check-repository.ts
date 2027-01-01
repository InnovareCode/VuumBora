/** SQL da selfie de conferência (`driver_identity_checks`, migração 0065). */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export type IdentityCheckReason = 'periodic' | 'passenger_report';
export type IdentityCheckDecision = 'match' | 'unclear' | 'different_person';
export type IdentityCheckStatus = 'requested' | 'submitted' | IdentityCheckDecision | 'withdrawn';

export interface IdentityCheckRow {
  readonly id: string;
  readonly driver_id: string;
  readonly reason: IdentityCheckReason;
  readonly status: IdentityCheckStatus;
  readonly trip_id: string | null;
  readonly storage_key: string | null;
  readonly size_bytes: number | null;
  readonly sha256: string | null;
}

const COLUMNS = 'id, driver_id, reason, status, trip_id, storage_key, size_bytes, sha256';

/** Um pedido aberto por motorista. O aviso do passageiro promove o de rotina que já estava aberto. */
export async function openCheck(db: Queryable, driverId: string, reason: IdentityCheckReason, tripId: string | null = null): Promise<void> {
  await db.query(
    `INSERT INTO driver_identity_checks (driver_id, reason, trip_id) VALUES ($1, $2, $3)
     ON CONFLICT (driver_id) WHERE status = 'requested' DO UPDATE SET reason = EXCLUDED.reason, trip_id = EXCLUDED.trip_id
       WHERE EXCLUDED.reason = 'passenger_report' AND driver_identity_checks.reason = 'periodic'`,
    [driverId, reason, tripId],
  );
}

export async function findOpenCheck(db: Queryable, driverId: string, lock = false): Promise<IdentityCheckRow | null> {
  const result = await db.query<IdentityCheckRow>(
    `SELECT ${COLUMNS} FROM driver_identity_checks WHERE driver_id = $1 AND status = 'requested'${lock ? ' FOR UPDATE' : ''}`,
    [driverId],
  );
  return result.rows[0] ?? null;
}

/**
 * Passou do prazo da selfie de rotina? Conta a última selfie enviada (em análise ou confirmada) e a própria foto aprovada,
 * que também foi tirada na hora: quem acabou de ser aprovado não repete a câmera no mesmo dia.
 */
export async function isPeriodicCheckDue(db: Queryable, driverId: string): Promise<boolean> {
  const result = await db.query<{ due: boolean }>(
    `SELECT s.selfie_check_interval_days > 0
            AND NOT EXISTS (SELECT 1 FROM driver_identity_checks c
                             WHERE c.driver_id = d.account_id AND c.status IN ('submitted', 'match')
                               AND c.submitted_at > now() - make_interval(days => s.selfie_check_interval_days))
            AND NOT EXISTS (SELECT 1 FROM driver_documents p
                             WHERE p.driver_id = d.account_id AND p.type_code = 'profile_photo' AND p.status = 'approved'
                               AND p.submitted_at > now() - make_interval(days => s.selfie_check_interval_days)
                               AND NOT EXISTS (SELECT 1 FROM driver_identity_checks x
                                                WHERE x.driver_id = d.account_id AND x.status = 'different_person' AND x.submitted_at > p.submitted_at))
            AS due
       FROM drivers d JOIN driver_settings s ON s.city_code = d.city_code WHERE d.account_id = $1`,
    [driverId],
  );
  return result.rows[0]?.due ?? false;
}

/** A foto do motorista em relação a ficar online: aprovada, em análise ou faltando. */
export async function profilePhotoState(db: Queryable, driverId: string): Promise<'approved' | 'submitted' | 'missing'> {
  const result = await db.query<{ status: 'approved' | 'submitted' }>(
    `SELECT status FROM driver_documents WHERE driver_id = $1 AND type_code = 'profile_photo' AND status IN ('approved', 'submitted')
      ORDER BY status = 'approved' DESC LIMIT 1`,
    [driverId],
  );
  return result.rows[0]?.status ?? 'missing';
}

export async function setCheckUpload(db: Queryable, id: string, file: { readonly storageKey: string; readonly sizeBytes: number; readonly sha256: string }): Promise<void> {
  await db.query(`UPDATE driver_identity_checks SET storage_key = $2, size_bytes = $3, sha256 = $4 WHERE id = $1 AND status = 'requested'`, [
    id, file.storageKey, file.sizeBytes, file.sha256,
  ]);
}

export async function findCheck(db: Queryable, id: string, lock = false): Promise<IdentityCheckRow | null> {
  const result = await db.query<IdentityCheckRow>(`SELECT ${COLUMNS} FROM driver_identity_checks WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
  return result.rows[0] ?? null;
}

/** Só o envio que acabou de ser conferido: uma URL nova pedida no meio troca a chave e invalida esta confirmação. */
export async function markCheckSubmitted(db: Queryable, id: string, storageKey: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE driver_identity_checks SET status = 'submitted', submitted_at = now() WHERE id = $1 AND status = 'requested' AND storage_key = $2`,
    [id, storageKey],
  );
  return result.rowCount === 1;
}

export interface IdentityCheckQueueRow {
  readonly id: string;
  readonly driver_id: string;
  readonly full_name: string;
  readonly reason: IdentityCheckReason;
  readonly submitted_at: Date;
}

export async function listSubmittedChecks(db: Queryable, limit: number): Promise<readonly IdentityCheckQueueRow[]> {
  const result = await db.query<IdentityCheckQueueRow>(
    `SELECT c.id, c.driver_id, a.full_name, c.reason, c.submitted_at
       FROM driver_identity_checks c JOIN accounts a ON a.id = c.driver_id
      WHERE c.status = 'submitted' ORDER BY c.reason = 'passenger_report' DESC, c.submitted_at, c.id LIMIT $1`,
    [limit],
  );
  return result.rows;
}

export async function approvedPhotoKey(db: Queryable, driverId: string): Promise<string | null> {
  const result = await db.query<{ storage_key: string }>(
    `SELECT storage_key FROM driver_documents WHERE driver_id = $1 AND type_code = 'profile_photo' AND status = 'approved'`,
    [driverId],
  );
  return result.rows[0]?.storage_key ?? null;
}

export async function decideCheck(db: Queryable, id: string, decision: IdentityCheckDecision, adminId: string): Promise<void> {
  await db.query(`UPDATE driver_identity_checks SET status = $2, decided_at = now(), decided_by = $3 WHERE id = $1 AND status = 'submitted'`, [id, decision, adminId]);
}

/** Selfies cujo arquivo já cumpriu a função. A de "outra pessoa" fica 180 dias, como prova da suspensão. */
export async function listDisposableSelfies(db: Queryable, limit: number): Promise<readonly { readonly id: string; readonly storage_key: string }[]> {
  const result = await db.query<{ id: string; storage_key: string }>(
    `SELECT id, storage_key FROM driver_identity_checks
      WHERE storage_key IS NOT NULL
        AND (status IN ('match', 'unclear', 'withdrawn') OR (status = 'different_person' AND decided_at < now() - interval '180 days'))
      LIMIT $1`,
    [limit],
  );
  return result.rows;
}

/** Foto de conta excluída. Janela de 7 dias: a linha não guarda que o arquivo já saiu, e apagar de novo não é erro. */
export async function listWithdrawnPhotoKeys(db: Queryable): Promise<readonly string[]> {
  const result = await db.query<{ storage_key: string }>(
    `SELECT storage_key FROM driver_documents
      WHERE type_code = 'profile_photo' AND status = 'withdrawn' AND status_changed_at > now() - interval '7 days'`,
  );
  return result.rows.map((row) => row.storage_key);
}

/** Este passageiro já avisou sobre este motorista em outra corrida dos últimos 30 dias? */
export async function hasRecentReport(db: Queryable, passengerId: string, driverId: string): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM trip_safety_alerts a JOIN trips t ON t.id = a.trip_id
      WHERE a.kind = 'driver_mismatch' AND a.raised_by_id = $1 AND t.driver_id = $2 AND a.created_at > now() - interval '30 days' LIMIT 1`,
    [passengerId, driverId],
  );
  return result.rowCount === 1;
}

export async function forgetSelfieFile(db: Queryable, id: string, storageKey: string): Promise<void> {
  await db.query(`UPDATE driver_identity_checks SET storage_key = NULL, size_bytes = NULL, sha256 = NULL WHERE id = $1 AND storage_key = $2`, [id, storageKey]);
}
