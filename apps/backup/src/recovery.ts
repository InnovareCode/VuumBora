/**
 * Recuperação no boot (docs/contrato-admin-backup.md, "reinício no meio não deixa pedido preso nem
 * faz cópia dupla no dia"). Este processo acabou de subir: qualquer linha `running` em
 * `backup_requests`/`backup_runs` é, por definição, de um processo anterior que caiu — não há como
 * ser deste, que ainda não fez nada. Marca como falha, sem tentar adivinhar onde parou.
 */
import type { Pool } from 'pg';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pool } from './db.js';
import { logger } from './logger.js';

const INTERRUPTED_NOTE = 'interrompido por reinício do serviço de backup';

export async function recoverOnBoot(db: Pick<Pool, 'query'> = pool): Promise<{ requests: number; runs: number }> {
  const requests = await db.query(
    `UPDATE backup_requests
        SET status = 'failed', error_code = 'unknown', result = jsonb_build_object('note', $1::text), finished_at = now()
      WHERE status = 'running'`,
    [INTERRUPTED_NOTE],
  );
  const runs = await db.query(
    `UPDATE backup_runs
        SET status = 'failed', error_code = 'unknown', error_detail = $1::text, finished_at = now()
      WHERE status = 'running'`,
    [INTERRUPTED_NOTE],
  );
  const result = { requests: requests.rowCount ?? 0, runs: runs.rowCount ?? 0 };
  if (result.requests > 0 || result.runs > 0) logger.warn('recovery.interrupted_rows_recovered', result);
  return result;
}

/**
 * `copy-pipeline.ts`/`verify-pipeline.ts` criam uma pasta de trabalho em `os.tmpdir()` (prefixo
 * `vuumbora-backup-`/`vuumbora-verify-`) e a apagam no `finally` — mas um processo morto (OOM, `kill
 * -9`, queda de energia) nunca chega lá: o dump do banco em texto puro (ou o pacote `.vbk` decifrado)
 * fica para trás, no disco, até alguém notar. Mesmo raciocínio de `recoverOnBoot` acima: este processo
 * acabou de nascer, então qualquer pasta com esse prefixo é de um processo anterior que caiu — nunca
 * deste, que ainda não fez nada. Devolve quantas pastas apagou (só para log).
 */
export async function cleanupStaleScratchDirs(tmpDir: string = os.tmpdir()): Promise<number> {
  let entries: string[];
  try {
    entries = await fs.readdir(tmpDir);
  } catch (error) {
    logger.warn('recovery.scratch_readdir_failed', { message: (error as Error).message, tmpDir });
    return 0;
  }
  let cleaned = 0;
  for (const entry of entries) {
    if (!entry.startsWith('vuumbora-backup-') && !entry.startsWith('vuumbora-verify-')) continue;
    try {
      await fs.rm(path.join(tmpDir, entry), { recursive: true, force: true });
      cleaned += 1;
    } catch (error) {
      logger.warn('recovery.scratch_cleanup_failed', { entry, message: (error as Error).message });
    }
  }
  return cleaned;
}
