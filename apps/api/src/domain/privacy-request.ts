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
 */
import { hasControlCharacter, isCalendarDate, isUuid } from './driver-onboarding.js';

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

export const DUE_FILTERS = ['overdue', 'soon'] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

/** Situação derivada do prazo (§B3) — NUNCA gravada, sempre calculada contra o relógio no momento da resposta. */
export type DueStatus = 'on_time' | 'due_soon' | 'overdue';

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

/** Mesma forma do CHECK `privacy_requests_requester_email_shape`, mais ausência de espaço (o CHECK não pega isso). */
function isRequesterEmail(value: unknown): value is string {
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
