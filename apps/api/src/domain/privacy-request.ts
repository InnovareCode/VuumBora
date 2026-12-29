/**
 * Regras puras da fila LGPD (fase L0 do `docs/arquitetura-antifraude-e-fila-lgpd.md` §B). Sem I/O.
 *
 * Escopo desta fatia: registrar pedido chegado por e-mail (`channel` fica sempre `'email'`; vínculo com
 * conta/candidatura/inscrição é a fase L1, por isso aqui `subjectKind` é sempre `'unidentified'`), listar
 * a fila com filtro e paginação, e o detalhe com a trilha. Verificação de identidade e execução
 * (exportar/corrigir/excluir) são fases seguintes (L1-L4) e não têm parser aqui.
 *
 * Limites = os CHECKs da 0050: `requester_email` 3..254 com `@` (mesma forma do `emailSchema` usado em
 * `domain/auth.ts`/`waitlist-route.ts`, sem depender do zod aqui para não introduzir uma dependência nova
 * neste arquivo), `description` até 2000, `deadline_days_applied` 1..90.
 *
 * Fase L3 (`POST .../fulfil/correction`, §B2/§B7): `parseCorrectionBody` — `fullName` usa o MESMO limite de
 * `accounts_full_name_len` (0010, 1..120); `phone` reaproveita `normalizeBrazilianPhone` (`domain/phone.ts`,
 * mesma normalização do cadastro) — `null`/`""` limpa o telefone.
 *
 * Fase L2 (`POST .../fulfil/export` + `GET /v1/privacy/exports/:token`, §B5/§B7, LG4/LG5): `EXPORT_TOKEN_TTL_DAYS`
 * é a única regra PURA desta fatia — o corpo de `fulfil/export` é só o `stepUp` (`domain/step-up.ts`, zod,
 * parseado na ROTA) e o resto (montar o pacote, gerar/conferir o token) é I/O puro, sem parser aqui.
 */
import { hasControlCharacter, isCalendarDate, isUuid } from './driver-onboarding.js';
import { normalizeBrazilianPhone } from './phone.js';

export const PRIVACY_REQUEST_TYPES = [
  'confirmation', 'access', 'portability', 'correction', 'deletion', 'sharing_info',
  'consent_revocation', 'objection', 'automated_review', 'other',
] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];

/** Espelha o CHECK `privacy_requests_status_valid` (0050). */
export const PRIVACY_REQUEST_STATUSES = [
  'received', 'identity_pending', 'in_progress', 'waiting_requester',
  'fulfilled', 'partially_fulfilled', 'refused', 'withdrawn',
] as const;
export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number];

/** Nenhum pedido nestes estados conta para prazo nem aparece na fila de trabalho por padrão (§B3). */
export const TERMINAL_STATUSES: readonly PrivacyRequestStatus[] = ['fulfilled', 'partially_fulfilled', 'refused', 'withdrawn'];

/** Espelha o CHECK `privacy_requests_subject_kind_valid` (0050), exceto `'unidentified'`: vincular é
 * sempre a UM sujeito concreto — não existe "desvincular" nesta fase. */
export const SUBJECT_KINDS = ['account', 'driver_application', 'waitlist'] as const;
export type ConcreteSubjectKind = (typeof SUBJECT_KINDS)[number];

/** Teto do tipo `INTEGER` do Postgres (`privacy_requests.version`) — PG-51: "só dígitos"/"é inteiro" não
 * garante caber no tipo; sem este teto um `expectedVersion` gigantesco vira erro 500 do driver, não 400. */
export const MAX_POSTGRES_INT4 = 2147483647;

/** Mesma cota de `privacy_request_events_note_len` (0050): a nota da verificação manual é a MESMA coluna. */
export const IDENTITY_NOTE_MAX = 500;

export const DUE_FILTERS = ['overdue', 'soon'] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

/** Situação derivada do prazo (§B3) — NUNCA gravada, sempre calculada contra o relógio no momento da resposta. */
export type DueStatus = 'on_time' | 'due_soon' | 'overdue';

/** Fase L2 (§B5): validade do link de uso único do pacote de dados — "token, pedido, expires_at (7 dias)". */
export const EXPORT_TOKEN_TTL_DAYS = 7;

export const DUE_SOON_DAYS = 3;
export const REQUESTER_EMAIL_MIN = 3;
export const REQUESTER_EMAIL_MAX = 254;
export const DESCRIPTION_MAX = 2000;
export const QUEUE_DEFAULT_LIMIT = 20;
export const QUEUE_MAX_LIMIT = 50;
/** LG9: a janela que o CHECK `privacy_requests_received_at_range` aceita (§B1). */
export const RECEIVED_AT_MAX_PAST_DAYS = 30;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Mesma forma do CHECK `privacy_requests_requester_email_shape`, mais ausência de espaço (o CHECK não pega isso).
 * Exportada: `parseSubjectLookupBody` (L1) reusa — é a mesma forma de e-mail, outro significado (quem busca, não
 * quem pediu). */
export function isRequesterEmail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const email = value.trim();
  if (email.length < REQUESTER_EMAIL_MIN || email.length > REQUESTER_EMAIL_MAX) return false;
  if (hasControlCharacter(email) || /\s/.test(email)) return false;
  const at = email.indexOf('@');
  return at > 0 && at < email.length - 1 && email.indexOf('@', at + 1) === -1;
}

export interface CreateRequestInput {
  readonly type: PrivacyRequestType;
  readonly requesterEmail: string;
  readonly description: string | null;
  /** `AAAA-MM-DD`: o dia em que o e-mail CHEGOU (§B1) — não o dia do registro no painel. */
  readonly receivedAt: string;
}

/** `{ type, requesterEmail, description?, receivedAt }`. `null` = `400 validation_failed`. */
export function parseCreateRequestBody(body: unknown): CreateRequestInput | null {
  if (!isRecord(body)) return null;
  const { type, requesterEmail, description, receivedAt } = body;
  if (typeof type !== 'string' || !(PRIVACY_REQUEST_TYPES as readonly string[]).includes(type)) return null;
  if (!isRequesterEmail(requesterEmail)) return null;
  let desc: string | null = null;
  if (description !== undefined && description !== null) {
    if (typeof description !== 'string') return null;
    const trimmed = description.trim();
    if (trimmed.length > 0) {
      if (trimmed.length > DESCRIPTION_MAX || hasControlCharacter(trimmed.replace(/[\r\n\t]/g, ' '))) return null;
      desc = trimmed;
    }
  }
  if (!isCalendarDate(receivedAt)) return null;
  return { type: type as PrivacyRequestType, requesterEmail: (requesterEmail as string).trim().toLowerCase(), description: desc, receivedAt };
}

/**
 * `receivedAt` (meia-noite UTC do dia informado) precisa caber na janela que o CHECK do banco aceita,
 * contra o `now` de REFERÊNCIA (o relógio do banco, lido na mesma transação — nunca o relógio do processo,
 * que pode derivar do do Postgres). Mesma regra exata de `privacy_requests_received_at_range` (0050):
 * `receivedAt <= now` e `receivedAt >= now - 30 dias`.
 */
export function isReceivedAtInRange(receivedAt: string, now: Date): boolean {
  const receivedMs = Date.parse(`${receivedAt}T00:00:00Z`);
  const nowMs = now.getTime();
  return receivedMs <= nowMs && receivedMs >= nowMs - RECEIVED_AT_MAX_PAST_DAYS * 86_400_000;
}

/** `on_time` / `due_soon` (≤ `DUE_SOON_DAYS` dias) / `overdue` — nunca para pedido já num estado terminal. */
export function dueStatusOf(dueAt: string, now: Date, status: PrivacyRequestStatus): DueStatus {
  if (TERMINAL_STATUSES.includes(status)) return 'on_time';
  const dueMs = Date.parse(dueAt);
  const nowMs = now.getTime();
  if (dueMs < nowMs) return 'overdue';
  if (dueMs <= nowMs + DUE_SOON_DAYS * 86_400_000) return 'due_soon';
  return 'on_time';
}

export interface QueueQuery {
  readonly status: PrivacyRequestStatus | null;
  readonly type: PrivacyRequestType | null;
  readonly due: DueFilter | null;
  readonly cursor: string | null;
  readonly limit: number;
}

/** `?status&type&due&cursor&limit`. `null` = `400 invalid_body`. */
export function parseQueueQuery(query: unknown): QueueQuery | null {
  if (!isRecord(query)) return null;
  const { status, type, due, cursor, limit } = query;
  if (status !== undefined && (typeof status !== 'string' || !(PRIVACY_REQUEST_STATUSES as readonly string[]).includes(status))) return null;
  if (type !== undefined && (typeof type !== 'string' || !(PRIVACY_REQUEST_TYPES as readonly string[]).includes(type))) return null;
  if (due !== undefined && (typeof due !== 'string' || !(DUE_FILTERS as readonly string[]).includes(due))) return null;
  if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > 500)) return null;
  let parsedLimit = QUEUE_DEFAULT_LIMIT;
  if (limit !== undefined) {
    if (typeof limit !== 'string' || !/^\d{1,3}$/.test(limit)) return null;
    parsedLimit = Number(limit);
    if (parsedLimit < 1 || parsedLimit > QUEUE_MAX_LIMIT) return null;
  }
  return {
    status: (status as PrivacyRequestStatus | undefined) ?? null,
    type: (type as PrivacyRequestType | undefined) ?? null,
    due: (due as DueFilter | undefined) ?? null,
    cursor: (cursor as string | undefined) ?? null,
    limit: parsedLimit,
  };
}

export function parseRequestId(value: unknown): string | null {
  return isUuid(value) ? value.toLowerCase() : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Fase L1: buscar/vincular sujeito e verificar identidade (§B5/§B7).
// ---------------------------------------------------------------------------------------------------------------------

/** `{ email }` de `POST /privacy/subject-lookup`. `null` = `400 invalid_body`. */
export function parseSubjectLookupBody(body: unknown): { readonly email: string } | null {
  if (!isRecord(body)) return null;
  const { email } = body;
  if (!isRequesterEmail(email)) return null;
  return { email: (email as string).trim().toLowerCase() };
}

function isExpectedVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_POSTGRES_INT4;
}

export interface LinkSubjectInput {
  readonly subjectKind: ConcreteSubjectKind;
  readonly subjectId: string;
  readonly expectedVersion: number;
}

/** `{ subjectKind, subjectId, expectedVersion }` de `POST /privacy/requests/:id/subject`. `null` = `400 invalid_body`. */
export function parseLinkSubjectBody(body: unknown): LinkSubjectInput | null {
  if (!isRecord(body)) return null;
  const { subjectKind, subjectId, expectedVersion } = body;
  if (typeof subjectKind !== 'string' || !(SUBJECT_KINDS as readonly string[]).includes(subjectKind)) return null;
  if (!isUuid(subjectId)) return null;
  if (!isExpectedVersion(expectedVersion)) return null;
  return { subjectKind: subjectKind as ConcreteSubjectKind, subjectId: subjectId.toLowerCase(), expectedVersion };
}

export type ConfirmIdentityInput =
  | { readonly method: 'email_code'; readonly code: string; readonly expectedVersion: number }
  | { readonly method: 'manual'; readonly note: string; readonly expectedVersion: number };

/**
 * `{ code, expectedVersion }` (confere o código enviado por `send-code`) OU
 * `{ method: "manual", note, expectedVersion }` (papel `dono`, checado no SERVIÇO —
 * `privacy-request-service.ts#confirmIdentity` — este parser só confere a FORMA do corpo). `null` =
 * `400 invalid_body`.
 */
export function parseConfirmIdentityBody(body: unknown): ConfirmIdentityInput | null {
  if (!isRecord(body)) return null;
  const { method, code, note, expectedVersion } = body;
  if (!isExpectedVersion(expectedVersion)) return null;
  if (method === 'manual') {
    if (typeof note !== 'string') return null;
    const trimmed = note.trim();
    if (trimmed.length < 1 || trimmed.length > IDENTITY_NOTE_MAX || hasControlCharacter(trimmed)) return null;
    return { method: 'manual', note: trimmed, expectedVersion };
  }
  if (method !== undefined && method !== 'email_code') return null;
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  return { method: 'email_code', code, expectedVersion };
}

// ---------------------------------------------------------------------------------------------------------------------
// Fase L3: corrigir nome/telefone do sujeito vinculado (§B2/§B7, LG6).
// ---------------------------------------------------------------------------------------------------------------------

/** Mesmo CHECK `accounts_full_name_len` (0010). */
export const CORRECTION_FULL_NAME_MAX = 120;

/** Duplicado de propósito em cada domínio que precisa (mesma convenção de `domain/passenger-moderation.ts`,
 * `domain/document-review.ts`, `domain/admin-fare.ts`): nunca um módulo compartilhado só para isto. */
export const IDEMPOTENCY_KEY_MAX = 200;

export function parseIdempotencyKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim();
  return key.length >= 1 && key.length <= IDEMPOTENCY_KEY_MAX && !hasControlCharacter(key) ? key : null;
}

export interface CorrectionInput {
  /** Ausente = não muda. */
  readonly fullName?: string;
  /** Ausente = não muda; `null` = limpa o telefone. */
  readonly phone?: string | null;
}

/**
 * `{ fullName?, phone? }` de `POST .../fulfil/correction`. Pelo menos um dos dois campos precisa estar
 * presente. `phone: null` OU `phone: ""` limpa o telefone (mesma convenção de `normalizeOptionalPhone`,
 * `domain/auth.ts`); qualquer outro valor de `phone` precisa normalizar como celular brasileiro. `null` =
 * `400 invalid_body`.
 */
export function parseCorrectionBody(body: unknown): CorrectionInput | null {
  if (!isRecord(body)) return null;
  const { fullName, phone } = body;
  if (fullName === undefined && phone === undefined) return null;

  const result: { fullName?: string; phone?: string | null } = {};
  if (fullName !== undefined) {
    if (typeof fullName !== 'string') return null;
    const trimmed = fullName.trim();
    if (trimmed.length < 1 || trimmed.length > CORRECTION_FULL_NAME_MAX || hasControlCharacter(trimmed)) return null;
    result.fullName = trimmed;
  }
  if (phone !== undefined) {
    if (phone === null || phone === '') {
      result.phone = null;
    } else {
      if (typeof phone !== 'string') return null;
      const normalized = normalizeBrazilianPhone(phone);
      if (!normalized) return null;
      result.phone = normalized;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// Fase L7: vincular ao caso do antifraude que originou a contenção (§B2/§A3, art. 20 — `automated_review`).
// ---------------------------------------------------------------------------------------------------------------------

export interface LinkRiskCaseInput {
  readonly riskCaseId: string;
  readonly expectedVersion: number;
}

/** `{ riskCaseId, expectedVersion }` de `POST /privacy/requests/:id/risk-case`. `null` = `400 invalid_body`. */
export function parseLinkRiskCaseBody(body: unknown): LinkRiskCaseInput | null {
  if (!isRecord(body)) return null;
  const { riskCaseId, expectedVersion } = body;
  if (typeof riskCaseId !== 'string' || !isUuid(riskCaseId)) return null;
  if (!isExpectedVersion(expectedVersion)) return null;
  return { riskCaseId: riskCaseId.toLowerCase(), expectedVersion };
}
