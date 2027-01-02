/**
 * Regra pura de Configurações > Backup (`docs/contrato-admin-backup.md`): validação dos campos e as
 * duas leituras derivadas que a tela precisa (`missing`, `health`) — sem I/O, testável sem banco.
 *
 * Os nomes dos erros de domínio (`BackupErrorCode`) espelham exatamente o `CHECK` de
 * `backup_runs.error_code`/`backup_requests.error_code` (migração 0069): um valor fora desta lista
 * nunca entraria no banco, então a validação aqui é só documentação — quem decide o valor de verdade é
 * o serviço (`apps/backup`), nunca esta API.
 */
import { z } from 'zod';
import { stepUpSchema } from './step-up.js';

export { stepUpSchema };
export type { StepUpInput } from './step-up.js';

export type BackupHealth = 'ok' | 'late' | 'never' | 'off' | 'service_down';

export type BackupErrorCode =
  | 'google_denied' | 'google_client_invalid' | 'google_no_refresh_token' | 'google_revoked' | 'google_quota'
  | 'network' | 'dump_failed' | 'documents_failed' | 'key_missing' | 'key_mismatch' | 'file_corrupt'
  | 'no_backup' | 'service_key_changed' | 'settings_untrusted' | 'busy' | 'unknown';

export type MissingPiece = 'service' | 'google_credentials' | 'google_connection' | 'key';

const blankToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

/**
 * Corpo de `POST /settings/backup` (salvar o agendamento). `includeDocuments`/`hourLocal`/etc. sempre
 * têm valor (a tela manda o estado inteiro do formulário, nunca um PATCH parcial) — só a reautenticação
 * é comum com as outras configurações sensíveis.
 */
export const saveBackupSettingsSchema = z
  .object({
    enabled: z.boolean(),
    hourLocal: z.coerce.number().int().min(0).max(23),
    retentionDays: z.coerce.number().int().min(1).max(365),
    alertAfterHours: z.coerce.number().int().min(25).max(720),
    includeDocuments: z.boolean(),
    stepUp: stepUpSchema,
  })
  .strict();

export type SaveBackupSettingsInput = z.infer<typeof saveBackupSettingsSchema>;

const CLIENT_ID_PATTERN = /^[\w.-]+\.apps\.googleusercontent\.com$/;
const noControlChars = (value: string) => !/[\u0000-\u001f\u007f]/.test(value);

/** `clientSecret` ausente/vazio = mantém o segredo já salvo (mesmo desenho da senha do SMTP). */
export const saveGoogleCredentialsSchema = z
  .object({
    clientId: z.string().trim().min(1).max(255).refine((v) => CLIENT_ID_PATTERN.test(v), 'Client ID do Google inválido.'),
    clientSecret: z.preprocess(blankToUndefined, z.string().max(512).refine(noControlChars, 'Caractere inválido.').optional()),
    stepUp: stepUpSchema,
  })
  .strict();

export type SaveGoogleCredentialsInput = z.infer<typeof saveGoogleCredentialsSchema>;

export const googleStartSchema = z.object({ stepUp: stepUpSchema }).strict();
export type GoogleStartInput = z.infer<typeof googleStartSchema>;

export const googleFinishSchema = z
  .object({
    code: z.string().trim().min(1).max(2048),
    state: z.string().trim().min(1).max(512),
  })
  .strict();
export type GoogleFinishInput = z.infer<typeof googleFinishSchema>;

export const googleDisconnectSchema = z.object({ stepUp: stepUpSchema }).strict();
export type GoogleDisconnectInput = z.infer<typeof googleDisconnectSchema>;

export const backupKeySchema = z.object({ replace: z.boolean().default(false), stepUp: stepUpSchema }).strict();
export type BackupKeyInput = z.infer<typeof backupKeySchema>;

/** `POST /run`/`/test-connection`/`/files/refresh`: corpo sempre vazio. */
export const emptyRequestSchema = z.object({}).strict();

/** `POST /verify`: `fileId` (o `drive_id` do catálogo) é o ÚNICO corpo que pode carregar um campo. */
export const verifyRequestSchema = z.object({ fileId: z.string().trim().min(1).max(200).optional() }).strict();
export type VerifyRequestInput = z.infer<typeof verifyRequestSchema>;

/** `?page=` de `GET /runs` e `GET /files`: 1-based; ausente ou inválido vira 1 (nunca 400 — é só paginação de leitura). */
export function parsePage(raw: unknown): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export const BACKUP_PAGE_SIZE = 10;

/** Estado mínimo de cada tabela-fonte que `computeMissing`/`computeHealth` precisam — sem depender do `pg`. */
export interface BackupServiceState {
  readonly publicKey: string | null;
  readonly heartbeatAt: Date | null;
}
export interface BackupSettingsState {
  readonly enabled: boolean;
  readonly alertAfterHours: number;
  readonly googleClientId: string | null;
  readonly googleClientSecretSealed: string | null;
  readonly backupKeySealed: string | null;
  readonly activatedAt: Date | null;
}
export interface BackupGoogleConnectionState {
  readonly status: 'disconnected' | 'connected' | 'revoked';
}

/** O que falta para o backup funcionar de ponta a ponta — usado no `missing` do overview e nas recusas `backup_incomplete`. */
export function computeMissing(service: BackupServiceState, settings: BackupSettingsState, google: BackupGoogleConnectionState): MissingPiece[] {
  const missing: MissingPiece[] = [];
  if (service.publicKey === null) missing.push('service');
  if (settings.googleClientId === null || settings.googleClientSecretSealed === null) missing.push('google_credentials');
  if (google.status !== 'connected') missing.push('google_connection');
  if (settings.backupKeySealed === null) missing.push('key');
  return missing;
}

/** Heartbeat mais velho que isto = serviço sem sinal (UI). O e-mail de alerta usa uma janela maior (30 min, §"E-mails") — são leituras diferentes do mesmo heartbeat. */
export const SERVICE_ONLINE_WINDOW_MS = 2 * 60 * 1000;

export function isServiceOnline(service: BackupServiceState, now: Date): boolean {
  return service.heartbeatAt !== null && now.getTime() - service.heartbeatAt.getTime() < SERVICE_ONLINE_WINDOW_MS;
}

/**
 * Saúde exibida no painel. `off` é só o desligamento EXPLÍCITO depois de ativar uma vez
 * (`activatedAt` preenchido e `enabled=false`, §"Cópia") — antes da primeira ativação a rotina legada
 * ainda roda sozinha, então o estado certo é `never`/`ok`/`late`, não `off`.
 */
export function computeHealth(
  service: BackupServiceState,
  settings: BackupSettingsState,
  lastSuccessfulCopyFinishedAt: Date | null,
  now: Date,
): BackupHealth {
  if (!isServiceOnline(service, now)) return 'service_down';
  if (settings.activatedAt !== null && !settings.enabled) return 'off';
  if (lastSuccessfulCopyFinishedAt === null) return 'never';
  const ageMs = now.getTime() - lastSuccessfulCopyFinishedAt.getTime();
  if (ageMs > settings.alertAfterHours * 60 * 60 * 1000) return 'late';
  return 'ok';
}
