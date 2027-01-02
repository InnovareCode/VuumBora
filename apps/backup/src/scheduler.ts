/**
 * Decide, a cada ciclo, qual rotina roda hoje (docs/contrato-admin-backup.md §Cópia, "Transição"):
 * nova (Drive, cifrada com a chave do dono), antiga (`backup-postgres.sh`) ou nenhuma. Nunca roda
 * as duas no mesmo dia, e nunca duas vezes a mesma janela (`isNewCopyDue`/`isLegacyDue` olham o
 * histórico real de `backup_runs`, não um relógio em memória — sobrevive a reinício).
 */
import { loadSettings, loadGoogleConnection, settingsFieldsOf, connectionFieldsOf, openBackupKey, openServerMasterKey, tokenGetterFrom } from './context.js';
import { SettingsUntrustedError, type TrustStore } from './trust-store.js';
import { loadTrustedSettings, observeSettings } from './settings-watch.js';
import { decideMode, isNewCopyDue, isLegacyDue, isVerifyDue, type BackupMode } from './policy.js';
import * as repo from './repo.js';
import { performCopy } from './copy-pipeline.js';
import { performVerify } from './verify-pipeline.js';
import { runLegacyBackup, parseLegacySuccessLine, LegacyJobError, type LegacyEnv } from './legacy-job.js';
import { env } from './env.js';
import { logger } from './logger.js';
import type { ServiceKeyPair } from './sealed-box.js';
import type { DriveEndpoints } from './drive.js';
import type { OAuthEndpoints } from './drive-oauth.js';

export type SchedulerDeps = {
  identity: ServiceKeyPair;
  trust: TrustStore;
  backupsDir: string;
  now?: Date;
  /** Só para teste: aponta Drive/OAuth a um servidor local em vez do Google de verdade. */
  driveEndpoints?: DriveEndpoints;
  oauthEndpoints?: OAuthEndpoints;
};

export type SchedulerTickResult = { mode: BackupMode; ranCopy: boolean; ranVerify: boolean; ranLegacy: boolean };

export async function schedulerTick(deps: SchedulerDeps): Promise<SchedulerTickResult> {
  const now = deps.now ?? new Date();
  // Enxerga cada configuração nova em qualquer modo: é o que impede uma linha anterior de voltar a valer.
  // O laço curto de `main.ts` faz o mesmo; aqui garante que nenhum ciclo decide sem ter olhado.
  await observeSettings(deps.identity, deps.trust, deps.backupsDir);
  let settingsRow = await loadSettings();
  const connectionRow = await loadGoogleConnection();
  const { mode, missing } = decideMode(settingsFieldsOf(settingsRow), connectionFieldsOf(connectionRow));
  const result: SchedulerTickResult = { mode, ranCopy: false, ranVerify: false, ranLegacy: false };

  if (mode === 'none') {
    return result;
  }

  if (mode === 'legacy') {
    const last = await repo.lastAttemptAt('copy', 'legacy');
    if (!isLegacyDue(now, last)) return result;
    logger.info('scheduler.legacy_due', { missing });
    const run = await repo.createRun('copy', 'legacy');
    const legacyEnv: LegacyEnv = {
      DATABASE_URL: env.DATABASE_URL,
      ...(env.LEGACY_BACKUP_PASSPHRASE ? { BACKUP_PASSPHRASE: env.LEGACY_BACKUP_PASSPHRASE } : {}),
      BACKUP_DIR: env.BACKUPS_DIR,
      ...(env.LEGACY_RCLONE_REMOTE ? { RCLONE_REMOTE: env.LEGACY_RCLONE_REMOTE } : {}),
      RETENTION_DAYS: env.LEGACY_RETENTION_DAYS,
      ...(env.LEGACY_HEALTHCHECK_URL ? { HEALTHCHECK_URL: env.LEGACY_HEALTHCHECK_URL } : {}),
    };
    try {
      const { fileName, sizeBytes } = parseLegacySuccessLine((await runLegacyBackup(env.LEGACY_SCRIPT_PATH, legacyEnv)).stdout);
      await repo.finishRunSuccess(run.id, { ...(fileName ? { fileName } : {}), ...(sizeBytes !== null ? { sizeBytes } : {}) });
      result.ranLegacy = true;
    } catch (error) {
      const message = error instanceof LegacyJobError ? error.message : String(error);
      await repo.finishRunFailure(run.id, 'unknown', message);
      logger.error('scheduler.legacy_failed', { message });
    }
    return result;
  }

  // mode === 'new'
  const identity = deps.identity;
  let trustedSigningKey;
  try {
    ({ settingsRow, signingKey: trustedSigningKey } = await loadTrustedSettings(identity, deps.trust, deps.backupsDir));
  } catch (error) {
    if (!(error instanceof SettingsUntrustedError)) throw error;
    // Diferente das duas checagens defensivas abaixo (que `decideMode` já deveria impedir): isto PODE
    // acontecer de verdade — alguém mexeu em `backup_settings` fora do painel. Vira um `backup_runs`
    // falho com `settings_untrusted` para o dono ver na tela e receber o e-mail de alerta, em vez de só
    // um log silencioso.
    const run = await repo.createRun('copy', 'scheduled');
    await repo.finishRunFailure(run.id, 'settings_untrusted', error.message);
    logger.error('scheduler.settings_untrusted', { message: error.message });
    return result;
  }
  const backupKey = openBackupKey(settingsRow, identity, trustedSigningKey);
  if (!backupKey) {
    logger.error('scheduler.new_mode_without_key', {}); // decideMode já garante isto não deveria acontecer; defensivo
    return result;
  }
  const getToken = tokenGetterFrom(settingsRow, connectionRow, identity, trustedSigningKey, deps.oauthEndpoints);
  if (!getToken || !connectionRow.folder_id) {
    logger.error('scheduler.new_mode_without_connection', {});
    return result;
  }
  const serverMasterKey = openServerMasterKey(settingsRow, identity, trustedSigningKey);

  const lastCopy = await repo.lastAttemptAt('copy', 'scheduled');
  if (isNewCopyDue({ hourLocal: settingsRow.hour_local }, now, lastCopy)) {
    logger.info('scheduler.copy_due', {});
    await performCopy({
      trigger: 'scheduled',
      databaseUrl: env.DATABASE_URL,
      backupKey,
      documentsDir: env.DOCUMENTS_DIR,
      includeDocuments: settingsRow.include_documents,
      serverMasterKey,
      retentionDays: settingsRow.retention_days,
      folderId: connectionRow.folder_id,
      getToken,
      ...(deps.driveEndpoints ? { driveEndpoints: deps.driveEndpoints } : {}),
    });
    result.ranCopy = true;
  }

  const lastVerify = await repo.lastVerifyAt();
  if (isVerifyDue(lastVerify, now)) {
    logger.info('scheduler.verify_due', {});
    await performVerify({ trigger: 'scheduled', backupKey, folderId: connectionRow.folder_id, getToken, ...(deps.driveEndpoints ? { driveEndpoints: deps.driveEndpoints } : {}) });
    result.ranVerify = true;
  }

  return result;
}
