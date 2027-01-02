/**
 * Regra de negócio de Configurações > Backup (`docs/contrato-admin-backup.md`). A API nunca fala com o
 * Google e nunca abre segredo (isso é do serviço `apps/backup`, conta dona) — aqui só se configura, se
 * pede (fila `backup_requests`) e se lê o que o serviço já escreveu.
 *
 * Mutações sensíveis (agendamento, credencial do Google, gerar/trocar chave, desconectar) exigem
 * step-up (senha + TOTP do dono), igual a toda configuração sensível do painel
 * (`admin-email-settings-service.ts`). `POST /google/finish` é a exceção deliberada (só ao STEP-UP,
 * continua exigindo sessão + CSRF como qualquer mutação): é um retorno de redirecionamento do PRÓPRIO
 * Google, autenticado pelo par (nonce de 10 min + sessão do admin que iniciou), não uma mutação que o
 * dono digitou — pedir senha de novo no meio do redirect não defende nada a mais.
 *
 * Auditoria em `admin_audit_log` nunca leva segredo (client secret, chave de backup, código OAuth,
 * refresh token) — só "definido/trocado", fingerprint e metadados, mesmo padrão de `email_settings.*`.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import type { AdminUser } from '../domain/admin.js';
import {
  computeHealth,
  computeMissing,
  isServiceOnline,
  type BackupErrorCode,
  type BackupHealth,
  type GoogleFinishInput,
  type MissingPiece,
  type SaveBackupSettingsInput,
  type SaveGoogleCredentialsInput,
  type StepUpInput,
} from '../domain/backup-settings.js';
import type { TwoFactorConfig } from '../domain/two-factor.js';
import { computeConnectMac, computeSettingsMac, deriveSigningKey, type SettingsMacFields } from '../lib/backup-signature.js';
import { decodeServicePublicKey, seal } from '../lib/sealed-box.js';
import { newOpaqueToken, sha256Hex } from '../lib/token-crypto.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import {
  backupFileExists,
  findBackupRequestById,
  findBackupService,
  findBackupSettings,
  findGoogleConnection,
  findLastSuccessfulRun,
  insertBackupRequest,
  insertOauthState,
  consumeOauthState,
  peekOauthState,
  listBackupFiles,
  listBackupRuns,
  listOpenBackupRequests,
  saveBackupKey,
  saveBackupSettings,
  saveGoogleCredentials as saveGoogleCredentialsRepo,
  OpenRequestExistsError,
  type BackupFileRow,
  type BackupRequestKind,
  type BackupRequestRow,
  type BackupRunRow,
} from '../repositories/backup-repository.js';
import { verifyStepUp, type StepUpOutcome } from './admin-two-factor-service.js';

export type StepUpFailure = Exclude<StepUpOutcome, { kind: 'ok' }>;

export interface BackupAlertLog {
  warn(obj: Record<string, unknown>): void;
}

export interface BackupServiceContext {
  readonly ipAddress: string | null;
  readonly twoFactor?: TwoFactorConfig;
  readonly log?: BackupAlertLog;
  /** `<origem do painel>/settings/backup` — primeira de `ADMIN_ALLOWED_ORIGINS`. Injetável para teste. */
  readonly panelOrigin: string;
  /** `ADMIN_TOTP_ENCRYPTION_KEY` bruto (base64); `null` = sem chave configurada, backup segue sem `server_master_key`. */
  readonly serverMasterKey: string | null;
  readonly now?: () => Date;
}

function runStepUp(pool: Pool, admin: AdminUser, stepUp: StepUpInput, context: BackupServiceContext, purpose: string): Promise<StepUpOutcome> {
  if (!context.twoFactor) return Promise.resolve({ kind: 'two_factor_unavailable' });
  return verifyStepUp(pool, admin, stepUp, { ipAddress: context.ipAddress }, context.twoFactor, purpose);
}

/**
 * A chave de assinatura (§"Assinatura") deriva de `ADMIN_TOTP_ENCRYPTION_KEY` — SEM ela, nenhuma rota
 * que assina `backup_settings` pode gravar (o serviço não teria como conferir depois).
 * `null` = rotina chamou sem ter checado antes; é sempre um bug de quem chamou, nunca um estado válido.
 */
function requireSigningKey(context: Pick<BackupServiceContext, 'serverMasterKey'>): Buffer | null {
  return context.serverMasterKey ? deriveSigningKey(context.serverMasterKey) : null;
}

// ======================================================================================================
// Visão (GET /settings/backup)
// ======================================================================================================

export interface BackupRunView {
  readonly id: string;
  readonly kind: 'copy' | 'verify';
  readonly trigger: 'scheduled' | 'manual' | 'legacy';
  readonly status: 'running' | 'success' | 'failed';
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly sizeBytes: number | null;
  readonly tablesCount: number | null;
  readonly documentsCount: number | null;
  readonly fileName: string | null;
  readonly keyFingerprint: string | null;
  readonly errorCode: BackupErrorCode | null;
  readonly errorDetail: string | null;
}

function runView(row: BackupRunRow): BackupRunView {
  return {
    id: row.id,
    kind: row.kind,
    trigger: row.trigger,
    status: row.status,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    sizeBytes: row.sizeBytes,
    tablesCount: row.tablesCount,
    documentsCount: row.documentsCount,
    fileName: row.fileName,
    keyFingerprint: row.keyFingerprint,
    errorCode: row.errorCode,
    errorDetail: row.errorDetail,
  };
}

export interface BackupRequestView {
  readonly id: string;
  readonly kind: BackupRequestKind;
  readonly status: 'queued' | 'running' | 'done' | 'failed';
  readonly errorCode: BackupErrorCode | null;
  readonly result: Record<string, unknown> | null;
}

function requestView(row: BackupRequestRow): BackupRequestView {
  return { id: row.id, kind: row.kind, status: row.status, errorCode: row.errorCode, result: row.result };
}

export interface BackupOverview {
  readonly health: BackupHealth;
  readonly service: { readonly online: boolean; readonly lastSeenAt: string | null; readonly documentsAvailable: boolean; readonly legacyActive: boolean };
  readonly schedule: { readonly enabled: boolean; readonly hourLocal: number; readonly retentionDays: number; readonly alertAfterHours: number; readonly includeDocuments: boolean; readonly nextRunAt: string | null };
  readonly google: { readonly clientId: string | null; readonly hasClientSecret: boolean; readonly redirectUri: string; readonly status: 'disconnected' | 'connected' | 'revoked'; readonly email: string | null; readonly connectedAt: string | null };
  readonly key: { readonly fingerprint: string | null; readonly createdAt: string | null; readonly needsNewKey: boolean };
  readonly lastSuccess: BackupRunView | null;
  readonly lastVerify: BackupRunView | null;
  readonly openRequests: BackupRequestView[];
  readonly missing: MissingPiece[];
}

export const REDIRECT_PATH = '/settings/backup';

function redirectUriOf(panelOrigin: string): string {
  return `${panelOrigin}${REDIRECT_PATH}`;
}

/** Brasília, sem horário de verão. Mesmo valor de `BRASILIA_UTC_OFFSET_HOURS` em `apps/backup/src/policy.ts`. */
const BRASILIA_UTC_OFFSET_HOURS = 3;

/** Próxima hora configurada (`hourLocal`, hora de Brasília) a partir de `now` — só informativo na tela, nunca usado para agendar de verdade (isso é do serviço). */
export function nextRunAtOf(hourLocal: number, now: Date): string {
  const hourUtc = (hourLocal + BRASILIA_UTC_OFFSET_HOURS) % 24;
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, 0, 0, 0));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString();
}

export async function getBackupOverview(pool: Pool, context: Pick<BackupServiceContext, 'panelOrigin' | 'now'>): Promise<BackupOverview> {
  const now = (context.now ?? (() => new Date()))();
  const [service, settings, google, lastSuccess, lastVerify, openRequests] = await Promise.all([
    findBackupService(pool),
    findBackupSettings(pool),
    findGoogleConnection(pool),
    findLastSuccessfulRun(pool, 'copy'),
    findLastSuccessfulRun(pool, 'verify'),
    listOpenBackupRequests(pool),
  ]);
  const missing = computeMissing(service, settings, google);
  const health = computeHealth(service, settings, lastSuccess?.finishedAt ?? null, now);
  const serviceOnline = health !== 'service_down';

  return {
    health,
    service: { online: serviceOnline, lastSeenAt: service.heartbeatAt?.toISOString() ?? null, documentsAvailable: service.documentsAvailable, legacyActive: service.legacyActive },
    schedule: {
      enabled: settings.enabled,
      hourLocal: settings.hourLocal,
      retentionDays: settings.retentionDays,
      alertAfterHours: settings.alertAfterHours,
      includeDocuments: settings.includeDocuments,
      nextRunAt: settings.enabled ? nextRunAtOf(settings.hourLocal, now) : null,
    },
    google: {
      clientId: settings.googleClientId,
      hasClientSecret: settings.googleClientSecretSealed !== null,
      redirectUri: redirectUriOf(context.panelOrigin),
      status: google.status,
      email: google.email,
      connectedAt: google.connectedAt?.toISOString() ?? null,
    },
    key: { fingerprint: settings.backupKeyFingerprint, createdAt: settings.backupKeyCreatedAt?.toISOString() ?? null, needsNewKey: settings.backupKeySealed === null },
    lastSuccess: lastSuccess ? runView(lastSuccess) : null,
    lastVerify: lastVerify ? runView(lastVerify) : null,
    openRequests: openRequests.map(requestView),
    missing,
  };
}

// ======================================================================================================
// POST /settings/backup
// ======================================================================================================

export type SaveOutcome =
  | { readonly kind: 'saved'; readonly view: BackupOverview }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'incomplete'; readonly missing: MissingPiece[] };

export async function saveBackupSchedule(pool: Pool, admin: AdminUser, input: SaveBackupSettingsInput, context: BackupServiceContext): Promise<SaveOutcome> {
  const stepUp = await runStepUp(pool, admin, input.stepUp, context, 'backup_settings.update');
  if (stepUp.kind !== 'ok') return { kind: 'step_up_failed', failure: stepUp };

  if (input.enabled) {
    const [service, settings, google] = await Promise.all([findBackupService(pool), findBackupSettings(pool), findGoogleConnection(pool)]);
    const missing = computeMissing(service, settings, google);
    if (missing.length > 0) return { kind: 'incomplete', missing };
  }

  const before = await findBackupSettings(pool);
  await saveBackupSettings(pool, { enabled: input.enabled, hourLocal: input.hourLocal, retentionDays: input.retentionDays, alertAfterHours: input.alertAfterHours, includeDocuments: input.includeDocuments, adminId: admin.id });

  await insertAuditLog(pool, {
    adminId: admin.id,
    action: 'backup_settings.updated',
    targetType: 'backup_settings',
    targetId: '1',
    before: { enabled: before.enabled, hourLocal: before.hourLocal, retentionDays: before.retentionDays, alertAfterHours: before.alertAfterHours, includeDocuments: before.includeDocuments },
    after: { enabled: input.enabled, hourLocal: input.hourLocal, retentionDays: input.retentionDays, alertAfterHours: input.alertAfterHours, includeDocuments: input.includeDocuments, stepUp: 'password+totp' },
    ipAddress: context.ipAddress,
  });
  context.log?.warn({ event: 'backup_settings_changed', adminId: admin.id, enabled: input.enabled });

  return { kind: 'saved', view: await getBackupOverview(pool, context) };
}

// ======================================================================================================
// POST /settings/backup/google/credentials
// ======================================================================================================

export type GoogleCredentialsOutcome =
  | { readonly kind: 'saved'; readonly view: BackupOverview }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'service_offline' }
  | { readonly kind: 'signing_unavailable' };

export async function saveGoogleCredentials(pool: Pool, admin: AdminUser, input: SaveGoogleCredentialsInput, context: BackupServiceContext): Promise<GoogleCredentialsOutcome> {
  const stepUp = await runStepUp(pool, admin, input.stepUp, context, 'backup_settings.google_credentials');
  if (stepUp.kind !== 'ok') return { kind: 'step_up_failed', failure: stepUp };

  const signingKey = requireSigningKey(context);
  if (!signingKey) return { kind: 'signing_unavailable' };

  const [service, before] = await Promise.all([findBackupService(pool), findBackupSettings(pool)]);
  // `clientSecret` ausente: mantém o que já estava salvo (em branco não apaga, mesma regra do resto do
  // painel) — nunca um erro. Se nunca houve secret nenhum, `computeMissing` já cobre isso via
  // `google_credentials` em `missing` (§"Visão"); não é papel desta rota rejeitar por antecipação (o mock
  // do painel, `backupMock.ts`, também não rejeita aqui).
  if (input.clientSecret && service.publicKey === null) return { kind: 'service_offline' };

  const clientSecretSealed = input.clientSecret ? seal(input.clientSecret, decodeServicePublicKey(service.publicKey!), 'google_client_secret') : null;
  const computeMac = (fields: SettingsMacFields) => computeSettingsMac(signingKey, fields);
  // Sempre relacrada: depois de trocar ADMIN_TOTP_ENCRYPTION_KEY, a linha tem de carregar a chave atual.
  const serverMasterKeySealed = context.serverMasterKey && service.publicKey ? seal(context.serverMasterKey, decodeServicePublicKey(service.publicKey), 'server_master_key') : null;
  await saveGoogleCredentialsRepo(pool, { clientId: input.clientId, clientSecretSealed, serverMasterKeySealed, computeMac, adminId: admin.id });

  await insertAuditLog(pool, {
    adminId: admin.id,
    action: 'backup_settings.google_credentials_updated',
    targetType: 'backup_settings',
    targetId: '1',
    before: { clientIdConfigured: before.googleClientId !== null, hasClientSecret: before.googleClientSecretSealed !== null },
    after: { clientIdChanged: before.googleClientId !== input.clientId, secretChanged: input.clientSecret !== undefined, stepUp: 'password+totp' },
    ipAddress: context.ipAddress,
  });
  context.log?.warn({ event: 'backup_settings_changed', adminId: admin.id, field: 'google_credentials' });

  return { kind: 'saved', view: await getBackupOverview(pool, context) };
}

// ======================================================================================================
// POST /settings/backup/google/start, /google/finish, /google/disconnect
// ======================================================================================================

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export type GoogleStartOutcome =
  | { readonly kind: 'ok'; readonly url: string }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'incomplete'; readonly missing: MissingPiece[] };

export async function startGoogleAuth(pool: Pool, admin: AdminUser, stepUpInput: StepUpInput, context: BackupServiceContext): Promise<GoogleStartOutcome> {
  const stepUp = await runStepUp(pool, admin, stepUpInput, context, 'backup_settings.google_start');
  if (stepUp.kind !== 'ok') return { kind: 'step_up_failed', failure: stepUp };

  const settings = await findBackupSettings(pool);
  if (settings.googleClientId === null) return { kind: 'incomplete', missing: ['google_credentials'] };

  const nonce = newOpaqueToken();
  const expiresAt = new Date((context.now?.() ?? new Date()).getTime() + OAUTH_STATE_TTL_MS);
  await insertOauthState(pool, { nonceHash: sha256Hex(nonce), adminId: admin.id, expiresAt });

  const params = new URLSearchParams({
    client_id: settings.googleClientId,
    redirect_uri: redirectUriOf(context.panelOrigin),
    response_type: 'code',
    scope: GOOGLE_DRIVE_FILE_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state: nonce,
  });
  return { kind: 'ok', url: `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}` };
}

export type GoogleFinishOutcome =
  | { readonly kind: 'queued'; readonly request: BackupRequestView }
  | { readonly kind: 'state_invalid' }
  | { readonly kind: 'service_offline' }
  | { readonly kind: 'signing_unavailable' }
  | { readonly kind: 'busy' };

/**
 * NÃO tem step-up (ver cabeçalho do arquivo): a defesa é o par (desafio de 10 min amarrado ao admin +
 * sessão válida + CSRF, como qualquer mutação). Sem o desafio, um `code` roubado de outro fluxo nunca
 * gera um pedido `connect` — é a mesma amarração do nonce do login com Google.
 *
 * O payload leva também um `mac` (§"Assinatura", `connect`): sem ele, um `backup_requests` de kind
 * `connect` inserido direto no banco pelo papel `vuumbora_api` (sem passar por esta rota) lacraria um
 * `code`/`redirectUri` à vontade — a chave pública do serviço é legível — e o serviço trocaria o código
 * por um token de uma conta que o dono nunca autorizou. O `mac` amarra o payload ao admin que iniciou E
 * só quem tem a chave de assinatura (que não mora no banco) consegue calculá-lo.
 */
export async function finishGoogleAuth(pool: Pool, admin: AdminUser, input: GoogleFinishInput, context: BackupServiceContext): Promise<GoogleFinishOutcome> {
  const nonceHash = sha256Hex(input.state);
  // Só OLHA o state primeiro: um `state` alheio/forjado tem de dar SEMPRE `state_invalid`, nunca vazar se
  // o serviço está no ar ou não. Nenhuma das duas checagens abaixo consome nada ainda.
  if (!(await peekOauthState(pool, { nonceHash, adminId: admin.id }))) return { kind: 'state_invalid' };

  const signingKey = requireSigningKey(context);
  if (!signingKey) return { kind: 'signing_unavailable' };

  const service = await findBackupService(pool);
  // Checagem de LEITURA antes de tocar no desafio: sem isto, um retorno 503 "queimaria" o state (o Google
  // não manda o mesmo `code` duas vezes) e o dono teria de reiniciar o consentimento inteiro só porque o
  // serviço estava sem sinal por um instante.
  if (service.publicKey === null) return { kind: 'service_offline' };
  const recipientKey = decodeServicePublicKey(service.publicKey);
  const redirectUri = redirectUriOf(context.panelOrigin);
  const mac = computeConnectMac(signingKey, { code: input.code, redirectUri, requestedBy: admin.id });
  const payload = JSON.stringify({ code: input.code, redirectUri, mac });
  const payloadSealed = seal(payload, recipientKey, 'google_code');

  // Consumir o desafio e inserir o pedido NA MESMA transação: se `busy` (já há um `connect` em aberto)
  // desfaz tudo, e o state PERMANECE utilizável — exatamente a mesma decisão acima, pelo mesmo motivo.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const consumed = await consumeOauthState(client, { nonceHash, adminId: admin.id });
    if (!consumed) {
      await client.query('ROLLBACK');
      return { kind: 'state_invalid' };
    }
    const request = await insertBackupRequest(client, { kind: 'connect', payloadSealed, fileId: null, requestedBy: admin.id });
    await insertAuditLog(client, { adminId: admin.id, action: 'backup_settings.google_connect_requested', targetType: 'backup_requests', targetId: request.id, ipAddress: context.ipAddress });
    await client.query('COMMIT');
    return { kind: 'queued', request: requestView(request) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof OpenRequestExistsError) return { kind: 'busy' };
    throw err;
  } finally {
    client.release();
  }
}

export type DisconnectOutcome =
  | { readonly kind: 'queued'; readonly request: BackupRequestView }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'busy' };

export async function disconnectGoogle(pool: Pool, admin: AdminUser, stepUpInput: StepUpInput, context: BackupServiceContext): Promise<DisconnectOutcome> {
  const stepUp = await runStepUp(pool, admin, stepUpInput, context, 'backup_settings.google_disconnect');
  if (stepUp.kind !== 'ok') return { kind: 'step_up_failed', failure: stepUp };

  try {
    const request = await insertBackupRequest(pool, { kind: 'disconnect', payloadSealed: null, fileId: null, requestedBy: admin.id });
    await insertAuditLog(pool, { adminId: admin.id, action: 'backup_settings.google_disconnect_requested', targetType: 'backup_requests', targetId: request.id, ipAddress: context.ipAddress });
    return { kind: 'queued', request: requestView(request) };
  } catch (err) {
    if (err instanceof OpenRequestExistsError) return { kind: 'busy' };
    throw err;
  }
}

// ======================================================================================================
// POST /settings/backup/key
// ======================================================================================================

export interface BackupKeyMaterial {
  readonly key: string;
  readonly fingerprint: string;
  readonly createdAt: string;
  readonly fileName: string;
  readonly fileText: string;
}

export type BackupKeyOutcome =
  | { readonly kind: 'generated'; readonly material: BackupKeyMaterial }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'service_offline' }
  | { readonly kind: 'signing_unavailable' }
  | { readonly kind: 'already_exists' };

function keyMaterialText(key: string, fingerprint: string, createdAt: Date): string {
  return [
    'VuumBora — chave de backup',
    `Gerada em: ${createdAt.toISOString()}`,
    `Impressão: ${fingerprint}`,
    '',
    'Guarde este arquivo em um lugar seguro, fora deste servidor (ex.: um cofre de senhas). Sem ele, os',
    'backups cifrados com esta chave NUNCA abrem — nem o dono, nem o suporte, nem a InnovareCode conseguem',
    'recuperar um backup sem esta chave.',
    '',
    key,
    '',
  ].join('\n');
}

export async function generateOrReplaceBackupKey(pool: Pool, admin: AdminUser, input: { replace: boolean; stepUp: StepUpInput }, context: BackupServiceContext): Promise<BackupKeyOutcome> {
  const stepUp = await runStepUp(pool, admin, input.stepUp, context, 'backup_settings.key_generate');
  if (stepUp.kind !== 'ok') return { kind: 'step_up_failed', failure: stepUp };

  const signingKey = requireSigningKey(context);
  if (!signingKey) return { kind: 'signing_unavailable' };

  const [service, settings] = await Promise.all([findBackupService(pool), findBackupSettings(pool)]);
  if (service.publicKey === null) return { kind: 'service_offline' };
  if (settings.backupKeySealed !== null && !input.replace) return { kind: 'already_exists' };

  // A impressão digital é sobre os 32 BYTES crus, NUNCA sobre o texto base64url — é o que `apps/backup`
  // grava no cabeçalho do `.vbk` e compara ao abrir. Hashear a string trocada geraria uma impressão
  // diferente da do serviço, e toda cópia pareceria "chave antiga" mesmo sendo a certa.
  const keyBytes = randomBytes(32);
  const rawKey = keyBytes.toString('base64url');
  const fingerprint = createHash('sha256').update(keyBytes).digest('hex').slice(0, 8);
  const recipientKey = decodeServicePublicKey(service.publicKey);
  const backupKeySealed = seal(rawKey, recipientKey, 'backup_key');
  const serverMasterKeySealed = context.serverMasterKey ? seal(context.serverMasterKey, recipientKey, 'server_master_key') : null;
  const computeMac = (fields: SettingsMacFields) => computeSettingsMac(signingKey, fields);

  const after = await saveBackupKey(pool, { backupKeySealed, fingerprint, serverMasterKeySealed, computeMac, adminId: admin.id });
  const createdAt = after.backupKeyCreatedAt ?? (context.now?.() ?? new Date());

  await insertAuditLog(pool, {
    adminId: admin.id,
    action: settings.backupKeySealed === null ? 'backup_settings.key_generated' : 'backup_settings.key_replaced',
    targetType: 'backup_settings',
    targetId: '1',
    before: { previousFingerprint: settings.backupKeyFingerprint },
    after: { fingerprint, includesServerMasterKey: serverMasterKeySealed !== null, stepUp: 'password+totp' },
    ipAddress: context.ipAddress,
  });
  context.log?.warn({ event: 'backup_key_changed', adminId: admin.id, fingerprint });

  return {
    kind: 'generated',
    material: { key: rawKey, fingerprint, createdAt: createdAt.toISOString(), fileName: `vuumbora-backup-key-${fingerprint}.txt`, fileText: keyMaterialText(rawKey, fingerprint, createdAt) },
  };
}

// ======================================================================================================
// POST /run, /verify, /test-connection, /files/refresh
// ======================================================================================================

export type EnqueueOutcome =
  | { readonly kind: 'queued'; readonly request: BackupRequestView }
  | { readonly kind: 'incomplete'; readonly missing: MissingPiece[] }
  | { readonly kind: 'service_offline' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'file_not_found' };

/** `run`/`verify` precisam da pilha inteira (serviço + Google + chave); `test_connection`/`refresh_files` só de serviço + Google — não dá para testar a conexão ou listar arquivos sem ela, mas também não exigem chave de backup ainda gerada. */
function requiredFor(kind: BackupRequestKind): readonly MissingPiece[] {
  return kind === 'run' || kind === 'verify' ? (['service', 'google_credentials', 'google_connection', 'key'] as const) : (['service', 'google_credentials', 'google_connection'] as const);
}

export async function enqueueBackupRequest(pool: Pool, admin: AdminUser, kind: 'run' | 'verify' | 'test_connection' | 'refresh_files', fileId: string | null, context: BackupServiceContext): Promise<EnqueueOutcome> {
  const now = context.now?.() ?? new Date();
  const [service, settings, google] = await Promise.all([findBackupService(pool), findBackupSettings(pool), findGoogleConnection(pool)]);
  // Sinal velho (ou nunca houve) recusa ANTES de olhar o resto: sem isto, um `run`/`verify` ficaria
  // enfileirado para sempre num serviço morto, sem nenhum aviso imediato ao dono (§"Assinatura" não é o
  // único jeito de um processo caído causar dano silencioso).
  if (!isServiceOnline(service, now)) return { kind: 'service_offline' };
  const missing = computeMissing(service, settings, google).filter((piece) => requiredFor(kind).includes(piece) && piece !== 'service');
  if (missing.length > 0) return { kind: 'incomplete', missing };

  if (fileId !== null && !(await backupFileExists(pool, fileId))) return { kind: 'file_not_found' };

  try {
    const request = await insertBackupRequest(pool, { kind, payloadSealed: null, fileId, requestedBy: admin.id });
    await insertAuditLog(pool, { adminId: admin.id, action: `backup_settings.${kind}_requested`, targetType: 'backup_requests', targetId: request.id, after: fileId ? { fileId } : undefined, ipAddress: context.ipAddress });
    return { kind: 'queued', request: requestView(request) };
  } catch (err) {
    if (err instanceof OpenRequestExistsError) return { kind: 'busy' };
    throw err;
  }
}

// ======================================================================================================
// Leitura paginada e detalhe de pedido
// ======================================================================================================

export interface Page<T> {
  readonly items: T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export async function listRunsPage(pool: Pool, page: number, pageSize: number): Promise<Page<BackupRunView>> {
  const { items, total } = await listBackupRuns(pool, { page, pageSize });
  return { items: items.map(runView), page, pageSize, total };
}

export interface BackupFileView {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly sizeBytes: number | null;
  readonly keyFingerprint: string | null;
  readonly opensWithCurrentKey: boolean;
  readonly driveUrl: string;
}

function fileView(row: BackupFileRow, currentFingerprint: string | null): BackupFileView {
  return {
    id: row.driveId,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    sizeBytes: row.sizeBytes,
    keyFingerprint: row.keyFingerprint,
    opensWithCurrentKey: row.keyFingerprint !== null && row.keyFingerprint === currentFingerprint,
    driveUrl: `https://drive.google.com/file/d/${encodeURIComponent(row.driveId)}/view`,
  };
}

export async function listFilesPage(pool: Pool, page: number, pageSize: number): Promise<Page<BackupFileView>> {
  const [{ items, total }, settings] = await Promise.all([listBackupFiles(pool, { page, pageSize }), findBackupSettings(pool)]);
  return { items: items.map((row) => fileView(row, settings.backupKeyFingerprint)), page, pageSize, total };
}

export async function getBackupRequestView(pool: Pool, id: string): Promise<BackupRequestView | null> {
  const row = await findBackupRequestById(pool, id);
  return row ? requestView(row) : null;
}
