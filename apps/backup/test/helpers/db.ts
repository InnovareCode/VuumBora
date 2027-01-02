/**
 * Helper de teste: conecta no banco descartável (nunca produção — recusa nome sem "_test") e
 * reseta as tabelas `backup_*` para o estado inicial (as três singletons voltam a `id=1` vazio).
 */
import { Pool } from 'pg';
import { seal, type ServiceKeyPair } from '../../src/sealed-box.js';
import { computeSettingsMac, deriveSigningKey, type SettingsMacFields } from '../../src/backup-signature.js';

/** Texto fixo (nunca real) usado como `ADMIN_TOTP_ENCRYPTION_KEY` nestes testes — o mesmo em toda a suíte, para poder comparar confiança aprendida entre chamadas. */
export const TEST_SERVER_MASTER_KEY_RAW = 'chave-mestra-admin-totp-de-teste-nao-usar-em-producao';

/** Deriva a chave de assinatura do texto de teste acima — mesma derivação de `src/backup-signature.ts`. */
export function testSigningKey(serverMasterKeyRaw: string = TEST_SERVER_MASTER_KEY_RAW): Buffer {
  return deriveSigningKey(serverMasterKeyRaw);
}

export function testDatabaseUrl(): string {
  const url = process.env['BACKUP_TEST_DATABASE_URL'] ?? process.env['BACKUP_TEST_SOURCE_URL'];
  if (!url) throw new Error('defina BACKUP_TEST_DATABASE_URL (ou BACKUP_TEST_SOURCE_URL) apontando para o cluster descartável de teste');
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!name.endsWith('_test')) throw new Error(`banco de teste precisa terminar em "_test" (encontrado "${name}") — nunca aponte para produção`);
  return url;
}

export function makeTestPool(): Pool {
  return new Pool({ connectionString: testDatabaseUrl(), max: 5 });
}

/** Um admin fixo só para satisfazer `backup_requests.requested_by`/`backup_oauth_states.admin_id` (FK NOT NULL). Idempotente. */
export async function seedTestAdmin(pool: Pool): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role)
       VALUES ('Admin de teste (apps/backup)', 'admin-teste-backup@example.invalid', 'hash-de-teste-nao-e-senha-real', 'dono')
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
  );
  return rows[0]!.id;
}

export async function resetBackupTables(pool: Pool): Promise<void> {
  await pool.query('TRUNCATE backup_requests, backup_runs, backup_files, backup_alerts, backup_oauth_states');
  await pool.query(`UPDATE backup_service SET public_key = NULL, key_id = NULL, heartbeat_at = NULL, version = NULL, documents_available = false, legacy_active = false WHERE id = 1`);
  await pool.query(
    `UPDATE backup_settings SET enabled = false, hour_local = 3, retention_days = 14, alert_after_hours = 36, include_documents = true,
        google_client_id = NULL, google_client_secret_sealed = NULL, backup_key_sealed = NULL, backup_key_fingerprint = NULL,
        backup_key_created_at = NULL, server_master_key_sealed = NULL, settings_mac = NULL, settings_version = 0, activated_at = NULL, updated_at = now(), updated_by = NULL
      WHERE id = 1`,
  );
  await pool.query(`UPDATE backup_google_connection SET email = NULL, refresh_token_sealed = NULL, folder_id = NULL, connected_at = NULL, status = 'disconnected' WHERE id = 1`);
}

export interface SignedSettingsFixture {
  googleClientId: string;
  googleClientSecret: string;
  /** 32 bytes crus, já prontos para `backup_key_sealed` — omitir deixa a chave de backup ausente. */
  backupKey?: Buffer;
  backupKeyFingerprint?: string;
  serverMasterKeyRaw?: string;
  settingsVersion?: string;
}

/**
 * Grava `backup_settings` com tudo lacrado para `identity` E com `settings_mac` calculado e consistente
 * (§"Assinatura") — o que toda fixture de teste precisa desde que `ensureTrustedSettings` passou a
 * recusar qualquer linha sem isso. Devolve a chave de assinatura (para testes que montam o `mac` de um
 * pedido `connect` à mão).
 */
export async function setupSignedBackupSettings(pool: Pool, identity: ServiceKeyPair, input: SignedSettingsFixture): Promise<Buffer> {
  if (input.backupKey && !input.backupKeyFingerprint) throw new Error('setupSignedBackupSettings: passe backupKeyFingerprint junto de backupKey (CHECK backup_settings_key_consistent)');
  const serverMasterKeyRaw = input.serverMasterKeyRaw ?? TEST_SERVER_MASTER_KEY_RAW;
  const googleClientSecretSealed = seal('google_client_secret', input.googleClientSecret, identity.publicKey);
  const backupKeySealed = input.backupKey ? seal('backup_key', input.backupKey.toString('base64url'), identity.publicKey) : null;
  const backupKeyFingerprint = input.backupKey ? (input.backupKeyFingerprint ?? null) : null;
  const serverMasterKeySealed = seal('server_master_key', serverMasterKeyRaw, identity.publicKey);
  const signingKey = testSigningKey(serverMasterKeyRaw);
  const fields: SettingsMacFields = {
    googleClientId: input.googleClientId,
    googleClientSecretSealed,
    backupKeySealed,
    backupKeyFingerprint,
    serverMasterKeySealed,
    settingsVersion: input.settingsVersion ?? String(Date.now()),
  };
  const settingsMac = computeSettingsMac(signingKey, fields);
  await pool.query(
    `UPDATE backup_settings SET google_client_id = $1, google_client_secret_sealed = $2, backup_key_sealed = $3,
        backup_key_fingerprint = $4, backup_key_created_at = CASE WHEN $3::text IS NULL THEN NULL ELSE now() END,
        server_master_key_sealed = $5, settings_mac = $6, settings_version = $7
      WHERE id = 1`,
    [input.googleClientId, googleClientSecretSealed, backupKeySealed, backupKeyFingerprint, serverMasterKeySealed, settingsMac, fields.settingsVersion],
  );
  return signingKey;
}
