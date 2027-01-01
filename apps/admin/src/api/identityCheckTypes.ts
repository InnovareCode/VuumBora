import type { AdminRole } from './types';
import { DOCUMENT_REVIEW_ROLES } from './documentReviewTypes';

/**
 * Conferência de selfie do motorista — contrato `docs/contrato-foto-motorista.md`, seção "Painel".
 * ESPELHO manual (mesmo motivo de não importar `@vuumbora/api-client/admin` em runtime que o cabeçalho
 * de `documentReviewTypes.ts` documenta — Dockerfile/COPY, `Result` próprio deste painel).
 *
 * O servidor está sendo feito em paralelo (Vega): estes tipos seguem o contrato já fechado, não uma
 * implementação já no ar.
 */

/** Mesmo papel de quem revisa documento: é quem compara CPF/CNH contra o arquivo, e agora também a selfie. */
export const IDENTITY_CHECK_ROLES: readonly AdminRole[] = DOCUMENT_REVIEW_ROLES;

/** `passenger_report` sempre aparece antes na fila (contrato) — é avisado por um passageiro, não de rotina. */
export const IDENTITY_CHECK_REASONS = ['periodic', 'passenger_report'] as const;
export type IdentityCheckReason = (typeof IDENTITY_CHECK_REASONS)[number];

export const IDENTITY_DECISIONS = ['match', 'unclear', 'different_person'] as const;
export type IdentityDecision = (typeof IDENTITY_DECISIONS)[number];

/** Item da fila. Ordem do servidor: `passenger_report` primeiro, depois a mais antiga — a tela não reordena. */
export interface AdminIdentityCheckSummary {
  readonly checkId: string;
  readonly driverId: string;
  readonly driverName: string;
  readonly reason: IdentityCheckReason;
  /** ISO 8601 — quando o motorista enviou a selfie. */
  readonly submittedAt: string;
}

/** `GET /v1/admin/identity-checks`: só as que esperam conferência, até 50 — sem paginação (fila curta). */
export interface IdentityCheckListPage {
  readonly items: readonly AdminIdentityCheckSummary[];
}

/**
 * `POST /v1/admin/identity-checks/:id/view`: auditado no servidor, igual à visualização de documento
 * (N5) — pedido só no clique de abrir a conferência, nunca pré-carregado. Vale até 5 min (300 s).
 */
export interface IdentityCheckViewResult {
  readonly selfieUrl: string;
  /** `null`: o motorista está sem foto de perfil aprovada (não deveria acontecer — a tela cobre mesmo assim). */
  readonly photoUrl: string | null;
  readonly expiresAt: string;
}

export interface IdentityCheckDecisionResult {
  readonly checkId: string;
  readonly decision: IdentityDecision;
}
