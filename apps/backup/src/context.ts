/**
 * Junta o que o banco guarda (backup_settings/backup_google_connection) com a identidade do
 * serviço, já nos tipos que `policy.ts`/`drive.ts` entendem. Um lugar só para abrir os campos
 * lacrados — evita espalhar `open()` pelo resto do código com o risco de esquecer o `field` certo.
 */
import type { PoolClient } from 'pg';
import { pool } from './db.js';
import { openText, type ServiceKeyPair } from './sealed-box.js';
import { computeSettingsMac, type SettingsMacFields } from './backup-signature.js';
import { SettingsUntrustedError } from './trust-store.js';
import { oauthTokenGetter, type OAuthEndpoints } from './drive-oauth.js';
import type { TokenGetter } from './drive.js';
import type { GoogleConnectionFields, SettingsFields } from './policy.js';

export type SettingsRow = {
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
  /** BIGINT: o `pg` devolve texto. */
  settings_version: string;
  activated_at: Date | null;
  updated_at: Date;
  updated_by: string | null;
};

export type GoogleConnectionRow = {
  email: string | null;
  refresh_token_sealed: string | null;
  folder_id: string | null;
  connected_at: Date | null;
  status: 'disconnected' | 'connected' | 'revoked';
};

export async function loadSettings(client: Pick<PoolClient, 'query'> = pool): Promise<SettingsRow> {
  const { rows } = await client.query<SettingsRow>('SELECT * FROM backup_settings WHERE id = 1');
  const row = rows[0];
  if (!row) throw new Error('backup_settings sem a linha singleton (id=1) — migração não rodou ainda.');
  return row;
}

export async function loadGoogleConnection(client: Pick<PoolClient, 'query'> = pool): Promise<GoogleConnectionRow> {
  const { rows } = await client.query<GoogleConnectionRow>('SELECT * FROM backup_google_connection WHERE id = 1');
  const row = rows[0];
  if (!row) throw new Error('backup_google_connection sem a linha singleton (id=1) — migração não rodou ainda.');
  return row;
}

export function settingsFieldsOf(row: SettingsRow): SettingsFields {
  return {
    enabled: row.enabled,
    hourLocal: row.hour_local,
    retentionDays: row.retention_days,
    includeDocuments: row.include_documents,
    googleClientId: row.google_client_id,
    googleClientSecretSealed: row.google_client_secret_sealed,
    backupKeySealed: row.backup_key_sealed,
    activatedAt: row.activated_at,
  };
}

export function connectionFieldsOf(row: GoogleConnectionRow): GoogleConnectionFields {
  return { status: row.status, refreshTokenSealed: row.refresh_token_sealed, folderId: row.folder_id };
}

export function settingsMacFieldsOf(settings: SettingsRow): SettingsMacFields {
  return {
    googleClientId: settings.google_client_id,
    googleClientSecretSealed: settings.google_client_secret_sealed,
    backupKeySealed: settings.backup_key_sealed,
    backupKeyFingerprint: settings.backup_key_fingerprint,
    serverMasterKeySealed: settings.server_master_key_sealed,
    settingsVersion: settings.settings_version,
  };
}

/**
 * Confere, de novo, que ESTA linha ainda bate com a chave de assinatura já conferida (§"Assinatura") —
 * mesmo que o chamador já tenha passado por `ensureTrustedSettings` (`trust-store.ts`). Defesa em
 * profundidade: se algum caminho novo esquecer aquela checagem, abrir qualquer segredo aqui ainda
 * recusa sozinho, em vez de confiar que "a camada de cima já validou".
 */
function assertTrusted(settings: SettingsRow, trustedSigningKey: Buffer): void {
  if (settings.settings_mac === null || computeSettingsMac(trustedSigningKey, settingsMacFieldsOf(settings)) !== settings.settings_mac) {
    throw new SettingsUntrustedError();
  }
}

/**
 * Abre `backup_key_sealed`: 32 bytes crus, representados em base64url dentro do lacre (é esse o
 * formato que a API precisa gravar ao lacrar — documentado para quem implementar `POST /key`).
 * `null` se ainda não existe (entra em `missing`). `trustedSigningKey` vem de `ensureTrustedSettings` —
 * nunca abre sem conferir a assinatura primeiro.
 */
export function openBackupKey(settings: SettingsRow, identity: ServiceKeyPair, trustedSigningKey: Buffer): Buffer | null {
  assertTrusted(settings, trustedSigningKey);
  if (!settings.backup_key_sealed) return null;
  const text = openText('backup_key', settings.backup_key_sealed, identity.privateKey, identity.publicKey);
  const key = Buffer.from(text, 'base64url');
  if (key.length !== 32) throw new Error('backup_key_sealed abriu, mas não tem 32 bytes — formato inesperado.');
  return key;
}

/** Abre `google_client_secret_sealed` (texto puro). Mesma trava de assinatura de `openBackupKey`. */
export function openGoogleClientSecret(settings: SettingsRow, identity: ServiceKeyPair, trustedSigningKey: Buffer): string | null {
  assertTrusted(settings, trustedSigningKey);
  if (!settings.google_client_secret_sealed) return null;
  return openText('google_client_secret', settings.google_client_secret_sealed, identity.privateKey, identity.publicKey);
}

/** Abre `refresh_token_sealed` (texto puro). Não é coberto por `settings_mac` (mora em `backup_google_connection`, onde `vuumbora_api` não tem escrita nenhuma — ver grants da 0069). */
export function openRefreshToken(connection: GoogleConnectionRow, identity: ServiceKeyPair): string | null {
  if (!connection.refresh_token_sealed) return null;
  return openText('google_refresh_token', connection.refresh_token_sealed, identity.privateKey, identity.publicKey);
}

/**
 * Abre `server_master_key_sealed` SEM conferir assinatura — usado pelo `trust-store.ts` para obter a
 * chave candidata, que só vale se a impressão bater com a configurada no contêiner. Fora dali, use `openServerMasterKey` (abaixo), que exige `trustedSigningKey`.
 */
export function openServerMasterKeyRaw(settings: SettingsRow, identity: ServiceKeyPair): string | null {
  if (!settings.server_master_key_sealed) return null;
  return openText('server_master_key', settings.server_master_key_sealed, identity.privateKey, identity.publicKey);
}

/** Abre `server_master_key_sealed` (texto puro — o `ADMIN_TOTP_ENCRYPTION_KEY`, vai em `chaves.json` de cada cópia). Mesma trava de assinatura de `openBackupKey`. */
export function openServerMasterKey(settings: SettingsRow, identity: ServiceKeyPair, trustedSigningKey: Buffer): string | null {
  assertTrusted(settings, trustedSigningKey);
  return openServerMasterKeyRaw(settings, identity);
}

/** Monta o `TokenGetter` OAuth a partir da conexão aberta — `null` se faltar qualquer peça (entra em `missing`). */
export function tokenGetterFrom(settings: SettingsRow, connection: GoogleConnectionRow, identity: ServiceKeyPair, trustedSigningKey: Buffer, endpoints?: OAuthEndpoints): TokenGetter | null {
  const clientSecret = openGoogleClientSecret(settings, identity, trustedSigningKey);
  const refreshToken = openRefreshToken(connection, identity);
  if (!settings.google_client_id || !clientSecret || !refreshToken) return null;
  return oauthTokenGetter({ clientId: settings.google_client_id, clientSecret, refreshToken, ...(endpoints ? { endpoints } : {}) });
}
