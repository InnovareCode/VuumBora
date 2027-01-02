/**
 * Regras puras do serviço de backup (sem banco, sem rede, sem disco): fáceis de testar, e é aqui
 * que se decide o que vira incidente às 3 da manhã. Abordagem portada do InnoChat
 * (`src/modules/backup/policy.ts`), adaptada ao contrato do VuumBora
 * (docs/contrato-admin-backup.md).
 */

export type BackupErrorCode =
  | 'google_denied'
  | 'google_client_invalid'
  | 'google_no_refresh_token'
  | 'google_revoked'
  | 'google_quota'
  | 'network'
  | 'dump_failed'
  | 'documents_failed'
  | 'key_missing'
  | 'key_mismatch'
  | 'file_corrupt'
  | 'no_backup'
  | 'service_key_changed'
  | 'busy'
  | 'unknown';

export type MissingPiece = 'google_credentials' | 'google_connection' | 'key';

export type SettingsFields = {
  enabled: boolean;
  hourLocal: number;
  retentionDays: number;
  includeDocuments: boolean;
  googleClientId: string | null;
  googleClientSecretSealed: string | null;
  backupKeySealed: string | null;
  activatedAt: Date | null;
};

export type GoogleConnectionFields = {
  status: 'disconnected' | 'connected' | 'revoked';
  refreshTokenSealed: string | null;
  folderId: string | null;
};

/** Brasil não tem horário de verão desde 2019: o deslocamento de Brasília é fixo. */
export const BRASILIA_UTC_OFFSET_HOURS = 3;
/** Hora fixa (UTC) da rotina antiga — a mesma de sempre (06:00 UTC = 03:00 em Natal). */
export const LEGACY_SLOT_UTC_HOUR = 6;
/** Se o processo estava fora do ar na hora marcada, ainda cobre o dia até este tempo depois. */
export const CATCH_UP_MS = 12 * 60 * 60 * 1000;
/** Conferência automática da cópia mais recente, no máximo 1x por semana. */
export const VERIFY_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
/** `backup_runs`/`backup_requests` em `running` mais velho que isto morreu no meio (processo caiu). */
export const STALE_RUNNING_MS = 2 * 60 * 60 * 1000;

/** O que falta para o modo novo funcionar (sem contar `service`, que é óbvio de dentro do próprio serviço). */
export function missingPieces(settings: SettingsFields, connection: GoogleConnectionFields): MissingPiece[] {
  const missing: MissingPiece[] = [];
  if (!settings.googleClientId || !settings.googleClientSecretSealed) missing.push('google_credentials');
  if (connection.status !== 'connected' || !connection.refreshTokenSealed || !connection.folderId) missing.push('google_connection');
  if (!settings.backupKeySealed) missing.push('key');
  return missing;
}

export type BackupMode = 'new' | 'legacy' | 'none';

/**
 * Qual rotina roda hoje. "Desligado pelo dono" (already ativou uma vez e depois desligou) é o
 * único caso em que NADA roda — incompleto, ou nunca ativado, cai na rotina antiga: o dia nunca
 * fica sem cópia (docs/contrato-admin-backup.md §Cópia, "Transição").
 */
export function decideMode(settings: SettingsFields, connection: GoogleConnectionFields): { mode: BackupMode; missing: MissingPiece[] } {
  const missing = missingPieces(settings, connection);
  if (settings.activatedAt && !settings.enabled) return { mode: 'none', missing };
  if (missing.length > 0 || !settings.enabled) return { mode: 'legacy', missing };
  return { mode: 'new', missing: [] };
}

/** Início do horário marcado mais recente que já chegou, em UTC. `hourLocal` é hora de Brasília. */
export function latestLocalSlotStart(hourLocal: number, now: Date): Date {
  const targetUtcHour = (hourLocal + BRASILIA_UTC_OFFSET_HOURS) % 24;
  return latestUtcSlotStart(targetUtcHour, now);
}

export function latestUtcSlotStart(utcHour: number, now: Date): Date {
  const slot = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour, 0, 0, 0));
  if (slot.getTime() > now.getTime()) slot.setTime(slot.getTime() - 24 * 60 * 60 * 1000);
  return slot;
}

/**
 * O backup agendado do dia está devido? Sim quando já passou o horário marcado, ainda estamos na
 * folga de recuperação, e não houve tentativa AGENDADA desde esse horário. `lastScheduledAttemptAt`
 * vem do histórico (`backup_runs` com o `trigger` apropriado) — um backup manual não conta, senão
 * uma cópia manual à tarde faria o sistema pular a madrugada seguinte.
 */
export function isDueAtSlot(slotStart: Date, now: Date, lastScheduledAttemptAt: Date | null): boolean {
  if (now.getTime() - slotStart.getTime() >= CATCH_UP_MS) return false;
  return !lastScheduledAttemptAt || lastScheduledAttemptAt.getTime() < slotStart.getTime();
}

export function isNewCopyDue(settings: Pick<SettingsFields, 'hourLocal'>, now: Date, lastScheduledCopyAttemptAt: Date | null): boolean {
  return isDueAtSlot(latestLocalSlotStart(settings.hourLocal, now), now, lastScheduledCopyAttemptAt);
}

export function isLegacyDue(now: Date, lastLegacyAttemptAt: Date | null): boolean {
  return isDueAtSlot(latestUtcSlotStart(LEGACY_SLOT_UTC_HOUR, now), now, lastLegacyAttemptAt);
}

export function isVerifyDue(lastVerifyAt: Date | null, now: Date): boolean {
  return !lastVerifyAt || now.getTime() - lastVerifyAt.getTime() >= VERIFY_INTERVAL_MS;
}

/** `vuumbora-AAAAMMDDTHHMMSSZ.vbk`, UTC (contrato §Cópia). */
export function backupFileName(now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `vuumbora-${stamp}.vbk`;
}

/** É nosso arquivo (para a poda e para a listagem só considerarem o que é nosso)? */
export function isBackupFileName(name: string): boolean {
  return name.startsWith('vuumbora-') && name.endsWith('.vbk');
}

export type PruneCandidate = { id: string; createdAt: Date };

/**
 * Decide o que apagar na retenção. Duas guardas valem mais que a poda:
 * 1. o arquivo recém-enviado NUNCA é candidato;
 * 2. apagar todos os candidatos deixaria o destino sem NENHUM backup — nesse caso não apaga nada
 *    (é o caso do backup que parou de rodar há um mês: a poda diligente jogaria fora a última
 *    cópia que existe).
 */
export function decidePrune(items: PruneCandidate[], opts: { retentionDays: number; keep: string | null; now?: Date }): string[] {
  if (!opts.keep) return [];
  const limit = (opts.now ?? new Date()).getTime() - opts.retentionDays * 24 * 60 * 60 * 1000;
  const old = items.filter((i) => i.id !== opts.keep && i.createdAt.getTime() < limit);
  if (old.length === 0 || old.length >= items.length) return [];
  return old.map((i) => i.id);
}

/** `running` mais velho que `STALE_RUNNING_MS` é de um processo que já morreu (reinício no meio). */
export function isStaleRunning(startedAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - startedAt.getTime() >= STALE_RUNNING_MS;
}

/** Quantas tabelas com dados o índice do dump lista (`pg_restore --list`). */
export function countTablesWithData(restoreList: string): number {
  return (restoreList.match(/TABLE DATA/g) ?? []).length;
}

/** Variáveis de ambiente para o `pg_dump`/`pg_restore`. A senha vai por ENV: argumento de processo é legível por `ps`. */
export function pgEnvFromUrl(databaseUrl: string): Record<string, string> {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL inválida: não deu para interpretar o endereço do banco.');
  }
  const env: Record<string, string> = {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')) || 'postgres',
  };
  if (url.username) env['PGUSER'] = decodeURIComponent(url.username);
  if (url.password) env['PGPASSWORD'] = decodeURIComponent(url.password);
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode) env['PGSSLMODE'] = sslmode;
  return env;
}

/** Recorta `errorDetail` para caber em `backup_runs.error_detail varchar(300)`, sem segredo (quem chama garante isso). */
export function truncateErrorDetail(text: string, max = 300): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
