/**
 * Camada de dados de Configurações > Backup (migração 0069). Único lugar que fala SQL com
 * `backup_service`, `backup_settings`, `backup_google_connection`, `backup_oauth_states`,
 * `backup_requests`, `backup_runs`, `backup_files`, `backup_alerts`.
 *
 * O papel `vuumbora_api` só tem o que a migração concedeu (ver cabeçalho da 0069): `backup_service`,
 * `backup_google_connection`, `backup_runs`, `backup_files` são SÓ LEITURA aqui (quem escreve é o
 * serviço, como dono); `backup_requests` é SÓ INSERT+SELECT, nunca UPDATE (nem da própria linha) —
 * qualquer tentativa de "terminar" um pedido por aqui dá 42501, de propósito.
 */
import type { SettingsMacFields } from '../lib/backup-signature.js';
import type { Pool, PoolClient } from 'pg';
import type { BackupErrorCode } from '../domain/backup-settings.js';

export type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export interface BackupServiceRow {
  readonly publicKey: string | null;
  readonly keyId: string | null;
  readonly heartbeatAt: Date | null;
  readonly version: string | null;
  readonly documentsAvailable: boolean;
  readonly legacyActive: boolean;
}

interface BackupServiceDbRow {
  public_key: string | null;
  key_id: string | null;
  heartbeat_at: Date | null;
  version: string | null;
  documents_available: boolean;
  legacy_active: boolean;
}

export async function findBackupService(db: Queryable): Promise<BackupServiceRow> {
  const result = await db.query<BackupServiceDbRow>(`SELECT public_key, key_id, heartbeat_at, version, documents_available, legacy_active FROM backup_service WHERE id = 1`);
  const row = result.rows[0]!;
  return {
    publicKey: row.public_key,
    keyId: row.key_id,
    heartbeatAt: row.heartbeat_at,
    version: row.version,
    documentsAvailable: row.documents_available,
    legacyActive: row.legacy_active,
  };
}

export interface BackupSettingsRow {
  readonly enabled: boolean;
  readonly hourLocal: number;
  readonly retentionDays: number;
  readonly alertAfterHours: number;
  readonly includeDocuments: boolean;
  readonly googleClientId: string | null;
  readonly googleClientSecretSealed: string | null;
  readonly backupKeySealed: string | null;
  readonly backupKeyFingerprint: string | null;
  readonly backupKeyCreatedAt: Date | null;
  readonly serverMasterKeySealed: string | null;
  /** HMAC-SHA256 hex sobre os campos lacrados/identificadores acima + `settingsVersion` (§"Assinatura"). `null` = ainda sem nenhum deles definido. */
  readonly settingsMac: string | null;
  /** Só cresce a cada assinatura (BIGINT em texto). */
  readonly settingsVersion: string;
  readonly activatedAt: Date | null;
  readonly updatedAt: Date;
}

interface BackupSettingsDbRow {
  enabled: boolean;
  hour_local: number;
  retention_days: number;
  alert_after_hours: number;
  include_documents: boolean;
  google_client_id: string | null;
  google_client_secret_sealed: string | null;
  backup_key_sealed: string | null;
  backup_key_fingerprint: string | null;
  backup_key_created_at: Date | null;
  server_master_key_sealed: string | null;
  settings_mac: string | null;
  settings_version: string;
  activated_at: Date | null;
  updated_at: Date;
}

/**
 * O que já está na linha só é reaproveitado (e reassinado) se a assinatura atual conferir. Sem isso, a
 * API assinaria por engano um valor gravado fora do painel. Não conferiu: `null`, e quem salva recomeça
 * só com o que veio do painel (o que faltar aparece em `missing`).
 */
function signedFieldsOf(current: BackupSettingsRow, computeMac: (fields: SettingsMacFields) => string): SettingsMacFields | null {
  const fields: SettingsMacFields = {
    googleClientId: current.googleClientId,
    googleClientSecretSealed: current.googleClientSecretSealed,
    backupKeySealed: current.backupKeySealed,
    backupKeyFingerprint: current.backupKeyFingerprint,
    serverMasterKeySealed: current.serverMasterKeySealed,
    settingsVersion: current.settingsVersion,
  };
  return current.settingsMac !== null && computeMac(fields) === current.settingsMac ? fields : null;
}

/** Relógio em ms, e sempre acima da versão assinada anterior: cresce mesmo depois de restaurar um banco antigo. */
function nextSettingsVersion(kept: SettingsMacFields | null): string {
  const now = BigInt(Date.now());
  const after = kept ? BigInt(kept.settingsVersion) + 1n : 0n;
  return (now > after ? now : after).toString();
}

function toSettings(row: BackupSettingsDbRow): BackupSettingsRow {
  return {
    enabled: row.enabled,
    hourLocal: row.hour_local,
    retentionDays: row.retention_days,
    alertAfterHours: row.alert_after_hours,
    includeDocuments: row.include_documents,
    googleClientId: row.google_client_id,
    googleClientSecretSealed: row.google_client_secret_sealed,
    backupKeySealed: row.backup_key_sealed,
    backupKeyFingerprint: row.backup_key_fingerprint,
    backupKeyCreatedAt: row.backup_key_created_at,
    serverMasterKeySealed: row.server_master_key_sealed,
    settingsMac: row.settings_mac,
    settingsVersion: row.settings_version,
    activatedAt: row.activated_at,
    updatedAt: row.updated_at,
  };
}

const SETTINGS_COLUMNS = `enabled, hour_local, retention_days, alert_after_hours, include_documents, google_client_id, google_client_secret_sealed, backup_key_sealed, backup_key_fingerprint, backup_key_created_at, server_master_key_sealed, settings_mac, settings_version, activated_at, updated_at`;

export async function findBackupSettings(db: Queryable): Promise<BackupSettingsRow> {
  const result = await db.query<BackupSettingsDbRow>(`SELECT ${SETTINGS_COLUMNS} FROM backup_settings WHERE id = 1`);
  return toSettings(result.rows[0]!);
}

/**
 * `POST /settings/backup`: grava o agendamento inteiro. `activated_at` é carimbado na PRIMEIRA vez que
 * `enabled` vira `true` (`COALESCE`, nunca sobrescrito depois) — é o que marca o fim da transição do
 * legado (§"Cópia").
 */
export async function saveBackupSettings(
  db: Queryable,
  input: { enabled: boolean; hourLocal: number; retentionDays: number; alertAfterHours: number; includeDocuments: boolean; adminId: string },
): Promise<BackupSettingsRow> {
  const result = await db.query<BackupSettingsDbRow>(
    `UPDATE backup_settings
        SET enabled = $1, hour_local = $2, retention_days = $3, alert_after_hours = $4, include_documents = $5,
            activated_at = CASE WHEN $1 AND activated_at IS NULL THEN now() ELSE activated_at END,
            updated_by = $6
      WHERE id = 1
      RETURNING ${SETTINGS_COLUMNS}`,
    [input.enabled, input.hourLocal, input.retentionDays, input.alertAfterHours, input.includeDocuments, input.adminId],
  );
  return toSettings(result.rows[0]!);
}

/**
 * `POST /settings/backup/google/credentials`: grava credencial + recalcula `settings_mac` (§"Assinatura")
 * NA MESMA transação, com a linha travada (`FOR UPDATE`) — evita uma troca de chave concorrente
 * (`saveBackupKey`) ler um `server_master_key_sealed`/`backupKeyFingerprint` já obsoleto ao montar o MAC.
 * `server_master_key_sealed` é sempre regravado aqui também: a conexão com o
 * Google pode vir ANTES da chave de backup, e sem ele o serviço não teria como conferir a assinatura.
 * `settingsMac` já vem calculado pelo chamador (`admin-backup-service.ts`, que tem a chave de assinatura).
 */
export async function saveGoogleCredentials(
  pool: Pool,
  input: { clientId: string; clientSecretSealed: string | null; serverMasterKeySealed: string | null; computeMac: (fields: SettingsMacFields) => string; adminId: string },
): Promise<BackupSettingsRow> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = toSettings((await client.query<BackupSettingsDbRow>(`SELECT ${SETTINGS_COLUMNS} FROM backup_settings WHERE id = 1 FOR UPDATE`)).rows[0]!);
    const kept = signedFieldsOf(current, input.computeMac);
    const googleClientSecretSealed = input.clientSecretSealed ?? kept?.googleClientSecretSealed ?? null;
    const settingsVersion = nextSettingsVersion(kept);
    const settingsMac = input.computeMac({
      googleClientId: input.clientId,
      googleClientSecretSealed,
      backupKeySealed: kept?.backupKeySealed ?? null,
      backupKeyFingerprint: kept?.backupKeyFingerprint ?? null,
      serverMasterKeySealed: input.serverMasterKeySealed,
      settingsVersion,
    });
    const result = await client.query<BackupSettingsDbRow>(
      `UPDATE backup_settings
          SET google_client_id = $1, google_client_secret_sealed = $2, server_master_key_sealed = $3,
              settings_mac = $4, updated_by = $5, settings_version = $6,
              backup_key_sealed = CASE WHEN $7 THEN backup_key_sealed END,
              backup_key_fingerprint = CASE WHEN $7 THEN backup_key_fingerprint END,
              backup_key_created_at = CASE WHEN $7 THEN backup_key_created_at END
        WHERE id = 1
        RETURNING ${SETTINGS_COLUMNS}`,
      [input.clientId, googleClientSecretSealed, input.serverMasterKeySealed, settingsMac, input.adminId, settingsVersion, kept !== null],
    );
    await client.query('COMMIT');
    return toSettings(result.rows[0]!);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * `POST /settings/backup/key`: mesma trava + recálculo de `settings_mac` de `saveGoogleCredentials`,
 * acima. `server_master_key_sealed` é sempre regravado aqui (a cada chave nova) — é o que mantém a
 * recuperação do 2FA/SMTP possível a partir de um `.vbk` feito com a chave mais recente.
 */
export async function saveBackupKey(
  pool: Pool,
  input: { backupKeySealed: string; fingerprint: string; serverMasterKeySealed: string | null; computeMac: (fields: SettingsMacFields) => string; adminId: string },
): Promise<BackupSettingsRow> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = toSettings((await client.query<BackupSettingsDbRow>(`SELECT ${SETTINGS_COLUMNS} FROM backup_settings WHERE id = 1 FOR UPDATE`)).rows[0]!);
    const kept = signedFieldsOf(current, input.computeMac);
    const settingsVersion = nextSettingsVersion(kept);
    const settingsMac = input.computeMac({
      googleClientId: kept?.googleClientId ?? null,
      googleClientSecretSealed: kept?.googleClientSecretSealed ?? null,
      backupKeySealed: input.backupKeySealed,
      backupKeyFingerprint: input.fingerprint,
      serverMasterKeySealed: input.serverMasterKeySealed,
      settingsVersion,
    });
    const result = await client.query<BackupSettingsDbRow>(
      `UPDATE backup_settings
          SET backup_key_sealed = $1, backup_key_fingerprint = $2, backup_key_created_at = now(),
              server_master_key_sealed = $3, settings_mac = $4, updated_by = $5, settings_version = $6,
              google_client_id = $7, google_client_secret_sealed = $8
        WHERE id = 1
        RETURNING ${SETTINGS_COLUMNS}`,
      [input.backupKeySealed, input.fingerprint, input.serverMasterKeySealed, settingsMac, input.adminId, settingsVersion, kept?.googleClientId ?? null, kept?.googleClientSecretSealed ?? null],
    );
    await client.query('COMMIT');
    return toSettings(result.rows[0]!);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface BackupGoogleConnectionRow {
  readonly email: string | null;
  readonly folderId: string | null;
  readonly connectedAt: Date | null;
  readonly status: 'disconnected' | 'connected' | 'revoked';
}

export async function findGoogleConnection(db: Queryable): Promise<BackupGoogleConnectionRow> {
  const result = await db.query<{ email: string | null; folder_id: string | null; connected_at: Date | null; status: 'disconnected' | 'connected' | 'revoked' }>(
    `SELECT email, folder_id, connected_at, status FROM backup_google_connection WHERE id = 1`,
  );
  const row = result.rows[0]!;
  return { email: row.email, folderId: row.folder_id, connectedAt: row.connected_at, status: row.status };
}

/** `POST /google/start`: cria o desafio de 10 min (§"Google"). */
export async function insertOauthState(db: Queryable, input: { nonceHash: string; adminId: string; expiresAt: Date }): Promise<void> {
  await db.query(`INSERT INTO backup_oauth_states (nonce_hash, admin_id, expires_at) VALUES ($1, $2, $3)`, [input.nonceHash, input.adminId, input.expiresAt]);
}

/**
 * Só OLHA o desafio (sem marcar `used_at`) — usado para devolver `google_state_invalid` ANTES de
 * qualquer outra checagem (serviço offline, etc.), sem gastar o state num caminho que nem chegaria a
 * consumi-lo de verdade. A consumição de FATO (`consumeOauthState`, abaixo) é sempre a única que decide
 * a corrida entre duas chamadas concorrentes.
 */
export async function peekOauthState(db: Queryable, input: { nonceHash: string; adminId: string }): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM backup_oauth_states WHERE nonce_hash = $1 AND admin_id = $2 AND used_at IS NULL AND expires_at > now()`, [input.nonceHash, input.adminId]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * `POST /google/finish`: consome o desafio de uso único, preso ao MESMO admin que o abriu. `UPDATE`
 * com `WHERE used_at IS NULL` é atômico por linha (o Postgres bloqueia a segunda chamada concorrente
 * até a primeira confirmar, e aí a condição já não bate mais) — duas chamadas simultâneas com o mesmo
 * `state` nunca consomem as duas.
 */
export async function consumeOauthState(db: Queryable, input: { nonceHash: string; adminId: string }): Promise<boolean> {
  const result = await db.query(
    `UPDATE backup_oauth_states SET used_at = now() WHERE nonce_hash = $1 AND admin_id = $2 AND used_at IS NULL AND expires_at > now()`,
    [input.nonceHash, input.adminId],
  );
  return (result.rowCount ?? 0) > 0;
}

export type BackupRequestKind = 'run' | 'verify' | 'test_connection' | 'connect' | 'disconnect' | 'refresh_files';
export type BackupRequestStatus = 'queued' | 'running' | 'done' | 'failed';

export interface BackupRequestRow {
  readonly id: string;
  readonly kind: BackupRequestKind;
  readonly status: BackupRequestStatus;
  readonly errorCode: BackupErrorCode | null;
  readonly result: Record<string, unknown> | null;
}

interface BackupRequestDbRow {
  id: string;
  kind: BackupRequestKind;
  status: BackupRequestStatus;
  error_code: BackupErrorCode | null;
  result: Record<string, unknown> | null;
}

function toRequest(row: BackupRequestDbRow): BackupRequestRow {
  return { id: row.id, kind: row.kind, status: row.status, errorCode: row.error_code, result: row.result };
}

/** Só uma linha classe `'23505'` possível aqui: `backup_requests_one_open_per_kind` (já há um pedido aberto deste tipo). */
export class OpenRequestExistsError extends Error {}

/**
 * `INSERT` sem listar `id`/`requested_at` (o `DEFAULT` do banco cobre os dois) — evita depender do
 * `GRANT INSERT (id, ...)` coluna a coluna para uma coluna que nunca escrevemos de verdade.
 */
export async function insertBackupRequest(db: Queryable, input: { kind: BackupRequestKind; payloadSealed: string | null; fileId: string | null; requestedBy: string }): Promise<BackupRequestRow> {
  try {
    const result = await db.query<BackupRequestDbRow>(
      `INSERT INTO backup_requests (kind, payload_sealed, file_id, requested_by) VALUES ($1, $2, $3, $4)
       RETURNING id, kind, status, error_code, result`,
      [input.kind, input.payloadSealed, input.fileId, input.requestedBy],
    );
    return toRequest(result.rows[0]!);
  } catch (err) {
    const pgErr = err as { code?: string; constraint?: string };
    if (pgErr.code === '23505' && pgErr.constraint === 'backup_requests_one_open_per_kind') throw new OpenRequestExistsError();
    throw err;
  }
}

export async function findBackupRequestById(db: Queryable, id: string): Promise<BackupRequestRow | null> {
  const result = await db.query<BackupRequestDbRow>(`SELECT id, kind, status, error_code, result FROM backup_requests WHERE id = $1`, [id]);
  return result.rows[0] ? toRequest(result.rows[0]) : null;
}

/** `POST /verify {fileId}`: confere o catálogo ANTES do `INSERT`, para não depender de capturar a violação de FK (23503) como controle de fluxo. */
export async function backupFileExists(db: Queryable, driveId: string): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM backup_files WHERE drive_id = $1`, [driveId]);
  return (result.rowCount ?? 0) > 0;
}

export async function listOpenBackupRequests(db: Queryable): Promise<BackupRequestRow[]> {
  const result = await db.query<BackupRequestDbRow>(`SELECT id, kind, status, error_code, result FROM backup_requests WHERE status IN ('queued', 'running') ORDER BY requested_at ASC`);
  return result.rows.map(toRequest);
}

export type BackupRunKind = 'copy' | 'verify';
export type BackupRunTrigger = 'scheduled' | 'manual' | 'legacy';
export type BackupRunStatus = 'running' | 'success' | 'failed';

export interface BackupRunRow {
  readonly id: string;
  readonly kind: BackupRunKind;
  readonly trigger: BackupRunTrigger;
  readonly status: BackupRunStatus;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly sizeBytes: number | null;
  readonly tablesCount: number | null;
  readonly documentsCount: number | null;
  readonly fileName: string | null;
  readonly keyFingerprint: string | null;
  readonly errorCode: BackupErrorCode | null;
  readonly errorDetail: string | null;
}

interface BackupRunDbRow {
  id: string;
  kind: BackupRunKind;
  trigger: BackupRunTrigger;
  status: BackupRunStatus;
  started_at: Date;
  finished_at: Date | null;
  size_bytes: string | null;
  tables_count: number | null;
  documents_count: number | null;
  file_name: string | null;
  key_fingerprint: string | null;
  error_code: BackupErrorCode | null;
  error_detail: string | null;
}

function toRun(row: BackupRunDbRow): BackupRunRow {
  return {
    id: row.id,
    kind: row.kind,
    trigger: row.trigger,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    // `bigint` do Postgres volta STRING no node-pg (sem parser custom) — sempre `Number(...)` aqui, nunca confiar no tipo declarado.
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    tablesCount: row.tables_count,
    documentsCount: row.documents_count,
    fileName: row.file_name,
    keyFingerprint: row.key_fingerprint,
    errorCode: row.error_code,
    errorDetail: row.error_detail,
  };
}

const RUN_COLUMNS = `id, kind, trigger, status, started_at, finished_at, size_bytes, tables_count, documents_count, file_name, key_fingerprint, error_code, error_detail`;

export async function listBackupRuns(db: Queryable, input: { page: number; pageSize: number }): Promise<{ items: BackupRunRow[]; total: number }> {
  const [items, total] = await Promise.all([
    db.query<BackupRunDbRow>(`SELECT ${RUN_COLUMNS} FROM backup_runs ORDER BY started_at DESC LIMIT $1 OFFSET $2`, [input.pageSize, (input.page - 1) * input.pageSize]),
    db.query<{ count: string }>(`SELECT count(*) AS count FROM backup_runs`),
  ]);
  return { items: items.rows.map(toRun), total: Number(total.rows[0]!.count) };
}

/** Última execução TERMINADA COM SUCESSO de `kind`, para `BackupOverview.lastSuccess`/`lastVerify` e para `computeHealth`. */
export async function findLastSuccessfulRun(db: Queryable, kind: BackupRunKind): Promise<BackupRunRow | null> {
  const result = await db.query<BackupRunDbRow>(`SELECT ${RUN_COLUMNS} FROM backup_runs WHERE kind = $1 AND status = 'success' ORDER BY started_at DESC LIMIT 1`, [kind]);
  return result.rows[0] ? toRun(result.rows[0]) : null;
}

export interface BackupFileRow {
  readonly driveId: string;
  readonly name: string;
  readonly createdAt: Date;
  readonly sizeBytes: number | null;
  readonly keyFingerprint: string | null;
}

interface BackupFileDbRow {
  drive_id: string;
  name: string;
  created_at: Date;
  size_bytes: string | null;
  key_fingerprint: string | null;
}

function toFile(row: BackupFileDbRow): BackupFileRow {
  return { driveId: row.drive_id, name: row.name, createdAt: row.created_at, sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes), keyFingerprint: row.key_fingerprint };
}

export async function listBackupFiles(db: Queryable, input: { page: number; pageSize: number }): Promise<{ items: BackupFileRow[]; total: number }> {
  const [items, total] = await Promise.all([
    db.query<BackupFileDbRow>(
      `SELECT drive_id, name, created_at, size_bytes, key_fingerprint FROM backup_files ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
      [input.pageSize, (input.page - 1) * input.pageSize],
    ),
    db.query<{ count: string }>(`SELECT count(*) AS count FROM backup_files`),
  ]);
  return { items: items.rows.map(toFile), total: Number(total.rows[0]!.count) };
}

export type BackupAlertKind = 'copy_failed' | 'verify_failed' | 'late' | 'service_down' | 'google_changed' | 'google_disconnected' | 'key_changed';

/** `true` = alerta novo (manda o e-mail); `false` = já tinha sido enviado para este (kind, reference) — dedupe por `UNIQUE`, nunca por leitura-então-escrita. */
export async function insertBackupAlertIfNew(db: Queryable, input: { kind: BackupAlertKind; reference: string }): Promise<boolean> {
  const result = await db.query(`INSERT INTO backup_alerts (kind, reference) VALUES ($1, $2) ON CONFLICT (kind, reference) DO NOTHING`, [input.kind, input.reference]);
  return (result.rowCount ?? 0) > 0;
}

export interface FailedRunSummary {
  readonly id: string;
  readonly startedAt: Date;
  readonly errorCode: BackupErrorCode | null;
  readonly errorDetail: string | null;
}

/**
 * Execuções `failed` de `kind` que ainda NÃO têm alerta (kind='copy_failed'/'verify_failed', §"E-mails")
 * — o `NOT EXISTS` é a checagem; quem de fato impede duplicidade é o `UNIQUE (kind, reference)` em
 * `insertBackupAlertIfNew`, isto aqui só evita reler execuções velhas a cada varredura.
 */
export async function listUnalertedFailedRuns(db: Queryable, kind: BackupRunKind, alertKind: BackupAlertKind): Promise<FailedRunSummary[]> {
  const result = await db.query<{ id: string; started_at: Date; error_code: BackupErrorCode | null; error_detail: string | null }>(
    `SELECT r.id, r.started_at, r.error_code, r.error_detail
       FROM backup_runs r
      WHERE r.kind = $1 AND r.status = 'failed'
        AND NOT EXISTS (SELECT 1 FROM backup_alerts a WHERE a.kind = $2 AND a.reference = r.id::text)
      ORDER BY r.started_at ASC`,
    [kind, alertKind],
  );
  return result.rows.map((row) => ({ id: row.id, startedAt: row.started_at, errorCode: row.error_code, errorDetail: row.error_detail }));
}
