import type { AdminRole } from './types';

/**
 * Fila LGPD (fases L0+L1, `docs/arquitetura-antifraude-e-fila-lgpd.md` §B) — ESPELHO manual do contrato
 * `AdminPrivacyPort` (`@vuumbora/api-client/admin`), mesmo motivo de `fareTypes.ts` (o admin não importa
 * o pacote em runtime).
 *
 * L1: buscar o titular por e-mail (conta, candidatura ou lista de espera), vincular ao pedido e verificar
 * identidade — por código de e-mail (só sujeito `account`) ou manualmente (nota obrigatória, só `dono`).
 * Execução (exportar/corrigir/excluir) continua L2-L4, fora deste espelho.
 */
export const PRIVACY_QUEUE_ROLES: readonly AdminRole[] = ['dono', 'suporte'];

export function canManagePrivacyQueue(role: AdminRole | null | undefined): boolean {
  return !!role && PRIVACY_QUEUE_ROLES.includes(role);
}

/**
 * Execução (fase L2-L4, aqui só `correctSubject`/L3) é SÓ `dono` (LG-D2) — `suporte` administra a fila
 * mas nunca executa. Mesmo nome e regra de `canExecutePrivacyRequest` (`@vuumbora/api-client/admin`),
 * espelhado aqui como o resto do contrato (o admin não importa o pacote em runtime).
 */
export function canExecutePrivacyRequest(role: AdminRole | null | undefined): boolean {
  return role === 'dono';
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

/** `identityMethod` só existe quando `verified`/`failed` (ausente = `null`). */
export type PrivacyRequestIdentityStatus = 'pending' | 'verified' | 'failed' | 'not_required';
export type PrivacyRequestIdentityMethod = 'app_session' | 'email_code' | 'manual';

export const PRIVACY_IDENTITY_STATUS_LABEL: Readonly<Record<PrivacyRequestIdentityStatus, string>> = {
  pending: 'Identidade não verificada',
  verified: 'Identidade verificada',
  failed: 'Verificação falhou',
  not_required: 'Verificação não exigida',
};

export const PRIVACY_IDENTITY_METHOD_LABEL: Readonly<Record<PrivacyRequestIdentityMethod, string>> = {
  app_session: 'Sessão do app',
  email_code: 'Código por e-mail',
  manual: 'Verificação manual',
};

/** Mesmo `subjectKind`, exceto `'unidentified'` — vincular é sempre a UM sujeito concreto (fase L1). */
export const CONCRETE_SUBJECT_KINDS = ['account', 'driver_application', 'waitlist'] as const;
export type ConcretePrivacySubjectKind = (typeof CONCRETE_SUBJECT_KINDS)[number];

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
  readonly identityStatus: PrivacyRequestIdentityStatus;
  readonly identityMethod: PrivacyRequestIdentityMethod | null;
  readonly status: PrivacyRequestStatus;
  readonly receivedAt: string;
  readonly dueAt: string;
  readonly deadlineDaysApplied: number;
  readonly dueStatus: PrivacyRequestDueStatus;
  /** Fase L7 (art. 20): caso do antifraude vinculado — só não-nulo quando `type === 'automated_review'`. */
  readonly riskCaseId: string | null;
  /** Concorrência otimista (fase L1): `linkSubject`/`confirmIdentity` exigem o valor ATUAL em `expectedVersion`. */
  readonly version: number;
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

// ------------------------------------------------------------------ vínculo e identidade (fase L1)

/** `POST /v1/admin/privacy/subject-lookup` — busca por e-mail em contas, candidaturas e inscrições. */
export interface PrivacySubjectLookupInput {
  readonly email: string;
}

export interface PrivacySubjectAccountMatch {
  readonly id: string;
  readonly accountType: 'passenger' | 'driver';
  readonly email: string;
  readonly fullName: string;
  readonly status: string;
  readonly createdAt: string;
}

export interface PrivacySubjectDriverApplicationMatch {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly status: string;
  readonly createdAt: string;
}

export interface PrivacySubjectWaitlistMatch {
  readonly id: string;
  readonly email: string;
  readonly createdAt: string;
}

/** Mais de um resultado é esperado (a mesma pessoa pode ter conta de passageiro E de motorista). */
export interface PrivacySubjectLookupResult {
  readonly accounts: readonly PrivacySubjectAccountMatch[];
  readonly driverApplications: readonly PrivacySubjectDriverApplicationMatch[];
  readonly waitlistSignups: readonly PrivacySubjectWaitlistMatch[];
}

/** `POST /v1/admin/privacy/requests/:id/subject` — vincula o pedido a UM sujeito concreto. */
export interface LinkPrivacySubjectInput {
  readonly subjectKind: ConcretePrivacySubjectKind;
  readonly subjectId: string;
  readonly expectedVersion: number;
}

/**
 * `POST /v1/admin/privacy/requests/:id/risk-case` (fase L7, art. 20) — liga o pedido de revisão ao caso do
 * antifraude que originou a decisão e sobe a prioridade do caso. Só pedido `type === 'automated_review'`.
 */
export interface LinkRiskCaseInput {
  readonly riskCaseId: string;
  readonly expectedVersion: number;
}

/**
 * `POST /v1/admin/privacy/requests/:id/identity/confirm` — `{ code, expectedVersion }` confere o código
 * enviado por `sendIdentityCode` (só pedido vinculado a CONTA); `{ method: "manual", note, expectedVersion }`
 * registra verificação fora do sistema (nota obrigatória, papel `dono` só).
 */
export type ConfirmPrivacyIdentityInput =
  | { readonly code: string; readonly expectedVersion: number }
  | { readonly method: 'manual'; readonly note: string; readonly expectedVersion: number };

// ------------------------------------------------------------------ correção de nome/telefone (fase L3)

/**
 * `POST /v1/admin/privacy/requests/:id/fulfil/correction` — corrige a CONTA vinculada (só sujeito
 * `account`). Ausente = não muda; `phone: null` (ou `""`) limpa o telefone. Exige `Idempotency-Key`
 * (execução irreversível) e papel `dono` (`canExecutePrivacyRequest`).
 */
export interface CorrectPrivacySubjectInput {
  readonly fullName?: string;
  readonly phone?: string | null;
}

export type PrivacyCorrectionField = 'fullName' | 'phone';

export interface CorrectPrivacySubjectResult {
  /** Campos que de fato mudaram — vazio quando o pedido já tinha os valores pedidos (reenvio idempotente). */
  readonly fields: readonly PrivacyCorrectionField[];
}

export const PRIVACY_CORRECTION_FIELD_LABEL: Readonly<Record<PrivacyCorrectionField, string>> = {
  fullName: 'nome',
  phone: 'telefone',
};

/**
 * `POST /v1/admin/privacy/requests/:id/fulfil/export` (fase L2) — monta o pacote de dados do titular e
 * manda por e-mail um link de USO ÚNICO. Só `dono`, com step-up, e `Idempotency-Key` obrigatória.
 */
export interface FulfilPrivacyExportInput {
  readonly stepUp: { readonly password: string; readonly code: string };
}

export interface FulfilPrivacyExportResult {
  /** `false` quando o e-mail falhou DEPOIS do link já existir: o link vale, mas não chegou. */
  readonly emailSent: boolean;
  /** ISO 8601 — até quando o link vale. O token em si NUNCA volta nesta resposta (LG4/LG5). */
  readonly expiresAt: string;
}

/**
 * `POST /v1/admin/privacy/requests/:id/fulfil/deletion` (fase L4) — elimina o sujeito VINCULADO ao
 * pedido (conta, candidatura ou lista de espera). IRREVERSÍVEL e via de mão única (LG3): a mesma
 * `Idempotency-Key` repete o resultado já executado; outra chave depois disso é `409 idempotency_key_reused`.
 * Só `dono`, com step-up, e `Idempotency-Key` obrigatória — mesmo molde de `FulfilPrivacyExportInput`.
 */
export interface FulfilPrivacyDeletionInput {
  readonly stepUp: { readonly password: string; readonly code: string };
}

export type PrivacyDeletionOutcome = 'account_deleted' | 'application_deleted' | 'waitlist_deleted';

export interface FulfilPrivacyDeletionResult {
  /** O que foi eliminado — decidido pelo VÍNCULO do pedido (`subjectKind`), nunca por escolha na tela. */
  readonly outcome: PrivacyDeletionOutcome;
}

/** Rótulo do que de fato foi eliminado, pra mostrar na tela depois da confirmação. */
export const PRIVACY_DELETION_OUTCOME_LABEL: Readonly<Record<PrivacyDeletionOutcome, string>> = {
  account_deleted: 'Conta do titular eliminada',
  application_deleted: 'Candidatura do titular eliminada',
  waitlist_deleted: 'Inscrição do titular na lista de espera eliminada',
};
