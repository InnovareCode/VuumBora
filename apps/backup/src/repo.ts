/** Acesso a dados (camada de baixo) das tabelas `backup_runs`/`backup_requests`/`backup_files`. Sem regra de negócio aqui — só leitura/escrita. */
import type { Pool, PoolClient } from 'pg';
import { pool } from './db.js';

export type RunKind = 'copy' | 'verify';
export type RunTrigger = 'scheduled' | 'manual' | 'legacy';
export type RunStatus = 'running' | 'success' | 'failed';

export type RunRow = {
  id: string;
  kind: RunKind;
  trigger: RunTrigger;
  status: RunStatus;
  started_at: Date;
  finished_at: Date | null;
  size_bytes: string | null;
  tables_count: number | null;
  documents_count: number | null;
  file_name: string | null;
  key_fingerprint: string | null;
  error_code: string | null;
  error_detail: string | null;
};

export async function createRun(kind: RunKind, trigger: RunTrigger, db: Pick<Pool, 'query'> = pool): Promise<RunRow> {
  const { rows } = await db.query<RunRow>(`INSERT INTO backup_runs (kind, trigger, status, started_at) VALUES ($1, $2, 'running', now()) RETURNING *`, [kind, trigger]);
  return rows[0]!;
}

export async function finishRunSuccess(
  id: string,
  fields: { sizeBytes?: number; tablesCount?: number; documentsCount?: number; fileName?: string; keyFingerprint?: string },
  db: Pick<Pool, 'query'> = pool,
): Promise<void> {
  await db.query(
    `UPDATE backup_runs SET status = 'success', finished_at = now(), size_bytes = $2, tables_count = $3, documents_count = $4, file_name = $5, key_fingerprint = $6 WHERE id = $1`,
    [id, fields.sizeBytes ?? null, fields.tablesCount ?? null, fields.documentsCount ?? null, fields.fileName ?? null, fields.keyFingerprint ?? null],
  );
}

export async function finishRunFailure(id: string, errorCode: string, errorDetail: string, db: Pick<Pool, 'query'> = pool): Promise<void> {
  await db.query(`UPDATE backup_runs SET status = 'failed', finished_at = now(), error_code = $2, error_detail = $3 WHERE id = $1`, [id, errorCode, errorDetail.slice(0, 300)]);
}

/** Última tentativa (sucesso OU falha) de um `kind`+`trigger` — para `isNewCopyDue`/`isLegacyDue` não repetirem na mesma janela. */
export async function lastAttemptAt(kind: RunKind, trigger: RunTrigger, db: Pick<Pool, 'query'> = pool): Promise<Date | null> {
  const { rows } = await db.query<{ started_at: Date }>(`SELECT started_at FROM backup_runs WHERE kind = $1 AND trigger = $2 ORDER BY started_at DESC LIMIT 1`, [kind, trigger]);
  return rows[0]?.started_at ?? null;
}

/** Última verificação, de qualquer `trigger` (a janela de 7 dias do contrato não distingue automática de manual). */
export async function lastVerifyAt(db: Pick<Pool, 'query'> = pool): Promise<Date | null> {
  const { rows } = await db.query<{ started_at: Date }>(`SELECT started_at FROM backup_runs WHERE kind = 'verify' ORDER BY started_at DESC LIMIT 1`);
  return rows[0]?.started_at ?? null;
}

export type RequestKind = 'run' | 'verify' | 'test_connection' | 'connect' | 'disconnect' | 'refresh_files';
export type RequestRow = {
  id: string;
  kind: RequestKind;
  payload_sealed: string | null;
  file_id: string | null;
  status: 'queued' | 'running' | 'done' | 'failed';
  error_code: string | null;
  result: Record<string, unknown> | null;
  requested_by: string;
  requested_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
};

/** Reivindica UM pedido em fila, atômico (outro processo nunca pega o mesmo). `null` se não há nenhum. */
export async function claimNextRequest(client: Pick<PoolClient, 'query'> = pool): Promise<RequestRow | null> {
  const { rows } = await client.query<RequestRow>(
    `UPDATE backup_requests SET status = 'running', started_at = now()
      WHERE id = (SELECT id FROM backup_requests WHERE status = 'queued' ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING *`,
  );
  return rows[0] ?? null;
}

export async function finishRequestDone(id: string, result: Record<string, unknown>, db: Pick<Pool, 'query'> = pool): Promise<void> {
  await db.query(`UPDATE backup_requests SET status = 'done', result = $2, finished_at = now() WHERE id = $1`, [id, result]);
}

export async function finishRequestFailed(id: string, errorCode: string, result: Record<string, unknown>, db: Pick<Pool, 'query'> = pool): Promise<void> {
  await db.query(`UPDATE backup_requests SET status = 'failed', error_code = $2, result = $3, finished_at = now() WHERE id = $1`, [id, errorCode, result]);
}

export async function upsertBackupFile(fields: { driveId: string; name: string; createdAt: Date; sizeBytes: number | null; keyFingerprint: string | null }, db: Pick<Pool, 'query'> = pool): Promise<void> {
  await db.query(
    `INSERT INTO backup_files (drive_id, name, created_at, size_bytes, key_fingerprint) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (drive_id) DO UPDATE SET name = EXCLUDED.name, size_bytes = EXCLUDED.size_bytes,
             key_fingerprint = COALESCE(EXCLUDED.key_fingerprint, backup_files.key_fingerprint)`,
    [fields.driveId, fields.name, fields.createdAt, fields.sizeBytes, fields.keyFingerprint],
  );
}

export async function listBackupFiles(db: Pick<Pool, 'query'> = pool): Promise<Array<{ drive_id: string; created_at: Date }>> {
  const { rows } = await db.query<{ drive_id: string; created_at: Date }>(`SELECT drive_id, created_at FROM backup_files ORDER BY created_at DESC`);
  return rows;
}

export async function deleteBackupFilesByDriveId(driveIds: string[], db: Pick<Pool, 'query'> = pool): Promise<void> {
  if (driveIds.length === 0) return;
  await db.query(`DELETE FROM backup_files WHERE drive_id = ANY($1::text[])`, [driveIds]);
}

/** Depois de relistar o Drive inteiro: tira do catálogo o que já não existe lá (apagado à mão pelo dono). */
export async function pruneBackupFilesExcept(driveIds: string[], db: Pick<Pool, 'query'> = pool): Promise<void> {
  await db.query(`DELETE FROM backup_files WHERE NOT (drive_id = ANY($1::text[]))`, [driveIds]);
}

export async function setGoogleConnection(
  fields: { email: string; refreshTokenSealed: string; folderId: string; status: 'connected' },
  db: Pick<Pool, 'query'> = pool,
): Promise<void> {
  await db.query(`UPDATE backup_google_connection SET email = $1, refresh_token_sealed = $2, folder_id = $3, connected_at = now(), status = $4 WHERE id = 1`, [
    fields.email,
    fields.refreshTokenSealed,
    fields.folderId,
    fields.status,
  ]);
}

export async function clearGoogleConnection(status: 'disconnected' | 'revoked', db: Pick<Pool, 'query'> = pool): Promise<void> {
  await db.query(`UPDATE backup_google_connection SET refresh_token_sealed = NULL, folder_id = NULL, connected_at = NULL, status = $1 WHERE id = 1`, [status]);
}
