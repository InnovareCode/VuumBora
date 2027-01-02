/** Orquestra UMA conferência (baixa do Drive, abre, lista tabelas — nunca toca em banco), registrando em `backup_runs`. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { verifyBackupPackage, VerifyJobError } from './verify-job.js';
import { downloadDriveFile, listDriveDumps, DriveFailure, type DriveEndpoints, type TokenGetter } from './drive.js';
import { backupErrorCodeOf } from './drive-error-mapping.js';
import { truncateErrorDetail, type BackupErrorCode } from './policy.js';
import * as repo from './repo.js';
import { logger } from './logger.js';

export type VerifyPipelineOptions = {
  trigger: repo.RunTrigger;
  backupKey: Buffer;
  folderId: string;
  getToken: TokenGetter;
  /** Id do arquivo no Drive a conferir; ausente = o mais recente da pasta. */
  fileId?: string | null;
  driveEndpoints?: DriveEndpoints;
};

export class NoBackupError extends Error {
  readonly code = 'no_backup' as const;
  constructor(message: string) {
    super(message);
    this.name = 'NoBackupError';
  }
}

function errorCodeOf(error: unknown): BackupErrorCode {
  if (error instanceof NoBackupError) return 'no_backup';
  if (error instanceof VerifyJobError) return error.code;
  if (error instanceof DriveFailure) return backupErrorCodeOf(error);
  return 'unknown';
}

export async function performVerify(opts: VerifyPipelineOptions): Promise<repo.RunRow> {
  const run = await repo.createRun('verify', opts.trigger);
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vuumbora-verify-'));
  try {
    let fileId = opts.fileId ?? null;
    let fileName: string | null = null;
    if (!fileId) {
      const listed = await listDriveDumps(opts.getToken, opts.folderId, opts.driveEndpoints);
      if (listed.length === 0) throw new NoBackupError('Não há nenhuma cópia na pasta do Drive para conferir.');
      listed.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      fileId = listed[0]!.id;
      fileName = listed[0]!.name;
    }
    const vbkPath = path.join(workDir, 'baixado.vbk');
    await downloadDriveFile(opts.getToken, fileId, vbkPath, opts.driveEndpoints);
    const result = await verifyBackupPackage(vbkPath, opts.backupKey, workDir);
    await repo.finishRunSuccess(run.id, { tablesCount: result.tablesCount, documentsCount: result.documentsCount, ...(fileName ? { fileName } : {}) });
    logger.info('verify_pipeline.success', { runId: run.id, tablesCount: result.tablesCount });
    return { ...run, status: 'success', tables_count: result.tablesCount, documents_count: result.documentsCount, file_name: fileName ?? run.file_name };
  } catch (error) {
    const code = errorCodeOf(error);
    const detail = truncateErrorDetail(error instanceof Error ? error.message : String(error));
    await repo.finishRunFailure(run.id, code, detail);
    logger.error('verify_pipeline.failed', { runId: run.id, code });
    return { ...run, status: 'failed', error_code: code, error_detail: detail };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}
