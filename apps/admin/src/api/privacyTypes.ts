import type { AdminRole } from './types';

/**
 * Fila LGPD (fase L0, `docs/arquitetura-antifraude-e-fila-lgpd.md` §B) — ESPELHO manual do contrato
 * `AdminPrivacyPort` (`@vuumbora/api-client/admin`), mesmo motivo de `fareTypes.ts` (o admin não importa
 * o pacote em runtime).
 *
 * Fase L0: `channel` SEMPRE `'email'` e `subjectKind` SEMPRE `'unidentified'` — vínculo com conta,
 * candidatura ou lista de espera é a fase L1 (ainda não existe). Verificação de identidade e execução
 * (exportar/corrigir/excluir) são as fases L1-L4. Nenhum campo deste espelho promete o que essas fases
 * ainda não têm.
 */
export const PRIVACY_QUEUE_ROLES: readonly AdminRole[] = ['dono', 'suporte'];

export function canManagePrivacyQueue(role: AdminRole | null | undefined): boolean {
  return !!role && PRIVACY_QUEUE_ROLES.includes(role);
}

export const PRIVACY_REQUEST_TYPES = [
  'confirmation',
  'access',
  'portability',
  'correction',
  'deletion',
  'sharing_info',
  'consent_revocation',
  'objection',
  'automated_review',
  'other',
] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];

/** Rótulo do pedido (§B2) — descreve o TIPO de pedido, nunca o que o sistema ainda não decidiu fazer com ele. */
export const PRIVACY_REQUEST_TYPE_LABEL: Readonly<Record<PrivacyRequestType, string>> = {
  confirmation: 'Confirmação de que há tratamento',
  access: 'Acesso aos dados',
  portability: 'Portabilidade dos dados',
  correction: 'Correção de dados',
  deletion: 'Eliminação ou anonimização',
  sharing_info: 'Com quem os dados são compartilhados',
  consent_revocation: 'Revogação de consentimento',
  objection: 'Oposição ao tratamento',
  automated_review: 'Revisão de decisão automatizada',
  other: 'Outro (fora da lista)',
};

/** Espelha o CHECK `privacy_requests_status_valid` (0050). */
export const PRIVACY_REQUEST_STATUSES = [
  'received',
  'identity_pending',
  'in_progress',
  'waiting_requester',
  'fulfilled',
  'partially_fulfilled',
  'refused',
  'withdrawn',
] as const;
export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number];

export const PRIVACY_REQUEST_STATUS_LABEL: Readonly<Record<PrivacyRequestStatus, string>> = {
  received: 'Recebido',
  identity_pending: 'Aguardando verificação de identidade',
  in_progress: 'Em andamento',
  waiting_requester: 'Aguardando o titular',
  fulfilled: 'Atendido',
  partially_fulfilled: 'Atendido parcialmente',
  refused: 'Recusado',
  withdrawn: 'O titular desistiu',
};

/** Calculado a cada resposta, NUNCA gravado (§B3). `due_soon` é ≤ 3 dias. */
export type PrivacyRequestDueStatus = 'on_time' | 'due_soon' | 'overdue';

export interface PrivacyRequestQueueInput {
  readonly status?: PrivacyRequestStatus;
  readonly type?: PrivacyRequestType;
  readonly due?: 'overdue' | 'soon';
  readonly cursor?: string;
  readonly limit?: number;
}

/** Sem `requesterEmail` nem `description` na lista — só o detalhe mostra (mesmo padrão de `DocumentReviewQueueItem`). */
export interface PrivacyRequestQueueItem {
  readonly id: string;
  readonly protocol: string;
  readonly type: PrivacyRequestType;
  readonly channel: 'email' | 'self_service' | 'app' | 'other';
  readonly subjectKind: 'account' | 'driver_application' | 'waitlist' | 'unidentified';
  readonly status: PrivacyRequestStatus;
  readonly receivedAt: string;
  readonly dueAt: string;
  readonly deadlineDaysApplied: number;
  readonly dueStatus: PrivacyRequestDueStatus;
  readonly createdAt: string;
}

export interface PrivacyRequestQueueResult {
  readonly items: readonly PrivacyRequestQueueItem[];
  readonly nextCursor: string | null;
}

/** `POST /v1/admin/privacy/requests` — registra pedido chegado por e-mail. Sem `Idempotency-Key` (fase L0). */
export interface CreatePrivacyRequestInput {
  readonly type: PrivacyRequestType;
  readonly requesterEmail: string;
  /** ≤ 2000 caracteres. */
  readonly description?: string;
  /** `AAAA-MM-DD` — o dia em que o e-mail CHEGOU, não o dia do registro no painel. */
  readonly receivedAt: string;
}

export interface PrivacyRequestEvent {
  readonly kind: string;
  readonly fromStatus: PrivacyRequestStatus | null;
  readonly toStatus: PrivacyRequestStatus | null;
  readonly adminId: string | null;
  readonly actor: 'admin' | 'system';
  readonly note: string | null;
  readonly createdAt: string;
}

/** `GET /v1/admin/privacy/requests/:id` — com e-mail do titular e a trilha completa. */
export interface PrivacyRequestDetail extends PrivacyRequestQueueItem {
  readonly requesterEmail: string;
  readonly description: string | null;
  readonly events: readonly PrivacyRequestEvent[];
}
