import type { AdminRole, StepUp } from './types';

/**
 * Casos do antifraude (fase A2, `docs/arquitetura-antifraude-e-fila-lgpd.md` §A2/§A6) — ESPELHO manual
 * do contrato `AdminRiskPort` (`@vuumbora/api-client/admin`), mesmo motivo de `fareTypes.ts`/`privacyTypes.ts`
 * (o admin não importa o pacote em runtime).
 *
 * Fase A2: listar a fila, ver o detalhe e resolver. Regras com limiar/step-up (A3, abaixo) entraram
 * depois, no mesmo espelho.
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

/**
 * `POST /v1/admin/risk/cases` (fase A3, §A6) — abre caso quando a suspeita vem de DENÚNCIA, não da
 * varredura automática. `opened_by` é SEMPRE o admin da sessão (nunca um campo do corpo).
 */
export interface OpenRiskCaseInput {
  readonly subjectAccountId: string;
  /** 10 a 500 caracteres — o CONTEXTO da denúncia, nunca a conduta decidida (isso só nasce no `resolve`). */
  readonly note: string;
}

/** Forma reduzida do caso (sem sujeito/sinais/contenções) — devolvida por `openCase` e `assignCase`. */
export interface OpenRiskCaseResult {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: RiskSubjectKind;
  readonly status: RiskCaseStatus;
  readonly priority: RiskCasePriority;
  readonly openedAt: string;
  readonly openedBy: string | null;
  readonly version: number;
}

/** `POST /v1/admin/risk/cases/:id/assign` (fase A3, §A6) — reivindica o caso para o admin da sessão. */
export interface AssignRiskCaseResult {
  readonly id: string;
  readonly assignedTo: string;
  readonly version: number;
}

/** `POST /v1/admin/risk/holds/:id/release` (fase A3, §A6) — solta a contenção antes do prazo. */
export interface ReleaseRiskHoldInput {
  /** 10 a 500 caracteres. */
  readonly note: string;
}

/** `releaseReason` é SEMPRE `'cleared'` aqui — `'expired'`/`'converted'` nunca nascem desta rota. */
export interface ReleaseRiskHoldResult {
  readonly id: string;
  readonly caseId: string;
  readonly releasedAt: string;
  readonly releasedBy: string;
  readonly releaseReason: 'cleared';
}

/**
 * Regras do antifraude (fase A3, §A3/§A6) — catálogo FECHADO de 14 códigos, espelha
 * `risk_rules_code_valid` (migração 0051). Só `dono` lê/edita (`RISK_RULE_ROLES`), diferente de
 * `RISK_CASE_ROLES` acima.
 */
export const RISK_RULE_CODES = [
  'ACC_MULTI_REGISTER_IP', 'ACC_SHARED_INSTALLATION', 'ACC_TOKEN_REUSE', 'ACC_LOGIN_FAILURE_SPREAD',
  'PAX_CANCEL_AFTER_ACCEPT', 'PAX_QUOTE_FLOOD', 'PAX_RATING_ABUSE', 'DRV_CANCEL_AFTER_ACCEPT',
  'DRV_PICKUP_CODE_EXHAUSTED', 'DRV_DISTANCE_MISMATCH', 'PAIR_REPEATED_SHORT_TRIPS', 'DRV_SAFETY_ALERTS',
  'APP_SHARED_PHONE', 'VEH_PLATE_REUSED',
] as const;
export type RiskRuleCode = (typeof RISK_RULE_CODES)[number];

/** Título curto + o que a regra observa — texto de `docs/arquitetura-antifraude-e-fila-lgpd.md` §A2
 * (tabela de sinais), não inventado aqui. Nenhum limiar/janela/valor nesta descrição. */
export const RISK_RULE_CODE_LABEL: Readonly<Record<RiskRuleCode, { readonly title: string; readonly detects: string }>> = {
  ACC_MULTI_REGISTER_IP: { title: 'Várias contas no mesmo IP', detects: 'Várias contas criadas a partir do mesmo endereço IP numa janela de tempo.' },
  ACC_SHARED_INSTALLATION: { title: 'Mesma instalação em várias contas', detects: 'O mesmo aparelho/instalação aparece em várias contas diferentes.' },
  ACC_TOKEN_REUSE: { title: 'Reuso de sessão', detects: 'Reuso de refresh token detectado — protege a conta vítima, não pune.' },
  ACC_LOGIN_FAILURE_SPREAD: { title: 'Ataque de login distribuído', detects: 'Falhas de login numa conta vindas de muitos endereços IP distintos.' },
  PAX_CANCEL_AFTER_ACCEPT: { title: 'Passageiro cancela após aceite', detects: 'Passageiro cancela depois do motorista aceitar, muitas vezes na janela.' },
  PAX_QUOTE_FLOOD: { title: 'Volume de cotações', detects: 'Volume anormal de cotações pedidas pela mesma conta.' },
  PAX_RATING_ABUSE: { title: 'Abuso de avaliação', detects: 'Passageiro dá nota mínima a muitos motoristas distintos.' },
  DRV_CANCEL_AFTER_ACCEPT: { title: 'Motorista cancela após aceite', detects: 'Motorista cancela depois de aceitar, muitas vezes na janela.' },
  DRV_PICKUP_CODE_EXHAUSTED: { title: 'Código de embarque esgotado', detects: 'Motorista esgota as tentativas do código de embarque em corridas diferentes.' },
  DRV_DISTANCE_MISMATCH: { title: 'Distância divergente', detects: 'Corrida concluída com distância muito acima da cotada, ou rastro implausível.' },
  PAIR_REPEATED_SHORT_TRIPS: { title: 'Par repetindo corridas curtas', detects: 'O mesmo par passageiro-motorista com muitas corridas curtíssimas.' },
  DRV_SAFETY_ALERTS: { title: 'Alertas de segurança repetidos', detects: 'Alertas de segurança contra o mesmo motorista vindos de passageiros distintos.' },
  APP_SHARED_PHONE: { title: 'Telefone compartilhado', detects: 'Mesmo telefone em candidaturas ou contas de motorista diferentes.' },
  VEH_PLATE_REUSED: { title: 'Placa reutilizada', detects: 'Placa já usada por outro motorista (histórico, não só o veículo ativo).' },
};

export const RISK_RULE_ROLES: readonly AdminRole[] = ['dono'];

export function canManageRiskRules(role: AdminRole | null | undefined): boolean {
  return role === 'dono';
}

/** `signal`: só registra. `case`: abre/alimenta caso. `hold`: idem + contenção automática (§A3). */
export const RISK_RULE_ACTIONS = ['signal', 'case', 'hold'] as const;
export type RiskRuleAction = (typeof RISK_RULE_ACTIONS)[number];

export const RISK_RULE_ACTION_LABEL: Readonly<Record<RiskRuleAction, string>> = {
  signal: 'Só registrar sinal',
  case: 'Abrir/alimentar caso',
  hold: 'Abrir caso e conter automaticamente',
};

/** Uma linha de `risk_rules` (fase A3). `threshold`/`windowHours`/`holdHours` nulos quando a regra nunca foi configurada — nenhum dos três nasce com valor (R2). */
export interface RiskRule {
  readonly code: RiskRuleCode;
  readonly action: RiskRuleAction;
  readonly enabled: boolean;
  readonly threshold: number | null;
  readonly windowHours: number | null;
  readonly holdHours: number | null;
  readonly configVersion: string;
  readonly updatedBy: string | null;
  readonly updatedAt: string;
}

/**
 * `POST /v1/admin/risk/rules/:code`. `expectedConfigVersion` é SEMPRE obrigatório (diferente das outras
 * configurações do painel) — ver `AdminRiskPort.updateRule` no pacote. `stepUp` só é exigido quando a
 * mudança LIGA a contenção (`enabled=true AND action='hold'`, decidido pelo SERVIDOR, não aqui): a tela
 * tenta sem `stepUp` primeiro e reage ao `409 step_up_required`, nunca prediz a exigência sozinha.
 */
export interface RiskRulePatchInput {
  readonly action?: RiskRuleAction;
  readonly enabled?: boolean;
  readonly threshold?: number;
  readonly windowHours?: number;
  readonly holdHours?: number;
  readonly expectedConfigVersion: string;
  readonly stepUp?: StepUp;
}
