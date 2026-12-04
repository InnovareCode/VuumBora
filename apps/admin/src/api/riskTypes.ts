import type { AdminRole } from './types';

/**
 * Casos do antifraude (fase A2, `docs/arquitetura-antifraude-e-fila-lgpd.md` §A2/§A6) — ESPELHO manual
 * do contrato `AdminRiskPort` (`@vuumbora/api-client/admin`), mesmo motivo de `fareTypes.ts`/`privacyTypes.ts`
 * (o admin não importa o pacote em runtime).
 *
 * Fase A2: listar a fila, ver o detalhe e resolver. Abrir caso à mão, assumir e regras com
 * limiar/step-up (A3) ainda não têm porta — nenhum campo deste espelho promete o que essas fases ainda
 * não têm.
 */
export const RISK_CASE_ROLES: readonly AdminRole[] = ['dono', 'operacao'];

export function canManageRiskCases(role: AdminRole | null | undefined): boolean {
  return !!role && RISK_CASE_ROLES.includes(role);
}

export const RISK_CASE_STATUSES = ['open', 'in_review', 'resolved'] as const;
export type RiskCaseStatus = (typeof RISK_CASE_STATUSES)[number];

export const RISK_CASE_STATUS_LABEL: Readonly<Record<RiskCaseStatus, string>> = {
  open: 'Aberto',
  in_review: 'Em análise',
  resolved: 'Resolvido',
};

export const RISK_CASE_PRIORITIES = ['normal', 'high'] as const;
export type RiskCasePriority = (typeof RISK_CASE_PRIORITIES)[number];

export const RISK_CASE_PRIORITY_LABEL: Readonly<Record<RiskCasePriority, string>> = {
  normal: 'Normal',
  high: 'Alta',
};

export const RISK_SUBJECT_KINDS = ['passenger', 'driver'] as const;
export type RiskSubjectKind = (typeof RISK_SUBJECT_KINDS)[number];

export const RISK_SUBJECT_KIND_LABEL: Readonly<Record<RiskSubjectKind, string>> = {
  passenger: 'Passageiro',
  driver: 'Motorista',
};

/** Espelha o CHECK `risk_cases_resolution_valid` (0051). */
export const RISK_CASE_RESOLUTIONS = ['dismissed', 'warned', 'blocked', 'suspended', 'hold_released'] as const;
export type RiskCaseResolution = (typeof RISK_CASE_RESOLUTIONS)[number];

export const RISK_CASE_RESOLUTION_LABEL: Readonly<Record<RiskCaseResolution, string>> = {
  dismissed: 'Descartar (sem risco)',
  warned: 'Advertir',
  blocked: 'Bloquear conta do passageiro',
  suspended: 'Suspender motorista',
  hold_released: 'Liberar contenção, sem outra ação',
};

/** `blocked` só serve a `passenger`, `suspended` só a `driver` (§A6, `409 resolution_not_applicable`). */
export function resolutionAppliesTo(resolution: RiskCaseResolution, subjectKind: RiskSubjectKind): boolean {
  if (resolution === 'blocked') return subjectKind === 'passenger';
  if (resolution === 'suspended') return subjectKind === 'driver';
  return true;
}

export const RESOLUTION_NOTE_MIN_LENGTH = 10;
export const RESOLUTION_NOTE_MAX_LENGTH = 500;

/** `GET /v1/admin/risk/cases?status&priority&subjectKind&cursor&limit`. */
export interface RiskCaseQueueInput {
  readonly status?: RiskCaseStatus;
  readonly priority?: RiskCasePriority;
  readonly subjectKind?: RiskSubjectKind;
  readonly cursor?: string;
  readonly limit?: number;
}

/** Sem e-mail nem nome na lista (mesmo padrão de `PrivacyRequestQueueItem`) — só o detalhe mostra. */
export interface RiskCaseQueueItem {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: RiskSubjectKind;
  readonly status: RiskCaseStatus;
  readonly priority: RiskCasePriority;
  readonly openedAt: string;
  readonly lastSignalAt: string | null;
  readonly signalCount: number;
  readonly resolvedAt: string | null;
  readonly resolution: RiskCaseResolution | null;
}

export interface RiskCaseQueueResult {
  readonly items: readonly RiskCaseQueueItem[];
  readonly nextCursor: string | null;
}

export interface RiskCaseSubject {
  readonly id: string;
  readonly publicId: string;
  readonly accountType: RiskSubjectKind;
  readonly status: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly blockedAt: string | null;
  readonly driverStatus: string | null;
  readonly suspendedAt: string | null;
}

/** Uma observação de regra sobre o sujeito (§A4) — `evidence` só leva referências e contagens, nunca texto livre. */
export interface RiskCaseSignal {
  readonly id: string;
  readonly ruleCode: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly observedValue: number;
  readonly thresholdApplied: number;
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export const RISK_HOLD_KINDS = ['no_new_trips', 'no_new_offers'] as const;
export type RiskHoldKind = (typeof RISK_HOLD_KINDS)[number];

export const RISK_HOLD_KIND_LABEL: Readonly<Record<RiskHoldKind, string>> = {
  no_new_trips: 'Sem pedir corrida nova',
  no_new_offers: 'Sem receber oferta nova',
};

export const RISK_HOLD_RELEASE_REASONS = ['expired', 'cleared', 'converted'] as const;
export type RiskHoldReleaseReason = (typeof RISK_HOLD_RELEASE_REASONS)[number];

export const RISK_HOLD_RELEASE_REASON_LABEL: Readonly<Record<RiskHoldReleaseReason, string>> = {
  expired: 'Expirou sozinha',
  cleared: 'Liberada pela equipe',
  converted: 'Convertida em ação definitiva',
};

/** A contenção automática do caso (§A3/§A4) — criá-la/liberá-la isoladamente é A3; aqui só aparece no detalhe. */
export interface RiskCaseHold {
  readonly id: string;
  readonly kind: RiskHoldKind;
  readonly ruleCode: string;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly releasedAt: string | null;
  readonly releaseReason: RiskHoldReleaseReason | null;
}

/** `GET /v1/admin/risk/cases/:id` — sujeito resumido, sinais e contenções (§A6). */
export interface RiskCaseDetail extends RiskCaseQueueItem {
  readonly openedBy: string | null;
  readonly assignedTo: string | null;
  readonly resolvedBy: string | null;
  readonly resolutionNote: string | null;
  readonly version: number;
  /** `null` quando a conta do sujeito já não existe mais (ex.: excluída pela LGPD depois do caso aberto). */
  readonly subject: RiskCaseSubject | null;
  readonly signals: readonly RiskCaseSignal[];
  readonly holds: readonly RiskCaseHold[];
}

/**
 * `POST /v1/admin/risk/cases/:id/resolve` — `blocked` só serve a sujeito `passenger`, `suspended` só a
 * `driver` (`409 resolution_not_applicable` fora disso); `expectedVersion` é concorrência otimista
 * (`409 case_conflict` se alguém resolveu/alterou o caso antes).
 */
export interface ResolveRiskCaseInput {
  readonly resolution: RiskCaseResolution;
  /** 10 a 500 caracteres — também é o motivo do bloqueio/suspensão quando a resolução aciona um dos dois. */
  readonly note: string;
  readonly expectedVersion: number;
}

export interface ResolveRiskCaseResult {
  readonly id: string;
  readonly status: 'resolved';
  readonly resolution: RiskCaseResolution;
  readonly resolvedAt: string;
  readonly version: number;
}
