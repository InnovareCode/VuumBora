/** Sinal de vida (docs/contrato-admin-backup.md §Tabelas, `backup_service`). */
import type { Pool } from 'pg';
import { pool } from './db.js';
import { documentsAvailable } from './documents.js';
import type { ServiceKeyPair } from './sealed-box.js';

/** Grava a identidade (pública + keyId) na linha singleton. Chamado no boot, e de novo a cada sinal de vida (idempotente: sempre o mesmo valor, a não ser que o arquivo da chave tenha sido trocado). */
export async function publishIdentity(identity: ServiceKeyPair & { keyId: string }, db: Pick<Pool, 'query'> = pool): Promise<void> {
  await db.query('UPDATE backup_service SET public_key = $1, key_id = $2 WHERE id = 1', [identity.publicKey.toString('base64url'), identity.keyId]);
}

export async function sendHeartbeat(opts: { version: string; documentsDir: string | null; legacyActive: boolean; db?: Pick<Pool, 'query'> }): Promise<void> {
  const db = opts.db ?? pool;
  const available = await documentsAvailable(opts.documentsDir);
  await db.query('UPDATE backup_service SET heartbeat_at = now(), version = $1, documents_available = $2, legacy_active = $3 WHERE id = 1', [opts.version, available, opts.legacyActive]);
}
