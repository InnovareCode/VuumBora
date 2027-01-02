/** Variáveis de ambiente do serviço de backup. Só o essencial: o resto mora no banco (docs/contrato-admin-backup.md). */

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(`[backup] variável de ambiente ${name} ausente`);
  }
  return value;
}

function optional(name: string): string | null {
  const value = process.env[name];
  return value && value.trim() !== '' ? value : null;
}

function optionalInt(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export const env = {
  /** Conexão do banco, conta DONA (não o papel restrito vuumbora_api): o serviço lê/escreve as tabelas backup_*. */
  DATABASE_URL: required('DATABASE_URL'),
  /** Onde fica a chave privada do serviço e a cópia local de trabalho (scratch do dump/tar). */
  BACKUPS_DIR: optional('BACKUPS_DIR') ?? '/backups',
  /** Pasta montada só leitura com os documentos dos motoristas (ausente = documents_available=false). */
  DOCUMENTS_DIR: optional('DOCUMENTS_DIR') ?? '/documentos',
  /**
   * Impressão (64 hex) da única chave de assinatura aceita — `node scripts/impressao-assinatura.mjs` no
   * contêiner da API. Não é segredo. Ausente = a rotina nova recusa tudo; a antiga não depende dela.
   */
  SIGNER_FINGERPRINT: optional('BACKUP_SIGNER_FINGERPRINT'),
  /** Versão publicada em backup_service.version — só informativo, não afeta decisão nenhuma. */
  SERVICE_VERSION: optional('SERVICE_VERSION') ?? '1.0.0',
  /** Intervalo do laço principal (ms). Default curto o bastante para o heartbeat não ficar "sem sinal" à toa. */
  /** De quanto em quanto tempo o serviço confere se o painel salvou configuração nova. */
  SETTINGS_WATCH_INTERVAL_MS: optionalInt('BACKUP_SETTINGS_WATCH_INTERVAL_MS', 1_000),
  TICK_INTERVAL_MS: optionalInt('BACKUP_TICK_INTERVAL_MS', 15_000),

  // --- rotina antiga (legado), variáveis que já existem em produção hoje (docs/backup-e-restauracao.md) ---
  LEGACY_BACKUP_PASSPHRASE: optional('BACKUP_PASSPHRASE'),
  LEGACY_RCLONE_REMOTE: optional('RCLONE_REMOTE'),
  LEGACY_RETENTION_DAYS: optional('RETENTION_DAYS') ?? '14',
  LEGACY_HEALTHCHECK_URL: optional('HEALTHCHECK_URL'),
  /** Caminho do script antigo, para poder trocar em teste sem mexer no ambiente real. */
  LEGACY_SCRIPT_PATH: optional('BACKUP_LEGACY_SCRIPT_PATH') ?? '/opt/backup/backup-postgres.sh',
};
