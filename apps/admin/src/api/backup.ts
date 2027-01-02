import type { Result } from './result';
import type { StepUp } from './types';
import type { BackupFile, BackupKeyReveal, BackupOverview, BackupPage, BackupRequest, BackupRun, BackupScheduleInput, GoogleCredentialsInput } from './backupTypes';
import { createHttpRequester } from './client';
import {
  parseBackupFilePageResponse,
  parseBackupKeyRevealResponse,
  parseBackupOverviewResponse,
  parseBackupRequestResponse,
  parseBackupRunPageResponse,
  parseGoogleStartResponse,
  type Parsed,
} from './backupResponses';

/**
 * Cópia de segurança do banco (`/v1/admin/settings/backup`, só `dono`) — `docs/contrato-admin-backup.md`.
 * As mutações que iniciam trabalho assíncrono (copiar, conferir, testar, reconectar, atualizar a lista do
 * Drive) devolvem 202 com um `BackupRequest` ainda `queued`/`running`: quem chama consulta `getRequest`
 * a cada poucos segundos até `done`/`failed` — esta porta nunca espera isso por dentro.
 */
export interface BackupPort {
  getOverview(): Promise<Result<BackupOverview>>;
  listRuns(page: number): Promise<Result<BackupPage<BackupRun>>>;
  listFiles(page: number): Promise<Result<BackupPage<BackupFile>>>;
  getRequest(id: string): Promise<Result<BackupRequest>>;
  /** 409 `backup_incomplete` quando `enabled:true` mas falta algo em `missing`. */
  saveSchedule(input: BackupScheduleInput, stepUp: StepUp): Promise<Result<BackupOverview>>;
  saveGoogleCredentials(input: GoogleCredentialsInput, stepUp: StepUp): Promise<Result<BackupOverview>>;
  /** Abre o consentimento do Google numa aba nova — devolve só a URL, não navega sozinha. */
  startGoogleAuth(stepUp: StepUp): Promise<Result<{ readonly url: string }>>;
  /** Volta do Google: sem `stepUp` (a sessão já é a mesma de quem iniciou; o `state` é a prova). */
  finishGoogleAuth(code: string, state: string): Promise<Result<BackupRequest>>;
  disconnectGoogle(stepUp: StepUp): Promise<Result<BackupRequest>>;
  /** 409 `backup_key_exists` se já existe chave e `replace` é `false`. */
  generateOrReplaceKey(replace: boolean, stepUp: StepUp): Promise<Result<BackupKeyReveal>>;
  runBackup(): Promise<Result<BackupRequest>>;
  /** `fileId` ausente = confere a cópia mais recente do Drive. */
  verifyBackup(fileId?: string): Promise<Result<BackupRequest>>;
  testConnection(): Promise<Result<BackupRequest>>;
  refreshFiles(): Promise<Result<BackupRequest>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta de backup incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpBackupAdapter(baseUrl: string): BackupPort {
  const request = createHttpRequester(baseUrl);
  const withStepUp = (stepUp: StepUp) => ({ stepUp: { password: stepUp.password, code: stepUp.code } });

  return {
    async getOverview() {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup' });
      return finish(result, parseBackupOverviewResponse);
    },
    async listRuns(page) {
      const result = await request<unknown>({ path: `/v1/admin/settings/backup/runs?page=${page}` });
      return finish(result, parseBackupRunPageResponse);
    },
    async listFiles(page) {
      const result = await request<unknown>({ path: `/v1/admin/settings/backup/files?page=${page}` });
      return finish(result, parseBackupFilePageResponse);
    },
    async getRequest(id) {
      const result = await request<unknown>({ path: `/v1/admin/settings/backup/requests/${encodeURIComponent(id)}` });
      return finish(result, parseBackupRequestResponse);
    },
    async saveSchedule(input, stepUp) {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup', method: 'POST', body: { ...input, ...withStepUp(stepUp) } });
      return finish(result, parseBackupOverviewResponse);
    },
    async saveGoogleCredentials(input, stepUp) {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup/google/credentials', method: 'POST', body: { ...input, ...withStepUp(stepUp) } });
      return finish(result, parseBackupOverviewResponse);
    },
    async startGoogleAuth(stepUp) {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup/google/start', method: 'POST', body: withStepUp(stepUp) });
      return finish(result, parseGoogleStartResponse);
    },
    async finishGoogleAuth(code, state) {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup/google/finish', method: 'POST', body: { code, state } });
      return finish(result, parseBackupRequestResponse);
    },
    async disconnectGoogle(stepUp) {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup/google/disconnect', method: 'POST', body: withStepUp(stepUp) });
      return finish(result, parseBackupRequestResponse);
    },
    async generateOrReplaceKey(replace, stepUp) {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup/key', method: 'POST', body: { replace, ...withStepUp(stepUp) } });
      return finish(result, parseBackupKeyRevealResponse);
    },
    async runBackup() {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup/run', method: 'POST', body: {} });
      return finish(result, parseBackupRequestResponse);
    },
    async verifyBackup(fileId) {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup/verify', method: 'POST', body: fileId ? { fileId } : {} });
      return finish(result, parseBackupRequestResponse);
    },
    async testConnection() {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup/test-connection', method: 'POST', body: {} });
      return finish(result, parseBackupRequestResponse);
    },
    async refreshFiles() {
      const result = await request<unknown>({ path: '/v1/admin/settings/backup/files/refresh', method: 'POST', body: {} });
      return finish(result, parseBackupRequestResponse);
    },
  };
}
