import type { AdminRole } from './types';

/**
 * Cópia de segurança do banco (Configurações > Backup, `docs/contrato-admin-backup.md`) — ESPELHO manual
 * do contrato, mesmo motivo de `integrationsTypes.ts`/`dispatchSettingsTypes.ts`. Só `dono` lê e escreve
 * — `requireOwner`, preHandler próprio das rotas `/v1/admin/settings/backup`.
 */
export const BACKUP_ROLES: readonly AdminRole[] = ['dono'];

export type BackupHealth = 'ok' | 'late' | 'never' | 'off' | 'service_down';

/**
 * Motivo seguro de uma execução ou pedido que falhou — nunca prosa livre do fornecedor. `unknown` cobre
 * qualquer valor que o servidor venha a mandar e este painel ainda não conheça (falha fechada no texto,
 * não no tipo: `errorMessage` sempre tem uma frase para mostrar).
 */
export const BACKUP_ERROR_CODES = [
  'google_denied',
  'google_client_invalid',
  'google_no_refresh_token',
  'google_revoked',
  'google_quota',
  'network',
  'dump_failed',
  'documents_failed',
  'key_missing',
  'key_mismatch',
  'file_corrupt',
  'no_backup',
  'service_key_changed',
  'settings_untrusted',
  'busy',
  'unknown',
] as const;
export type BackupErrorCode = (typeof BACKUP_ERROR_CODES)[number];

export const BACKUP_MISSING_KEYS = ['service', 'google_credentials', 'google_connection', 'key'] as const;
export type BackupMissingKey = (typeof BACKUP_MISSING_KEYS)[number];

export interface BackupRun {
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
  /** Texto curto do servidor (até 300 caracteres), sem segredo — só acompanha `errorCode`. */
  readonly errorDetail: string | null;
}

export interface BackupFile {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly sizeBytes: number | null;
  /** `null` = arquivo de antes da cifra (formato antigo). */
  readonly keyFingerprint: string | null;
  /** `false` = a chave salva hoje não é a que cifrou este arquivo (trocou a chave depois). */
  readonly opensWithCurrentKey: boolean;
  readonly driveUrl: string;
}

export type BackupRequestKind = 'run' | 'verify' | 'test_connection' | 'connect' | 'disconnect' | 'refresh_files';
export type BackupRequestStatus = 'queued' | 'running' | 'done' | 'failed';

export interface BackupRequest {
  readonly id: string;
  /** String solta (não union fechada): o servidor pode acrescentar um tipo de pedido sem quebrar o parser. */
  readonly kind: string;
  readonly status: BackupRequestStatus;
  readonly errorCode: BackupErrorCode | null;
  readonly result: Readonly<Record<string, unknown>> | null;
}

export interface BackupOverview {
  readonly health: BackupHealth;
  readonly service: {
    readonly online: boolean;
    readonly lastSeenAt: string | null;
    readonly documentsAvailable: boolean;
    readonly legacyActive: boolean;
  };
  readonly schedule: {
    readonly enabled: boolean;
    readonly hourLocal: number;
    readonly retentionDays: number;
    readonly alertAfterHours: number;
    readonly includeDocuments: boolean;
    readonly nextRunAt: string | null;
  };
  readonly google: {
    readonly clientId: string | null;
    readonly hasClientSecret: boolean;
    readonly redirectUri: string;
    readonly status: 'disconnected' | 'connected' | 'revoked';
    readonly email: string | null;
    readonly connectedAt: string | null;
  };
  readonly key: {
    readonly fingerprint: string | null;
    readonly createdAt: string | null;
    readonly needsNewKey: boolean;
  };
  readonly lastSuccess: BackupRun | null;
  readonly lastVerify: BackupRun | null;
  readonly openRequests: readonly BackupRequest[];
  /** O que falta para o automático ligar e para "Fazer backup agora" valer como backup de verdade. */
  readonly missing: readonly BackupMissingKey[];
}

export interface BackupPage<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface BackupScheduleInput {
  readonly enabled: boolean;
  readonly hourLocal: number;
  readonly retentionDays: number;
  readonly alertAfterHours: number;
  readonly includeDocuments: boolean;
}

export interface GoogleCredentialsInput {
  readonly clientId: string;
  /** Ausente = mantém o segredo salvo (o mesmo "em branco não apaga" do resto do painel). */
  readonly clientSecret?: string;
}

/** Resposta de `POST /key` — aparece por inteiro UMA ÚNICA vez; o servidor nunca a devolve de novo. */
export interface BackupKeyReveal {
  readonly key: string;
  readonly fingerprint: string;
  readonly createdAt: string;
  readonly fileName: string;
  readonly fileText: string;
}
