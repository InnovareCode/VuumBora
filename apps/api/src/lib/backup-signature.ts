/**
 * Assinatura de `backup_settings` e do pedido `connect` (docs/contrato-admin-backup.md, §"Assinatura: o
 * banco sozinho não manda no serviço"). A caixa lacrada (`sealed-box.ts`) protege a LEITURA dos segredos;
 * isto aqui protege a ESCRITA — sem ela, qualquer um com o papel `vuumbora_api` (que lacra com a chave
 * pública, legível) poderia forjar `backup_key_sealed`/`server_master_key_sealed`/um `connect` inteiro.
 *
 * A chave de assinatura nunca é gravada em lugar nenhum: deriva, toda vez, de `ADMIN_TOTP_ENCRYPTION_KEY`
 * (a API já tem a variável; o serviço de backup abre `server_master_key_sealed` e confere a impressão com a
 * identidade dele — `apps/backup/src/trust-store.ts`). As duas implementações têm que concordar byte a
 * byte: vetor de teste compartilhado em `docs/vetores/backup-settings-mac.json`. Implementação espelhada
 * em `apps/backup/src/backup-signature.ts`.
 */
import { createHmac, hkdfSync } from 'node:crypto';

const SIGNING_KEY_INFO = 'vuumbora-backup:assinatura:v1';

/**
 * `serverMasterKeyRaw` é o texto EXATO de `ADMIN_TOTP_ENCRYPTION_KEY` (base64, mas tratado aqui como
 * bytes UTF-8 do próprio texto, nunca decodificado) — usado como segredo de entrada do HKDF, nunca como
 * chave AES. Mesmo texto que `seal(..., 'server_master_key')` guarda lacrado para o serviço reabrir.
 */
export function deriveSigningKey(serverMasterKeyRaw: string): Buffer {
  if (!serverMasterKeyRaw) throw new Error('chave mestra do servidor ausente — não dá para derivar a chave de assinatura');
  return Buffer.from(hkdfSync('sha256', Buffer.from(serverMasterKeyRaw, 'utf8'), Buffer.alloc(0), SIGNING_KEY_INFO, 32));
}

export interface SettingsMacFields {
  readonly googleClientId: string | null;
  readonly googleClientSecretSealed: string | null;
  readonly backupKeySealed: string | null;
  readonly backupKeyFingerprint: string | null;
  readonly serverMasterKeySealed: string | null;
  /** `settings_version` em texto decimal: só cresce, e o serviço recusa linha mais antiga que a última aceita. */
  readonly settingsVersion: string;
}

function canonicalMac(signingKey: Buffer, pairs: ReadonlyArray<readonly [string, string | null]>): string {
  return createHmac('sha256', signingKey).update(JSON.stringify(pairs)).digest('hex');
}

/** Cobre exatamente os 6 campos do §"Assinatura" — ordem FIXA (mudar a ordem muda todo MAC já gravado). */
export function computeSettingsMac(signingKey: Buffer, fields: SettingsMacFields): string {
  return canonicalMac(signingKey, [
    ['google_client_id', fields.googleClientId],
    ['google_client_secret_sealed', fields.googleClientSecretSealed],
    ['backup_key_sealed', fields.backupKeySealed],
    ['backup_key_fingerprint', fields.backupKeyFingerprint],
    ['server_master_key_sealed', fields.serverMasterKeySealed],
    ['settings_version', fields.settingsVersion],
  ]);
}

export interface ConnectMacFields {
  readonly code: string;
  readonly redirectUri: string;
  readonly requestedBy: string;
}

/** Amarra `code`/`redirectUri` do payload de `connect` ao admin que iniciou (§"Assinatura", `connect`). */
export function computeConnectMac(signingKey: Buffer, fields: ConnectMacFields): string {
  return canonicalMac(signingKey, [
    ['purpose', 'backup_google_connect'],
    ['code', fields.code],
    ['redirectUri', fields.redirectUri],
    ['requestedBy', fields.requestedBy],
  ]);
}

/** Formato gravado em `backup_settings.settings_mac` — hex de 64 (SHA-256). Espelha o `CHECK` da migração 0069. */
export const SETTINGS_MAC_PATTERN = /^[0-9a-f]{64}$/;
