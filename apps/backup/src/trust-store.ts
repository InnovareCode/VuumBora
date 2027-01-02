/**
 * Confiança na assinatura de `backup_settings` (docs/contrato-admin-backup.md, §"Assinatura: o banco
 * sozinho não manda no serviço"). Nada aqui é aprendido do banco:
 * - QUEM assina vem da configuração do contêiner (`BACKUP_SIGNER_FINGERPRINT`). A chave candidata sai de
 *   `server_master_key_sealed`, mas só vale se a impressão dela for a configurada.
 * - A linha mais nova já aceita fica em `<BACKUPS_DIR>/.settings-version`: uma linha antiga, mesmo com
 *   assinatura legítima, não volta a valer.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { computeSettingsMac, deriveSigningKey, signerFingerprint, type SettingsMacFields } from './backup-signature.js';
import { logger } from './logger.js';

export class SettingsUntrustedError extends Error {
  constructor(message = 'A assinatura de backup_settings não confere; nenhuma ação usa segredo/credencial sem isso.') {
    super(message);
    this.name = 'SettingsUntrustedError';
  }
}

/** Impressão aceita + maior versão já vista. Um por processo. */
export interface TrustStore {
  readonly signerFingerprint: string | null;
  /** `null` = registro ilegível: recusa tudo da rotina nova até alguém olhar (a antiga segue). */
  lastVersion: bigint | null;
}

/** Fila por `TrustStore`: dois laços conferem configuração ao mesmo tempo, e o registro não pode andar para trás. */
const queues = new WeakMap<TrustStore, Promise<unknown>>();

const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

function versionFilePath(backupsDir: string): string {
  return path.join(backupsDir, '.settings-version');
}

/** Chamar UMA VEZ no boot (`main.ts`). Nunca derruba o serviço: a rotina antiga não depende daqui. */
export async function loadTrustStore(backupsDir: string, configuredFingerprint: string | null): Promise<TrustStore> {
  const fingerprint = configuredFingerprint?.trim().toLowerCase() ?? null;
  if (fingerprint !== null && !FINGERPRINT_PATTERN.test(fingerprint)) {
    logger.error('trust_store.fingerprint_invalid', { message: 'BACKUP_SIGNER_FINGERPRINT não tem 64 caracteres hexadecimais' });
  }
  const signer = fingerprint !== null && FINGERPRINT_PATTERN.test(fingerprint) ? fingerprint : null;
  try {
    const raw = (await fs.readFile(versionFilePath(backupsDir), 'utf8')).trim();
    if (!/^\d{1,18}$/.test(raw)) throw new Error('conteúdo inválido');
    return { signerFingerprint: signer, lastVersion: BigInt(raw) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { signerFingerprint: signer, lastVersion: 0n };
    logger.error('trust_store.version_unreadable', { message: (error as Error).message, file: versionFilePath(backupsDir) });
    return { signerFingerprint: signer, lastVersion: null };
  }
}

async function persistVersion(backupsDir: string, version: bigint): Promise<void> {
  const file = versionFilePath(backupsDir);
  const temp = `${file}.tmp`;
  await fs.mkdir(backupsDir, { recursive: true });
  await fs.writeFile(temp, version.toString(), { mode: 0o600 });
  await fs.rename(temp, file); // troca atômica: queda no meio não deixa registro pela metade
}

function sameHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Chamar ANTES de abrir qualquer segredo de `backup_settings` e antes de conferir o `mac` de um
 * `connect`. Devolve a chave de assinatura conferida, ou lança `SettingsUntrustedError`.
 */
export function ensureTrustedSettings(
  store: TrustStore,
  backupsDir: string,
  settingsMac: string | null,
  fields: SettingsMacFields,
  openServerMasterKeyRaw: () => string | null,
): Promise<Buffer> {
  const run = (queues.get(store) ?? Promise.resolve()).then(() => verifySettings(store, backupsDir, settingsMac, fields, openServerMasterKeyRaw));
  queues.set(store, run.catch(() => undefined));
  return run;
}

async function verifySettings(
  store: TrustStore,
  backupsDir: string,
  settingsMac: string | null,
  fields: SettingsMacFields,
  openServerMasterKeyRaw: () => string | null,
): Promise<Buffer> {
  if (!store.signerFingerprint) throw new SettingsUntrustedError('BACKUP_SIGNER_FINGERPRINT ausente ou inválida neste serviço.');
  if (store.lastVersion === null) throw new SettingsUntrustedError('O registro da última configuração aceita está ilegível.');
  if (settingsMac === null) throw new SettingsUntrustedError('A configuração ainda não foi assinada pelo painel.');

  let rawServerMasterKey: string | null;
  try {
    rawServerMasterKey = openServerMasterKeyRaw();
  } catch {
    throw new SettingsUntrustedError('server_master_key_sealed não abre com a chave deste serviço.');
  }
  if (!rawServerMasterKey) throw new SettingsUntrustedError('Falta server_master_key_sealed na configuração.');

  const candidate = deriveSigningKey(rawServerMasterKey);
  if (!sameHex(signerFingerprint(candidate), store.signerFingerprint)) {
    throw new SettingsUntrustedError('A configuração foi assinada por uma chave que este serviço não reconhece.');
  }
  if (!sameHex(computeSettingsMac(candidate, fields), settingsMac)) throw new SettingsUntrustedError();

  const version = BigInt(fields.settingsVersion);
  if (version < store.lastVersion) {
    throw new SettingsUntrustedError('A configuração é mais antiga que a última aceita. Salve as credenciais e gere a chave de novo no painel.');
  }
  if (version > store.lastVersion) {
    await persistVersion(backupsDir, version);
    store.lastVersion = version;
  }
  return candidate;
}
