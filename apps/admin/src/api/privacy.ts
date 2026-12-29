import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import { createHttpRequester } from './client';
import {
  CONCRETE_SUBJECT_KINDS,
  PRIVACY_QUEUE_ROLES,
  PRIVACY_REQUEST_TYPES,
  type ConfirmPrivacyIdentityInput,
  type CorrectPrivacySubjectInput,
  type CorrectPrivacySubjectResult,
  type CreatePrivacyRequestInput,
  type FulfilPrivacyDeletionInput,
  type FulfilPrivacyDeletionResult,
  type FulfilPrivacyExportInput,
  type FulfilPrivacyExportResult,
  type LinkPrivacySubjectInput,
  type LinkRiskCaseInput,
  type PrivacyRequestDetail,
  type PrivacyRequestDueStatus,
  type PrivacyRequestEvent,
  type PrivacyRequestIdentityMethod,
  type PrivacyRequestIdentityStatus,
  type PrivacyRequestQueueInput,
  type PrivacyRequestQueueItem,
  type PrivacyRequestQueueResult,
  type PrivacyRequestStatus,
  type PrivacySubjectAccountMatch,
  type PrivacySubjectDriverApplicationMatch,
  type PrivacySubjectLookupInput,
  type PrivacySubjectLookupResult,
  type PrivacySubjectWaitlistMatch,
} from './privacyTypes';
import {
  parseCorrectPrivacySubjectResult,
  parseFulfilPrivacyDeletionResult,
  parseFulfilPrivacyExportResult,
  parsePrivacyIdentityEmailSent,
  parsePrivacyRequestDetail,
  parsePrivacyRequestQueueItem,
  parsePrivacyRequestQueueResponse,
  parsePrivacySubjectLookupResult,
  type Parsed,
} from './privacyResponses';

/**
 * Fila LGPD (L0+L1) — leitura, registro, vínculo do titular e verificação de identidade, papéis `dono` e
 * `suporte` (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B7; `manual` só `dono`, §B5). Rotas reais:
 * `GET/POST /v1/admin/privacy/requests`, `GET .../:id`, `POST .../subject-lookup`, `POST .../:id/subject`,
 * `POST .../:id/identity/{send-code,confirm}`. Sem `Idempotency-Key` aqui — o documento só a torna
 * obrigatória em `fulfil/*` (execução, fases L2-L4, fora desta fatia).
 */
export interface PrivacyPort {
  /** `400 invalid_body` · `400 invalid_cursor`. */
  queue(input?: PrivacyRequestQueueInput): Promise<Result<PrivacyRequestQueueResult>>;
  /** `422 received_at_out_of_range` (campo `receivedAt`) · `400 invalid_body`. */
  create(input: CreatePrivacyRequestInput): Promise<Result<PrivacyRequestQueueItem>>;
  /** `404 not_found`. Cada chamada é uma visualização auditada (`privacy_request.viewed`). */
  request(requestId: string): Promise<Result<PrivacyRequestDetail>>;
  /** `400 invalid_body`. Nunca audita o e-mail buscado, só a contagem de cada tipo. */
  subjectLookup(input: PrivacySubjectLookupInput): Promise<Result<PrivacySubjectLookupResult>>;
  /** `404 not_found` · `privacy_subject_not_found` · `409 request_closed`/`request_conflict` · `400 invalid_body`. */
  linkSubject(requestId: string, input: LinkPrivacySubjectInput): Promise<Result<PrivacyRequestDetail>>;
  /**
   * `POST .../:id/risk-case` (fase L7, art. 20). `404 not_found` · `privacy_risk_case_not_found` ·
   * `409 request_closed`/`request_conflict`/`request_type_not_applicable`/`subject_mismatch`/
   * `risk_case_already_linked` · `validation` no campo `riskCaseId` (código que não é um UUID completo).
   */
  linkRiskCase(requestId: string, input: LinkRiskCaseInput): Promise<Result<PrivacyRequestDetail>>;
  /** `404 not_found` · `409 request_closed`/`subject_not_linked` · `429 code_rate_limited` · `503 unavailable`. */
  sendIdentityCode(requestId: string): Promise<Result<{ readonly emailSent: boolean }>>;
  /**
   * `404 not_found` · `409 request_closed`/`request_conflict`/`subject_not_linked`/`type_not_applicable` ·
   * `403 forbidden` (`manual` só `dono`) · `privacy_identity_invalid_code`/`privacy_identity_code_expired`/
   * `privacy_identity_code_locked` · `400 invalid_body`.
   */
  confirmIdentity(requestId: string, input: ConfirmPrivacyIdentityInput): Promise<Result<PrivacyRequestDetail>>;
  /**
   * `POST .../fulfil/correction` (fase L3, só `dono`, `canExecutePrivacyRequest`). `404 not_found` ·
   * `409 request_closed`/`subject_not_linked`/`identity_not_verified`/`type_not_applicable` ·
   * `403 forbidden`/`csrf_token_invalid` · `400 invalid_body`/`idempotency_key_required` ·
   * `503 unavailable`.
   */
  correctSubject(requestId: string, input: CorrectPrivacySubjectInput, idempotencyKey: string): Promise<Result<CorrectPrivacySubjectResult>>;
  /**
   * `POST .../fulfil/export` (fase L2, só `dono`, com step-up). `404 not_found` ·
   * `409 request_closed`/`subject_not_linked`/`identity_not_verified`/`two_factor_not_enrolled` ·
   * `403 forbidden`/`csrf_token_invalid`/`password_invalid` · `401 invalid_second_factor` ·
   * `429 account_locked`/`two_factor_locked` · `400 invalid_body`/`idempotency_key_required` ·
   * `503 unavailable` (link não configurado no servidor)/`two_factor_unavailable`.
   */
  fulfilExport(requestId: string, input: FulfilPrivacyExportInput, idempotencyKey: string): Promise<Result<FulfilPrivacyExportResult>>;
  /**
   * `POST .../fulfil/deletion` (fase L4, só `dono`, com step-up) — IRREVERSÍVEL. O que é eliminado vem
   * do VÍNCULO do pedido (`subjectKind`), nunca de escolha na tela. `404 not_found` ·
   * `409 request_closed`/`subject_not_linked`/`identity_not_verified`/`active_trip`/`driver_already_linked`/
   * `idempotency_key_reused` · `403 forbidden`/`csrf_token_invalid`/`password_invalid` ·
   * `401 invalid_second_factor` · `429 account_locked`/`two_factor_locked` ·
   * `400 invalid_body`/`idempotency_key_required` · `503 unavailable`/`two_factor_unavailable`.
   */
  fulfilDeletion(requestId: string, input: FulfilPrivacyDeletionInput, idempotencyKey: string): Promise<Result<FulfilPrivacyDeletionResult>>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A fila de casos mostra o código ABREVIADO: é o erro mais provável aqui, e o servidor só diria "corpo inválido". */
const RISK_CASE_ID_INVALID: ApiError = { kind: 'validation', fields: { riskCaseId: 'Cole o código completo, que aparece dentro da tela do caso. O código curto da lista não serve.' } };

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
    async subjectLookup(input) {
      const result = await request<unknown>({ path: '/v1/admin/privacy/subject-lookup', method: 'POST', body: { email: input.email }, fieldByCode: FIELD_BY_CODE });
      return finish(result, parsePrivacySubjectLookupResult);
    },
    async linkSubject(requestId, input) {
      if (!(CONCRETE_SUBJECT_KINDS as readonly string[]).includes(input.subjectKind)) throw new TypeError('privacy.linkSubject: subjectKind inválido');
      const result = await request<unknown>({
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/subject`,
        method: 'POST',
        body: { subjectKind: input.subjectKind, subjectId: input.subjectId, expectedVersion: input.expectedVersion },
        fieldByCode: FIELD_BY_CODE,
      });
      return finish(result, parsePrivacyRequestDetail);
    },
    async linkRiskCase(requestId, input) {
      const riskCaseId = input.riskCaseId.trim();
      if (!UUID_PATTERN.test(riskCaseId)) return { ok: false, error: RISK_CASE_ID_INVALID };
      const result = await request<unknown>({
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/risk-case`,
        method: 'POST',
        body: { riskCaseId, expectedVersion: input.expectedVersion },
        fieldByCode: FIELD_BY_CODE,
      });
      return finish(result, parsePrivacyRequestDetail);
    },
    async sendIdentityCode(requestId) {
      const result = await request<unknown>({ path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/identity/send-code`, method: 'POST', body: {}, fieldByCode: FIELD_BY_CODE });
      return finish(result, parsePrivacyIdentityEmailSent);
    },
    async confirmIdentity(requestId, input) {
      const body = 'method' in input ? { method: input.method, note: input.note, expectedVersion: input.expectedVersion } : { code: input.code, expectedVersion: input.expectedVersion };
      const result = await request<unknown>({ path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/identity/confirm`, method: 'POST', body, fieldByCode: FIELD_BY_CODE });
      return finish(result, parsePrivacyRequestDetail);
    },
    async correctSubject(requestId, input, idempotencyKey) {
      const result = await request<unknown>({
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/fulfil/correction`,
        method: 'POST',
        body: { ...(input.fullName !== undefined ? { fullName: input.fullName } : {}), ...(input.phone !== undefined ? { phone: input.phone } : {}) },
        idempotencyKey,
        fieldByCode: FIELD_BY_CODE,
      });
      return finish(result, parseCorrectPrivacySubjectResult);
    },
    async fulfilExport(requestId, input, idempotencyKey) {
      const result = await request<unknown>({
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/fulfil/export`,
        method: 'POST',
        body: { stepUp: { password: input.stepUp.password, code: input.stepUp.code } },
        idempotencyKey,
        fieldByCode: FIELD_BY_CODE,
      });
      return finish(result, parseFulfilPrivacyExportResult);
    },
    async fulfilDeletion(requestId, input, idempotencyKey) {
      const result = await request<unknown>({
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/fulfil/deletion`,
        method: 'POST',
        body: { stepUp: { password: input.stepUp.password, code: input.stepUp.code } },
        idempotencyKey,
        fieldByCode: FIELD_BY_CODE,
      });
      return finish(result, parseFulfilPrivacyDeletionResult);
    },
  };
}

export interface MockPrivacyOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
  /** IDs de conta (mesmo `subjectId` de `linkSubject`) com corrida não terminal — `fulfilDeletion` devolve `409 active_trip` (LG2). */
  readonly accountsWithActiveTrip?: readonly string[];
  /** IDs de candidatura (mesmo `subjectId` de `linkSubject`) já vinculada a um motorista — `fulfilDeletion` devolve `409 driver_already_linked`. */
  readonly driverApplicationsLinkedToDriver?: readonly string[];
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const NOT_FOUND: ApiError = { kind: 'not_found' };
const SUBJECT_NOT_FOUND: ApiError = { kind: 'privacy_subject_not_found' };
const INVALID_BODY: ApiError = { kind: 'unknown', message: 'Dados inválidos.' };
const DESCRIPTION_MAX = 2000;
const DEADLINE_DAYS_APPLIED = 15;
const DUE_SOON_DAYS = 3;
const RECEIVED_AT_MAX_PAST_DAYS = 30;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const DAY_MS = 86_400_000;
const TERMINAL_STATUSES: readonly PrivacyRequestStatus[] = ['fulfilled', 'partially_fulfilled', 'refused', 'withdrawn'];

/** Nota da verificação manual (§B5) — mesma régua de `IDENTITY_NOTE_MAX` (`privacy-request.ts`, servidor real). */
const IDENTITY_NOTE_MAX = 500;
/** `account_email_codes.max_attempts` padrão (migração 0014). */
const EMAIL_CODE_MAX_ATTEMPTS = 5;
/** TTL do código de verificação — mesma ordem de grandeza da config real (`AUTH_EMAIL_CODE_TTL_SECONDS`). */
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
/** Mesma régua de `fullName` da conta (`accounts.full_name`, ver `driver-onboarding.ts`/`privacy-request-service.ts`). */
const CORRECTION_FULL_NAME_MAX = 120;
/** §B7: no máximo 3 códigos por PEDIDO por dia. */
const IDENTITY_CODE_DAILY_LIMIT = 3;

/**
 * Universo FIXO que `subjectLookup` busca por e-mail (L1) — fixture claramente de teste (domínio
 * `@exemplo.com`, mesmo usado no placeholder de `CreatePrivacyRequestDialog`), não dado real: o mock
 * precisa de ALGO para achar, senão a tela de vínculo nunca sai do "nenhum resultado" neste modo.
 */
const MOCK_SUBJECTS: PrivacySubjectLookupResult = {
  accounts: [
    { id: 'privacy-mock-account-1', accountType: 'passenger', email: 'titular@exemplo.com', fullName: 'Titular de Teste', status: 'active', createdAt: '2026-01-10T12:00:00.000Z' },
    // Mesma pessoa do `risk-case-1` de `risk.ts`: sem ela, ligar um pedido a um caso nunca daria certo no modo simulado.
    { id: 'b1b1b1b1-0000-4000-8000-000000000001', accountType: 'passenger', email: 'passageiro.demo@example.com', fullName: 'Passageiro Demonstração', status: 'active', createdAt: '2026-01-12T12:00:00.000Z' },
  ],
  driverApplications: [{ id: 'privacy-mock-application-1', email: 'candidato@exemplo.com', name: 'Candidato de Teste', status: 'approved', createdAt: '2026-02-05T09:30:00.000Z' }],
  waitlistSignups: [{ id: 'privacy-mock-waitlist-1', email: 'espera@exemplo.com', createdAt: '2026-03-01T08:00:00.000Z' }],
};

/**
 * `id do caso → conta` dos casos semeados em `risk.ts` (L7). Os dois mocks não compartilham estado: a
 * prioridade do caso NÃO sobe na fila de casos do modo simulado — só o servidor real faz isso.
 */
const MOCK_RISK_CASE_ACCOUNT: ReadonlyMap<string, string> = new Map([
  ['risk-case-1', 'b1b1b1b1-0000-4000-8000-000000000001'],
  ['risk-case-2', 'd3d3d3d3-0000-4000-8000-000000000003'],
  ['risk-case-3', 'b4b4b4b4-0000-4000-8000-000000000004'],
]);

function subjectExistsInMock(kind: 'account' | 'driver_application' | 'waitlist', id: string): boolean {
  if (kind === 'account') return MOCK_SUBJECTS.accounts.some((a) => a.id === id);
  if (kind === 'driver_application') return MOCK_SUBJECTS.driverApplications.some((a) => a.id === id);
  return MOCK_SUBJECTS.waitlistSignups.some((a) => a.id === id);
}

interface MockIdentityCode {
  readonly code: string;
  attemptsLeft: number;
  readonly expiresAtMs: number;
}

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
  /** `request_id -> código vigente`, só enquanto não confirmado/vencido/travado. */
  const identityCodes = new Map<string, MockIdentityCode>();
  /** `request_id -> quando cada código foi enviado` (§B7: 3 por pedido por dia). */
  const codesSentAt = new Map<string, number[]>();
  /** `subjectId` passado a `linkSubject`, por pedido — não exposto em `PrivacyRequestDetail`, só para `fulfilDeletion` achar `active_trip`/`driver_already_linked`. */
  const subjectIdByRequest = new Map<string, string>();
  /** Replay de `fulfilDeletion` (LG3): mesma chave = mesmo resultado; outra chave depois de já ter executado = `idempotency_key_reused` (via de mão única, nunca re-executa). */
  const deletionReplay = new Map<string, { readonly idempotencyKey: string; readonly result: FulfilPrivacyDeletionResult }>();
  const accountsWithActiveTrip = new Set(options.accountsWithActiveTrip ?? []);
  const driverApplicationsLinkedToDriver = new Set(options.driverApplicationsLinkedToDriver ?? []);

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
        identityStatus: request.identityStatus,
        identityMethod: request.identityMethod,
        status: request.status,
        receivedAt: request.receivedAt,
        dueAt: request.dueAt,
        deadlineDaysApplied: request.deadlineDaysApplied,
        dueStatus: dueStatusOf(request.dueAt, nowMs, request.status),
        riskCaseId: request.riskCaseId,
        version: request.version,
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
        identityStatus: 'pending',
        identityMethod: null,
        status: 'received',
        receivedAt: receivedAtIso,
        dueAt,
        deadlineDaysApplied: DEADLINE_DAYS_APPLIED,
        dueStatus: dueStatusOf(dueAt, nowMs, 'received'),
        riskCaseId: null,
        version: 1,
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

    async subjectLookup(input) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      if (typeof input?.email !== 'string' || input.email.trim().length === 0) return { ok: false, error: INVALID_BODY };
      const email = input.email.trim().toLowerCase();
      return {
        ok: true,
        data: {
          accounts: MOCK_SUBJECTS.accounts.filter((a) => a.email.toLowerCase() === email),
          driverApplications: MOCK_SUBJECTS.driverApplications.filter((a) => a.email.toLowerCase() === email),
          waitlistSignups: MOCK_SUBJECTS.waitlistSignups.filter((a) => a.email.toLowerCase() === email),
        },
        origin: 'mock',
      };
    },

    async linkSubject(requestId, input) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const index = requests.findIndex((candidate) => candidate.id === requestId);
      if (index === -1) return { ok: false, error: NOT_FOUND };
      const found = requests[index]!;
      if (TERMINAL_STATUSES.includes(found.status)) return { ok: false, error: { kind: 'conflict', reason: 'request_closed' } };
      if (found.version !== input.expectedVersion) return { ok: false, error: { kind: 'conflict', reason: 'request_conflict' } };
      if (!(CONCRETE_SUBJECT_KINDS as readonly string[]).includes(input.subjectKind) || !subjectExistsInMock(input.subjectKind, input.subjectId)) {
        return { ok: false, error: SUBJECT_NOT_FOUND };
      }
      const nowMs = now();
      // O caso do antifraude é de UMA conta — trocar o sujeito derruba o vínculo (L7), como no servidor.
      const subjectChanged = found.subjectKind !== input.subjectKind || subjectIdByRequest.get(requestId) !== input.subjectId;
      subjectIdByRequest.set(requestId, input.subjectId);
      const updated: PrivacyRequestDetail = {
        ...found,
        subjectKind: input.subjectKind,
        riskCaseId: subjectChanged ? null : found.riskCaseId,
        version: found.version + 1,
        events: [...found.events, { kind: 'subject_linked', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(nowMs).toISOString() }],
      };
      requests[index] = updated;
      return { ok: true, data: { ...updated, dueStatus: dueStatusOf(updated.dueAt, nowMs, updated.status) }, origin: 'mock' };
    },

    async linkRiskCase(requestId, input) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const riskCaseId = input.riskCaseId.trim();
      if (riskCaseId.length === 0) return { ok: false, error: RISK_CASE_ID_INVALID };
      // Mesma ordem do serviço real (`privacy-request-service.ts#linkRiskCase`).
      const index = requests.findIndex((candidate) => candidate.id === requestId);
      if (index === -1) return { ok: false, error: NOT_FOUND };
      const found = requests[index]!;
      if (TERMINAL_STATUSES.includes(found.status)) return { ok: false, error: { kind: 'conflict', reason: 'request_closed' } };
      if (found.version !== input.expectedVersion) return { ok: false, error: { kind: 'conflict', reason: 'request_conflict' } };
      if (found.type !== 'automated_review') return { ok: false, error: { kind: 'conflict', reason: 'request_type_not_applicable' } };
      if (found.riskCaseId !== null && found.riskCaseId !== riskCaseId) return { ok: false, error: { kind: 'conflict', reason: 'risk_case_already_linked' } };
      const caseAccountId = MOCK_RISK_CASE_ACCOUNT.get(riskCaseId);
      if (caseAccountId === undefined) return { ok: false, error: { kind: 'privacy_risk_case_not_found' } };
      if (found.subjectKind !== 'account' || subjectIdByRequest.get(requestId) !== caseAccountId) return { ok: false, error: { kind: 'conflict', reason: 'subject_mismatch' } };
      const nowMs = now();
      if (found.riskCaseId === null) {
        requests[index] = {
          ...found,
          riskCaseId,
          version: found.version + 1,
          events: [...found.events, { kind: 'risk_case_linked', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(nowMs).toISOString() }],
        };
      }
      const updated = requests[index]!;
      return { ok: true, data: { ...updated, dueStatus: dueStatusOf(updated.dueAt, nowMs, updated.status) }, origin: 'mock' };
    },

    async sendIdentityCode(requestId) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const index = requests.findIndex((candidate) => candidate.id === requestId);
      if (index === -1) return { ok: false, error: NOT_FOUND };
      const found = requests[index]!;
      if (TERMINAL_STATUSES.includes(found.status)) return { ok: false, error: { kind: 'conflict', reason: 'request_closed' } };
      if (found.subjectKind !== 'account') return { ok: false, error: { kind: 'conflict', reason: 'subject_not_linked' } };
      const nowMs = now();
      const sentWithin24h = (codesSentAt.get(requestId) ?? []).filter((at) => at > nowMs - DAY_MS);
      if (sentWithin24h.length >= IDENTITY_CODE_DAILY_LIMIT) return { ok: false, error: { kind: 'rate_limited' } };
      codesSentAt.set(requestId, [...sentWithin24h, nowMs]);
      const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
      identityCodes.set(requestId, { code, attemptsLeft: EMAIL_CODE_MAX_ATTEMPTS, expiresAtMs: nowMs + EMAIL_CODE_TTL_MS });
      requests[index] = {
        ...found,
        events: [...found.events, { kind: 'identity_code_sent', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(nowMs).toISOString() }],
      };
      return { ok: true, data: { emailSent: true }, origin: 'mock' };
    },

    async confirmIdentity(requestId, input) {
      // `manual` só `dono` — checado SEMPRE, mesmo papel sem acesso à fila, igual ao serviço real.
      if ('method' in input && input.method === 'manual' && options.role() !== 'dono') return { ok: false, error: FORBIDDEN };
      if (denied()) return { ok: false, error: FORBIDDEN };
      const index = requests.findIndex((candidate) => candidate.id === requestId);
      if (index === -1) return { ok: false, error: NOT_FOUND };
      const found = requests[index]!;
      if (TERMINAL_STATUSES.includes(found.status)) return { ok: false, error: { kind: 'conflict', reason: 'request_closed' } };
      if (found.version !== input.expectedVersion) return { ok: false, error: { kind: 'conflict', reason: 'request_conflict' } };
      if (found.subjectKind === 'unidentified') return { ok: false, error: { kind: 'conflict', reason: 'subject_not_linked' } };

      const nowMs = now();
      if ('method' in input) {
        const note = input.note.trim();
        if (note.length < 1 || note.length > IDENTITY_NOTE_MAX) return { ok: false, error: INVALID_BODY };
        const updated: PrivacyRequestDetail = {
          ...found,
          identityStatus: 'verified',
          identityMethod: 'manual',
          version: found.version + 1,
          events: [...found.events, { kind: 'identity_verified', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note, createdAt: new Date(nowMs).toISOString() }],
        };
        requests[index] = updated;
        return { ok: true, data: { ...updated, dueStatus: dueStatusOf(updated.dueAt, nowMs, updated.status) }, origin: 'mock' };
      }

      if (found.subjectKind !== 'account') return { ok: false, error: { kind: 'conflict', reason: 'type_not_applicable' } };
      if (typeof input.code !== 'string' || !/^\d{6}$/.test(input.code)) return { ok: false, error: INVALID_BODY };

      const pending = identityCodes.get(requestId);
      if (!pending || pending.expiresAtMs < nowMs) {
        identityCodes.delete(requestId);
        return { ok: false, error: { kind: 'privacy_identity_code_expired' } };
      }
      if (pending.code !== input.code) {
        pending.attemptsLeft -= 1;
        if (pending.attemptsLeft <= 0) {
          identityCodes.delete(requestId);
          const updated: PrivacyRequestDetail = {
            ...found,
            identityStatus: 'failed',
            identityMethod: 'email_code',
            events: [...found.events, { kind: 'identity_failed', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: 'locked', createdAt: new Date(nowMs).toISOString() }],
          };
          requests[index] = updated;
          return { ok: false, error: { kind: 'privacy_identity_code_locked' } };
        }
        return { ok: false, error: { kind: 'privacy_identity_invalid_code', attemptsLeft: pending.attemptsLeft } };
      }

      identityCodes.delete(requestId);
      const updated: PrivacyRequestDetail = {
        ...found,
        identityStatus: 'verified',
        identityMethod: 'email_code',
        version: found.version + 1,
        events: [...found.events, { kind: 'identity_verified', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(nowMs).toISOString() }],
      };
      requests[index] = updated;
      return { ok: true, data: { ...updated, dueStatus: dueStatusOf(updated.dueAt, nowMs, updated.status) }, origin: 'mock' };
    },

    async correctSubject(requestId, input, idempotencyKey) {
      // Só `dono` (LG-D2) — checado SEMPRE, independente de `denied()` (que decide acesso à FILA, não à
      // execução): mesma regra do serviço real, onde o papel é checado na ROTA (`requireAdminRole('dono')`).
      if (options.role() !== 'dono') return { ok: false, error: FORBIDDEN };
      if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
        return { ok: false, error: { kind: 'unknown', message: 'Informe o cabeçalho Idempotency-Key.' } };
      }
      if (input.fullName === undefined && input.phone === undefined) return { ok: false, error: INVALID_BODY };
      if (input.fullName !== undefined && (typeof input.fullName !== 'string' || input.fullName.trim().length < 1 || input.fullName.trim().length > CORRECTION_FULL_NAME_MAX)) {
        return { ok: false, error: INVALID_BODY };
      }

      const index = requests.findIndex((candidate) => candidate.id === requestId);
      if (index === -1) return { ok: false, error: NOT_FOUND };
      const found = requests[index]!;
      if (TERMINAL_STATUSES.includes(found.status)) return { ok: false, error: { kind: 'conflict', reason: 'request_closed' } };
      if (found.subjectKind === 'unidentified') return { ok: false, error: { kind: 'conflict', reason: 'subject_not_linked' } };
      if (found.identityStatus !== 'verified') return { ok: false, error: { kind: 'conflict', reason: 'identity_not_verified' } };
      if (found.subjectKind !== 'account') return { ok: false, error: { kind: 'conflict', reason: 'type_not_applicable' } };

      // Este mock não modela uma CONTA de verdade (só `PrivacyRequestDetail`) — sem valor atual para
      // comparar, `fields` reflete os campos ENVIADOS, não os que de fato mudariam numa conta real (mesmo
      // simplificação deliberada do mock do pacote, ver `project_l0_fila_lgpd_painel`/L3 no admin).
      const fields: CorrectPrivacySubjectResult['fields'] = [
        ...(input.fullName !== undefined ? (['fullName'] as const) : []),
        ...(input.phone !== undefined ? (['phone'] as const) : []),
      ];
      if (fields.length === 0) return { ok: true, data: { fields: [] }, origin: 'mock' };
      const nowMs = now();
      requests[index] = {
        ...found,
        events: [...found.events, { kind: 'corrected', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(nowMs).toISOString() }],
      };
      return { ok: true, data: { fields }, origin: 'mock' };
    },

    async fulfilExport(requestId, input, idempotencyKey) {
      // Só `dono` (LG-D2), igual à rota real — e a checagem vem ANTES de qualquer outra, como no servidor.
      if (options.role() !== 'dono') return { ok: false, error: FORBIDDEN };
      if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
        return { ok: false, error: { kind: 'unknown', message: 'Informe o cabeçalho Idempotency-Key.' } };
      }
      // Exportar EXIGE step-up: sem senha e código, o servidor recusa antes de olhar o pedido.
      if (!input.stepUp?.password || !input.stepUp?.code) return { ok: false, error: INVALID_BODY };

      const index = requests.findIndex((candidate) => candidate.id === requestId);
      if (index === -1) return { ok: false, error: NOT_FOUND };
      const found = requests[index]!;
      if (TERMINAL_STATUSES.includes(found.status)) return { ok: false, error: { kind: 'conflict', reason: 'request_closed' } };
      if (found.subjectKind === 'unidentified') return { ok: false, error: { kind: 'conflict', reason: 'subject_not_linked' } };
      if (found.identityStatus !== 'verified') return { ok: false, error: { kind: 'conflict', reason: 'identity_not_verified' } };

      const nowMs = now();
      // 7 dias, como o servidor (`EXPORT_TOKEN_TTL_DAYS`). O token em si nunca aparece aqui.
      const expiresAt = new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();
      requests[index] = {
        ...found,
        events: [...found.events, { kind: 'export_sent', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(nowMs).toISOString() }],
      };
      return { ok: true, data: { emailSent: true, expiresAt }, origin: 'mock' };
    },

    async fulfilDeletion(requestId, input, idempotencyKey) {
      // Só `dono` (LG-D2), igual à rota real — e a checagem vem ANTES de qualquer outra, como no servidor.
      if (options.role() !== 'dono') return { ok: false, error: FORBIDDEN };
      if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
        return { ok: false, error: { kind: 'unknown', message: 'Informe o cabeçalho Idempotency-Key.' } };
      }
      // Eliminar EXIGE step-up: sem senha e código, o servidor recusa antes de olhar o pedido.
      if (!input.stepUp?.password || !input.stepUp?.code) return { ok: false, error: INVALID_BODY };

      const index = requests.findIndex((candidate) => candidate.id === requestId);
      if (index === -1) return { ok: false, error: NOT_FOUND };
      const found = requests[index]!;
      if (TERMINAL_STATUSES.includes(found.status)) return { ok: false, error: { kind: 'conflict', reason: 'request_closed' } };
      if (found.subjectKind === 'unidentified') return { ok: false, error: { kind: 'conflict', reason: 'subject_not_linked' } };
      if (found.identityStatus !== 'verified') return { ok: false, error: { kind: 'conflict', reason: 'identity_not_verified' } };

      // LG3: via de mão única — mesma chave repete o resultado já executado; outra chave depois disso é conflito.
      const cached = deletionReplay.get(requestId);
      if (cached) {
        if (cached.idempotencyKey === idempotencyKey) return { ok: true, data: cached.result, origin: 'mock' };
        return { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } };
      }

      const subjectId = subjectIdByRequest.get(requestId);
      let outcome: FulfilPrivacyDeletionResult['outcome'];
      if (found.subjectKind === 'account') {
        if (subjectId !== undefined && accountsWithActiveTrip.has(subjectId)) return { ok: false, error: { kind: 'conflict', reason: 'active_trip' } };
        outcome = 'account_deleted';
      } else if (found.subjectKind === 'driver_application') {
        if (subjectId !== undefined && driverApplicationsLinkedToDriver.has(subjectId)) return { ok: false, error: { kind: 'conflict', reason: 'driver_already_linked' } };
        outcome = 'application_deleted';
      } else {
        outcome = 'waitlist_deleted';
      }

      const nowMs = now();
      const result: FulfilPrivacyDeletionResult = { outcome };
      deletionReplay.set(requestId, { idempotencyKey, result });
      requests[index] = {
        ...found,
        events: [...found.events, { kind: 'deletion_executed', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(nowMs).toISOString() }],
      };
      return { ok: true, data: result, origin: 'mock' };
    },
  };
}
