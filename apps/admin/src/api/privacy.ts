import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import { createHttpRequester } from './client';
import { PRIVACY_QUEUE_ROLES, PRIVACY_REQUEST_TYPES, type CreatePrivacyRequestInput, type PrivacyRequestDetail, type PrivacyRequestDueStatus, type PrivacyRequestEvent, type PrivacyRequestQueueInput, type PrivacyRequestQueueItem, type PrivacyRequestQueueResult, type PrivacyRequestStatus } from './privacyTypes';
import { parsePrivacyRequestDetail, parsePrivacyRequestQueueItem, parsePrivacyRequestQueueResponse, type Parsed } from './privacyResponses';

/**
 * Fila LGPD (L0) — leitura e registro, papéis `dono` e `suporte` (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §B7). Rota real: `GET/POST /v1/admin/privacy/requests`, `GET /v1/admin/privacy/requests/:id`. Sem
 * `Idempotency-Key` aqui — o documento só a torna obrigatória em `fulfil/*` (execução, fora desta fatia).
 */
export interface PrivacyPort {
  /** `400 invalid_body` · `400 invalid_cursor`. */
  queue(input?: PrivacyRequestQueueInput): Promise<Result<PrivacyRequestQueueResult>>;
  /** `422 received_at_out_of_range` (campo `receivedAt`) · `400 invalid_body`. */
  create(input: CreatePrivacyRequestInput): Promise<Result<PrivacyRequestQueueItem>>;
  /** `404 not_found`. Cada chamada é uma visualização auditada (`privacy_request.viewed`). */
  request(requestId: string): Promise<Result<PrivacyRequestDetail>>;
}

const FIELD_BY_CODE: Readonly<Record<string, string>> = {
  invalid_cursor: 'cursor',
  received_at_out_of_range: 'receivedAt',
};

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta da fila LGPD incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpPrivacyAdapter(baseUrl: string): PrivacyPort {
  const request = createHttpRequester(baseUrl);
  return {
    async queue(input = {}) {
      const params = new URLSearchParams();
      if (input.status !== undefined) params.set('status', input.status);
      if (input.type !== undefined) params.set('type', input.type);
      if (input.due !== undefined) params.set('due', input.due);
      if (input.cursor !== undefined) params.set('cursor', input.cursor);
      if (input.limit !== undefined) params.set('limit', String(input.limit));
      const query = params.toString();
      const result = await request<unknown>({ path: `/v1/admin/privacy/requests${query ? `?${query}` : ''}`, fieldByCode: FIELD_BY_CODE });
      return finish(result, parsePrivacyRequestQueueResponse);
    },
    async create(input) {
      const result = await request<unknown>({
        path: '/v1/admin/privacy/requests',
        method: 'POST',
        body: { type: input.type, requesterEmail: input.requesterEmail, ...(input.description !== undefined ? { description: input.description } : {}), receivedAt: input.receivedAt },
        fieldByCode: FIELD_BY_CODE,
      });
      return finish(result, parsePrivacyRequestQueueItem);
    },
    async request(requestId) {
      const result = await request<unknown>({ path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}`, fieldByCode: FIELD_BY_CODE });
      return finish(result, parsePrivacyRequestDetail);
    },
  };
}

export interface MockPrivacyOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const NOT_FOUND: ApiError = { kind: 'not_found' };
const DESCRIPTION_MAX = 2000;
const DEADLINE_DAYS_APPLIED = 15;
const DUE_SOON_DAYS = 3;
const RECEIVED_AT_MAX_PAST_DAYS = 30;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const DAY_MS = 86_400_000;
const TERMINAL_STATUSES: readonly PrivacyRequestStatus[] = ['fulfilled', 'partially_fulfilled', 'refused', 'withdrawn'];

function isCalendarDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function isRequesterEmail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const email = value.trim();
  if (email.length < 3 || email.length > 254 || /\s/.test(email)) return false;
  const at = email.indexOf('@');
  return at > 0 && at < email.length - 1 && email.indexOf('@', at + 1) === -1;
}

function dueStatusOf(dueAt: string, nowMs: number, status: PrivacyRequestStatus): PrivacyRequestDueStatus {
  if (TERMINAL_STATUSES.includes(status)) return 'on_time';
  const dueMs = Date.parse(dueAt);
  if (dueMs < nowMs) return 'overdue';
  if (dueMs <= nowMs + DUE_SOON_DAYS * DAY_MS) return 'due_soon';
  return 'on_time';
}

/**
 * Mock EXPLÍCITO (nunca fallback silencioso). Fila nasce VAZIA — não é dado sensível de verdade a
 * inventar. `channel` sempre `'email'`, `subjectKind` sempre `'unidentified'` (fase L0). Protocolo:
 * `LGPD-<ano de receivedAt>-NNNNNN`, mesmo critério do serviço real (`privacy-request-service.ts`).
 */
export function createMockPrivacyAdapter(options: MockPrivacyOptions): PrivacyPort {
  const now = options.now ?? (() => Date.now());
  let counter = 0;
  const protocolCounters = new Map<number, number>();
  const requests: PrivacyRequestDetail[] = [];

  function denied(): boolean {
    const role = options.role();
    return !role || !PRIVACY_QUEUE_ROLES.includes(role);
  }

  function nextProtocol(year: number): string {
    const n = (protocolCounters.get(year) ?? 0) + 1;
    protocolCounters.set(year, n);
    return `LGPD-${year}-${String(n).padStart(6, '0')}`;
  }

  return {
    async queue(input = {}) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const limit = input.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return { ok: false, error: { kind: 'validation', fields: { limit: 'Inválido.' } } };
      const nowMs = now();
      let filtered = requests.filter((request) => {
        if (input.status !== undefined && request.status !== input.status) return false;
        if (input.type !== undefined && request.type !== input.type) return false;
        if (input.due !== undefined) {
          const due = dueStatusOf(request.dueAt, nowMs, request.status);
          if (input.due === 'overdue' && due !== 'overdue') return false;
          if (input.due === 'soon' && due !== 'due_soon') return false;
        }
        return true;
      });
      filtered = [...filtered].reverse(); // mais recente primeiro
      let start = 0;
      if (input.cursor !== undefined) {
        const at = filtered.findIndex((request) => request.id === input.cursor);
        if (at === -1) return { ok: false, error: { kind: 'validation', fields: { cursor: 'Cursor inválido.' } } };
        start = at + 1;
      }
      const page = filtered.slice(start, start + limit);
      const nextCursor = start + limit < filtered.length ? page[page.length - 1]?.id ?? null : null;
      const items: PrivacyRequestQueueItem[] = page.map((request) => ({
        id: request.id,
        protocol: request.protocol,
        type: request.type,
        channel: request.channel,
        subjectKind: request.subjectKind,
        status: request.status,
        receivedAt: request.receivedAt,
        dueAt: request.dueAt,
        deadlineDaysApplied: request.deadlineDaysApplied,
        dueStatus: dueStatusOf(request.dueAt, nowMs, request.status),
        createdAt: request.createdAt,
      }));
      return { ok: true, data: { items, nextCursor }, origin: 'mock' };
    },

    async create(input) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      if (typeof input.type !== 'string' || !(PRIVACY_REQUEST_TYPES as readonly string[]).includes(input.type)) return { ok: false, error: { kind: 'validation', fields: { type: 'Selecione o tipo do pedido.' } } };
      if (!isRequesterEmail(input.requesterEmail)) return { ok: false, error: { kind: 'validation', fields: { requesterEmail: 'Informe um e-mail válido.' } } };
      if (input.description !== undefined && input.description.length > DESCRIPTION_MAX) return { ok: false, error: { kind: 'validation', fields: { description: `No máximo ${DESCRIPTION_MAX} caracteres.` } } };
      if (!isCalendarDate(input.receivedAt)) return { ok: false, error: { kind: 'validation', fields: { receivedAt: 'Data inválida.' } } };

      const nowMs = now();
      const receivedMs = Date.parse(`${input.receivedAt}T00:00:00Z`);
      if (receivedMs > nowMs || receivedMs < nowMs - RECEIVED_AT_MAX_PAST_DAYS * DAY_MS) {
        return { ok: false, error: { kind: 'validation', fields: { receivedAt: 'A data em que o e-mail chegou não pode ser no futuro nem mais antiga que 30 dias.' } } };
      }

      const createdAt = new Date(nowMs).toISOString();
      const receivedAtIso = `${input.receivedAt}T00:00:00.000Z`;
      const dueAt = new Date(receivedMs + DEADLINE_DAYS_APPLIED * DAY_MS).toISOString();
      const year = Number(input.receivedAt.slice(0, 4));
      const event: PrivacyRequestEvent = { kind: 'created', fromStatus: null, toStatus: 'received', adminId: null, actor: 'admin', note: null, createdAt };
      const created: PrivacyRequestDetail = {
        id: `privacy-request-mock-${++counter}`,
        protocol: nextProtocol(year),
        type: input.type,
        channel: 'email',
        subjectKind: 'unidentified',
        status: 'received',
        receivedAt: receivedAtIso,
        dueAt,
        deadlineDaysApplied: DEADLINE_DAYS_APPLIED,
        dueStatus: dueStatusOf(dueAt, nowMs, 'received'),
        createdAt,
        requesterEmail: input.requesterEmail.trim().toLowerCase(),
        description: input.description !== undefined && input.description.trim().length > 0 ? input.description.trim() : null,
        events: [event],
      };
      requests.push(created);
      const { requesterEmail, description, events, ...queueItem } = created;
      return { ok: true, data: queueItem, origin: 'mock' };
    },

    async request(requestId) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const found = requests.find((candidate) => candidate.id === requestId);
      if (!found) return { ok: false, error: NOT_FOUND };
      const nowMs = now();
      return { ok: true, data: { ...found, dueStatus: dueStatusOf(found.dueAt, nowMs, found.status) }, origin: 'mock' };
    },
  };
}
