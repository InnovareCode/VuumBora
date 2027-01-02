/**
 * Leitura de `backup_settings` já conferida (docs/contrato-admin-backup.md, §"Assinatura").
 *
 * O serviço observa a configuração num laço próprio e curto (`main.ts`): uma cópia demorada segura o
 * laço principal por minutos, e a configuração recém-salva precisa virar "a mais nova aceita" logo,
 * não só quando a cópia terminar.
 */
import { loadSettings, openServerMasterKeyRaw, settingsMacFieldsOf, type SettingsRow } from './context.js';
import { ensureTrustedSettings, SettingsUntrustedError, type TrustStore } from './trust-store.js';
import type { ServiceKeyPair } from './sealed-box.js';

function check(row: SettingsRow, identity: ServiceKeyPair, trust: TrustStore, backupsDir: string): Promise<Buffer> {
  return ensureTrustedSettings(trust, backupsDir, row.settings_mac, settingsMacFieldsOf(row), () => openServerMasterKeyRaw(row, identity));
}

/** Registra a configuração atual, se ela conferir. Linha recusada não é erro aqui: quem precisar dela recusa de novo. */
export async function observeSettings(identity: ServiceKeyPair, trust: TrustStore, backupsDir: string): Promise<void> {
  const row = await loadSettings();
  if (row.settings_mac === null) return;
  await check(row, identity, trust, backupsDir).catch((error: unknown) => {
    if (!(error instanceof SettingsUntrustedError)) throw error;
  });
}

/**
 * Linha + chave de assinatura, ou `SettingsUntrustedError`. Se o dono salvou no painel entre a leitura e
 * a conferência, a linha lida ficou para trás sem nada de errado: lê de novo uma vez antes de recusar.
 */
export async function loadTrustedSettings(
  identity: ServiceKeyPair,
  trust: TrustStore,
  backupsDir: string,
  load: () => Promise<SettingsRow> = loadSettings,
): Promise<{ settingsRow: SettingsRow; signingKey: Buffer }> {
  const first = await load();
  try {
    return { settingsRow: first, signingKey: await check(first, identity, trust, backupsDir) };
  } catch (error) {
    if (!(error instanceof SettingsUntrustedError)) throw error;
    const second = await load();
    if (String(second.settings_version) === String(first.settings_version)) throw error;
    return { settingsRow: second, signingKey: await check(second, identity, trust, backupsDir) };
  }
}
