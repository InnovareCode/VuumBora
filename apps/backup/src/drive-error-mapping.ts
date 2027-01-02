/** Traduz a causa classificada do Drive (`FailureCategory`) para o código do contrato (`BackupErrorCode`). */
import { DriveFailure, type FailureCategory } from './drive.js';
import type { BackupErrorCode } from './policy.js';

const MAP: Record<FailureCategory, BackupErrorCode> = {
  oauth_client_invalid: 'google_client_invalid',
  oauth_disconnected: 'google_revoked',
  folder: 'network', // pasta sumiu/sem permissão: não tem remediação automática, mas não é um código à parte no contrato
  quota: 'google_quota',
  network: 'network',
  unknown: 'unknown',
};

export function backupErrorCodeOf(error: unknown): BackupErrorCode {
  if (error instanceof DriveFailure) return MAP[error.category];
  return 'unknown';
}
