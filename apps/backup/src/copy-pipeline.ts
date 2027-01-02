/**
 * Orquestra UMA cópia completa (dump -> pacote -> envio -> retenção), registrando em `backup_runs`.
 * Reaproveitado pelo agendador (`trigger='scheduled'`) e pelos pedidos manuais (`trigger='manual'`,
 * `kind='run'`).
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { buildBackupPackage, CopyJobError } from './copy-job.js';
import { uploadBackupToDrive, listDriveDumps, deleteDriveFiles, DriveFailure, type DriveEndpoints, type TokenGetter } from './drive.js';
import { backupErrorCodeOf } from './drive-error-mapping.js';
import { decidePrune, truncateErrorDetail, type BackupErrorCode } from './policy.js';
import * as repo from './repo.js';
import { logger } from './logger.js';

export type CopyPipelineOptions = {
  trigger: repo.RunTrigger;
  databaseUrl: string;
  backupKey: Buffer;
  documentsDir: string | null;
  includeDocuments: boolean;
  serverMasterKey: string | null;
  retentionDays: number;
  folderId: string;
  getToken: TokenGetter;
  driveEndpoints?: DriveEndpoints;
};

function errorCodeOf(error: unknown): BackupErrorCode {
  if (error instanceof CopyJobError) return error.code;
  if (error instanceof DriveFailure) return backupErrorCodeOf(error);
  return 'unknown';
}

export async function performCopy(opts: CopyPipelineOptions): Promise<repo.RunRow> {
  const run = await repo.createRun('copy', opts.trigger);
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vuumbora-backup-'));
  try {
    const pkg = await buildBackupPackage({
      databaseUrl: opts.databaseUrl,
      backupKey: opts.backupKey,
      documentsDir: opts.documentsDir,
      includeDocuments: opts.includeDocuments,
      serverMasterKey: opts.serverMasterKey,
      workDir,
    });

    const upload = await uploadBackupToDrive({
      getToken: opts.getToken,
      folderId: opts.folderId,
      file: pkg.vbkPath,
      name: pkg.fileName,
      size: pkg.sizeBytes,
      ...(opts.driveEndpoints ? { endpoints: opts.driveEndpoints } : {}),
    });
    await repo.upsertBackupFile({ driveId: upload.fileId, name: pkg.fileName, createdAt: new Date(), sizeBytes: pkg.sizeBytes, keyFingerprint: pkg.keyFingerprint });

    // Retenção: a listagem VEM DO DRIVE (fonte da verdade), não da tabela local — evita apagar com
    // base num espelho desatualizado.
    const listed = await listDriveDumps(opts.getToken, opts.folderId, opts.driveEndpoints);
    const toDelete = decidePrune(
      listed.map((f) => ({ id: f.id, createdAt: f.createdAt })),
      { retentionDays: opts.retentionDays, keep: upload.fileId },
    );
    if (toDelete.length > 0) {
      const deleted = await deleteDriveFiles(opts.getToken, toDelete, opts.driveEndpoints);
      await repo.deleteBackupFilesByDriveId(deleted);
      logger.info('copy_pipeline.retention_deleted', { count: deleted.length });
    }

    await repo.finishRunSuccess(run.id, { sizeBytes: pkg.sizeBytes, tablesCount: pkg.tablesCount, documentsCount: pkg.documentsCount, fileName: pkg.fileName, keyFingerprint: pkg.keyFingerprint });
    logger.info('copy_pipeline.success', { runId: run.id, trigger: opts.trigger, fileName: pkg.fileName });
    return {
      ...run,
      status: 'success',
      size_bytes: String(pkg.sizeBytes),
      tables_count: pkg.tablesCount,
      documents_count: pkg.documentsCount,
      file_name: pkg.fileName,
      key_fingerprint: pkg.keyFingerprint,
    };
  } catch (error) {
    const code = errorCodeOf(error);
    const detail = truncateErrorDetail(error instanceof Error ? error.message : String(error));
    await repo.finishRunFailure(run.id, code, detail);
    logger.error('copy_pipeline.failed', { runId: run.id, trigger: opts.trigger, code });
    return { ...run, status: 'failed', error_code: code, error_detail: detail };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}
