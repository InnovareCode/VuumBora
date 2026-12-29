/**
 * Adaptador `mock` da fila LGPD no painel (L0+L1+L2+L3, `docs/arquitetura-antifraude-e-fila-lgpd.md` §B).
 * Mesmo molde de `platform-fee-mock-adapter.ts`: papel fecha a porta ANTES de qualquer outra checagem
 * (exceto a recusa de `manual`/`correctSubject`/`fulfilExport` por papel, que são SEMPRE checadas mesmo
 * sem `failNext`, igual ao servidor); `Idempotency-Key` só é exigido em `correctSubject`/`fulfilExport`
 * (o documento só a torna obrigatória em `fulfil/*`).
 *
 * L2: `fulfilExport` nunca devolve o "token" (este mock nem gera um) — só `{ emailSent, expiresAt }`,
 * mesmo contrato do servidor real; replay por `Idempotency-Key` devolve a MESMA resposta.
 *
 * L1: `subjectLookup` busca nas listas SEMEADAS (`options.subjects`); `linkSubject` e
 * `identity/{send-code,confirm}` modelam de verdade `version` (concorrência otimista) e as transições de
 * `identityStatus`. O conteúdo do código de e-mail NÃO é simulado (não há HMAC nem envio aqui) — qualquer
 * código de 6 dígitos confere como certo; para exercitar `invalid_code`/`code_locked`/`code_expired`, use
 * `control.failNext(...)`.
 *
 * L3: `correctSubject` não modela uma "conta" de verdade (este adaptador só conhece `PrivacyRequestDetail`,
 * nunca `accounts`) — por isso não tenta simular o valor ANTIGO na nota do evento, só registra `corrected`
 * com os campos pedidos. Quem precisa do texto com o valor antigo/novo (como o teste do servidor real)
 * confere contra `apps/api`, não contra este mock.
 *
 * L4: `fulfilDeletion` é IRREVERSÍVEL e via de mão única (LG3) — mesma chave = replay do resultado já
 * executado; qualquer OUTRA chave depois da execução = `409 idempotency_key_reused` (nunca re-executa).
 * O `outcome` vem do `subjectKind` do pedido, nunca de escolha de quem chama. Para exercitar `active_trip`
 * (LG2) e `driver_already_linked`, semeie `options.accountsWithActiveTrip`/`driverApplicationsLinkedToDriver`
 * com o MESMO `subjectId` passado a `linkSubject` — este mock guarda esse vínculo internamente (não exposto
 * em `PrivacyRequestDetail`, mesma lacuna documentada acima para `correctSubject`).
 *
 * L7 (art. 20, §A3): `linkRiskCase` vincula o pedido a um caso do antifraude SEMEADO em `options.riskCases`
 * (este mock não conhece `AdminRiskPort` — não existe adaptador compartilhado entre as duas fatias ainda).
 * Religar ao MESMO caso já vinculado é no-op; a outro caso é `risk_case_already_linked`. A prioridade do
 * caso semeado sobe para `'high'` (nunca desce) a cada chamada bem-sucedida — leia com
 * `control.riskCasePriorityOf(riskCaseId)`, já que `RiskCaseDetail` não é modelado aqui.
 */
import type { CursorPage, Result } from '../index';
import { catalogError, NETWORK_FAILURE } from '../server-error';
import { failWith, succeed } from '../trip/result';
import {
  ADMIN_PRIVACY_ERRORS,
  canManagePrivacyQueue,
  PRIVACY_REQUEST_TYPES,
  type AdminPrivacyErrorCode,
  type AdminPrivacyPort,
  type AdminRole,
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
  type PrivacyRequestStatus,
  type PrivacySubjectAccountMatch,
  type PrivacySubjectDriverApplicationMatch,
  type PrivacySubjectLookupInput,
  type PrivacySubjectLookupResult,
  type PrivacySubjectWaitlistMatch,
  type RiskCasePriority,
} from './types';

export interface MockAdminPrivacySubjects {
  readonly accounts?: readonly PrivacySubjectAccountMatch[];
  readonly driverApplications?: readonly PrivacySubjectDriverApplicationMatch[];
  readonly waitlistSignups?: readonly PrivacySubjectWaitlistMatch[];
}

/** Caso do antifraude semeado para `linkRiskCase` (L7) — este mock não modela `RiskCaseDetail` inteiro, só o necessário à checagem de sujeito. */
export interface MockAdminPrivacyRiskCase {
  readonly id: string;
  readonly subjectAccountId: string;
  /** Padrão `'normal'` — mesmo padrão do servidor (`risk_cases.priority`). */
  readonly priority?: RiskCasePriority;
}

export interface MockAdminPrivacyOptions {
  /** Papel deste admin. Obrigatório: não há papel padrão. */
  readonly role: AdminRole;
  readonly clock?: () => number;
  readonly nextId?: () => string;
  /** Pedidos semeados, mais antigo primeiro. Padrão: fila vazia. */
  readonly requests?: readonly PrivacyRequestDetail[];
  /** Universo que `subjectLookup` busca por e-mail (L1). Padrão: nenhum sujeito. */
  readonly subjects?: MockAdminPrivacySubjects;
  /** IDs de conta (mesmo `subjectId` de `linkSubject`) com corrida não terminal — `fulfilDeletion` devolve `409 active_trip` (LG2). */
  readonly accountsWithActiveTrip?: readonly string[];
  /** IDs de candidatura (mesmo `subjectId` de `linkSubject`) já vinculada a um motorista — `fulfilDeletion` devolve `409 driver_already_linked`. */
  readonly driverApplicationsLinkedToDriver?: readonly string[];
  /** Casos do antifraude que `linkRiskCase` (L7) pode encontrar por `riskCaseId`. Padrão: nenhum. */
  readonly riskCases?: readonly MockAdminPrivacyRiskCase[];
}

export interface MockAdminPrivacyControl {
  failNext(code: AdminPrivacyErrorCode | 'network'): void;
  setRole(role: AdminRole): void;
  /** Prioridade ATUAL do caso semeado (L7) — `undefined` se o id não foi semeado. */
  riskCasePriorityOf(riskCaseId: string): RiskCasePriority | undefined;
}

export interface MockAdminPrivacy {
  readonly port: AdminPrivacyPort;
  readonly control: MockAdminPrivacyControl;
}

/** Semeado para TODOS os tipos (§B3: "15 dias corridos para todos os tipos", `provisional=true`). */
const DEADLINE_DAYS_APPLIED = 15;
const DUE_SOON_DAYS = 3;
const RECEIVED_AT_MAX_PAST_DAYS = 30;
const DESCRIPTION_MAX = 2000;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const TERMINAL_STATUSES: readonly PrivacyRequestStatus[] = ['fulfilled', 'partially_fulfilled', 'refused', 'withdrawn'];
const DAY_MS = 86_400_000;
/** Mesma validade do servidor real (§B5, `EXPORT_TOKEN_TTL_DAYS`). */
const EXPORT_TOKEN_TTL_MS = 7 * DAY_MS;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCalendarDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/** Mesma forma do CHECK `privacy_requests_requester_email_shape` (0050). */
function isRequesterEmail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const email = value.trim();
  if (email.length < 3 || email.length > 254 || /\s/.test(email)) return false;
  const at = email.indexOf('@');
  return at > 0 && at < email.length - 1 && email.indexOf('@', at + 1) === -1;
}

function isValidCreateInput(input: unknown): input is CreatePrivacyRequestInput {
  if (!isRecord(input)) return false;
  const { type, requesterEmail, description, receivedAt } = input;
  if (typeof type !== 'string' || !(PRIVACY_REQUEST_TYPES as readonly string[]).includes(type)) return false;
  if (!isRequesterEmail(requesterEmail)) return false;
  if (description !== undefined && (typeof description !== 'string' || description.length > DESCRIPTION_MAX)) return false;
  if (!isCalendarDate(receivedAt)) return false;
  return true;
}

/** LG9: `receivedAt <= now` e `receivedAt >= now - 30 dias`, contra o relógio do mock (nunca o do processo real). */
function isReceivedAtInRange(receivedAt: string, nowMs: number): boolean {
  const receivedMs = Date.parse(`${receivedAt}T00:00:00Z`);
  return receivedMs <= nowMs && receivedMs >= nowMs - RECEIVED_AT_MAX_PAST_DAYS * DAY_MS;
}

/** `on_time` / `due_soon` (≤ 3 dias) / `overdue` — nunca para pedido num estado terminal (§B3). */
function dueStatusOf(dueAt: string, nowMs: number, status: PrivacyRequestStatus): PrivacyRequestDueStatus {
  if (TERMINAL_STATUSES.includes(status)) return 'on_time';
  const dueMs = Date.parse(dueAt);
  if (dueMs < nowMs) return 'overdue';
  if (dueMs <= nowMs + DUE_SOON_DAYS * DAY_MS) return 'due_soon';
  return 'on_time';
}

export function createMockAdminPrivacy(options: MockAdminPrivacyOptions): MockAdminPrivacy {
  const clock = options.clock ?? Date.now;
  let counter = 0;
  const protocolCounters = new Map<number, number>();
  const nextId = options.nextId ?? (() => `privacy-request-mock-${++counter}`);
  let role = options.role;
  let forcedFailure: AdminPrivacyErrorCode | 'network' | undefined;
  const requests: PrivacyRequestDetail[] = [...(options.requests ?? [])];
  const subjects: MockAdminPrivacySubjects = options.subjects ?? {};
  /** `request_id -> quantos códigos enviados nas últimas 24h` (§B7: 3 por pedido por dia). */
  const codesSentAt = new Map<string, number[]>();
  const IDENTITY_CODE_DAILY_LIMIT = 3;
  /** Replay de `fulfilExport` por `Idempotency-Key` (mesma chave = mesma resposta, sem mintar outro "token"). */
  const exportReplay = new Map<string, { readonly idempotencyKey: string; readonly result: FulfilPrivacyExportResult }>();
  /** `subjectId` passado a `linkSubject`, por pedido — não exposto em `PrivacyRequestDetail` (mesma lacuna de `correctSubject`), só para `fulfilDeletion` achar `active_trip`/`driver_already_linked`. */
  const subjectIdByRequest = new Map<string, string>();
  /** Replay de `fulfilDeletion` (LG3): mesma chave = mesmo resultado; outra chave depois de já ter executado = `idempotency_key_reused` (via de mão única, nunca re-executa). */
  const deletionReplay = new Map<string, { readonly idempotencyKey: string; readonly result: FulfilPrivacyDeletionResult }>();
  const accountsWithActiveTrip = new Set(options.accountsWithActiveTrip ?? []);
  const driverApplicationsLinkedToDriver = new Set(options.driverApplicationsLinkedToDriver ?? []);
  /** `riskCaseId -> subjectAccountId` dos casos semeados (L7) — nunca muda depois de semeado. */
  const riskCaseSubjectAccountId = new Map((options.riskCases ?? []).map((riskCase) => [riskCase.id, riskCase.subjectAccountId] as const));
  /** `riskCaseId -> priority` ATUAL (L7) — só sobe para `'high'`, nunca desce (mesmo molde de `bumpPriorityToHigh` no servidor). */
  const riskCasePriority = new Map<string, RiskCasePriority>((options.riskCases ?? []).map((riskCase) => [riskCase.id, riskCase.priority ?? 'normal'] as const));

  const fail = (code: AdminPrivacyErrorCode) => failWith(catalogError(ADMIN_PRIVACY_ERRORS, code));

  function guard(): { readonly ok: false; readonly error: ReturnType<typeof catalogError> } | undefined {
    const forced = forcedFailure;
    forcedFailure = undefined;
    if (forced === 'network') return failWith(NETWORK_FAILURE);
    if (forced !== undefined) return fail(forced);
    if (!canManagePrivacyQueue(role)) return fail('forbidden');
    return undefined;
  }

  function nextProtocol(year: number): string {
    const n = (protocolCounters.get(year) ?? 0) + 1;
    protocolCounters.set(year, n);
    return `LGPD-${year}-${String(n).padStart(6, '0')}`;
  }

  async function queue(input: PrivacyRequestQueueInput = {}): Promise<Result<CursorPage<PrivacyRequestQueueItem>>> {
    const blocked = guard();
    if (blocked) return blocked;
    const limit = input.limit ?? DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return fail('invalid_body');
    const nowMs = clock();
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
    // Mais recente primeiro (mesma ordem de `privacy-request-repository.ts#listQueue`).
    filtered = [...filtered].reverse();
    let start = 0;
    if (input.cursor !== undefined) {
      const at = filtered.findIndex((request) => request.id === input.cursor);
      if (at === -1) return fail('invalid_cursor');
      start = at + 1;
    }
    const page = filtered.slice(start, start + limit);
    const last = page[page.length - 1];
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
    return succeed({ items, ...(start + limit < filtered.length && last ? { nextCursor: last.id } : {}) });
  }

  async function create(input: CreatePrivacyRequestInput): Promise<Result<PrivacyRequestQueueItem>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (!isValidCreateInput(input)) return fail('invalid_body');
    const nowMs = clock();
    if (!isReceivedAtInRange(input.receivedAt, nowMs)) return fail('received_at_out_of_range');

    const now = new Date(nowMs).toISOString();
    const receivedAtIso = `${input.receivedAt}T00:00:00.000Z`;
    const dueAt = new Date(Date.parse(receivedAtIso) + DEADLINE_DAYS_APPLIED * DAY_MS).toISOString();
    const year = Number(input.receivedAt.slice(0, 4));
    const event: PrivacyRequestEvent = { kind: 'created', fromStatus: null, toStatus: 'received', adminId: null, actor: 'admin', note: null, createdAt: now };
    const created: PrivacyRequestDetail = {
      id: nextId(),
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
      createdAt: now,
      requesterEmail: (input.requesterEmail as string).trim().toLowerCase(),
      description: input.description !== undefined && input.description.trim().length > 0 ? input.description.trim() : null,
      events: [event],
    };
    requests.push(created);
    const { requesterEmail, description, events, ...queueItem } = created;
    return succeed(queueItem);
  }

  async function request(requestId: string): Promise<Result<PrivacyRequestDetail>> {
    const blocked = guard();
    if (blocked) return blocked;
    const found = requests.find((candidate) => candidate.id === requestId);
    if (!found) return fail('not_found');
    const nowMs = clock();
    return succeed({ ...found, dueStatus: dueStatusOf(found.dueAt, nowMs, found.status) });
  }

  async function subjectLookup(input: PrivacySubjectLookupInput): Promise<Result<PrivacySubjectLookupResult>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (typeof input?.email !== 'string' || input.email.trim().length === 0) return fail('invalid_body');
    const email = input.email.trim().toLowerCase();
    return succeed({
      accounts: (subjects.accounts ?? []).filter((a) => a.email.toLowerCase() === email),
      driverApplications: (subjects.driverApplications ?? []).filter((a) => a.email.toLowerCase() === email),
      waitlistSignups: (subjects.waitlistSignups ?? []).filter((a) => a.email.toLowerCase() === email),
    });
  }

  function subjectExists(kind: LinkPrivacySubjectInput['subjectKind'], id: string): boolean {
    if (kind === 'account') return (subjects.accounts ?? []).some((a) => a.id === id);
    if (kind === 'driver_application') return (subjects.driverApplications ?? []).some((a) => a.id === id);
    return (subjects.waitlistSignups ?? []).some((a) => a.id === id);
  }

  async function linkSubject(requestId: string, input: LinkPrivacySubjectInput): Promise<Result<PrivacyRequestDetail>> {
    const blocked = guard();
    if (blocked) return blocked;
    const index = requests.findIndex((candidate) => candidate.id === requestId);
    if (index === -1) return fail('not_found');
    const found = requests[index]!;
    if (TERMINAL_STATUSES.includes(found.status)) return fail('request_closed');
    if (found.version !== input.expectedVersion) return fail('request_conflict');
    if (!subjectExists(input.subjectKind, input.subjectId)) return fail('subject_not_found');
    // L7: o caso do antifraude é de UMA conta — trocar o sujeito derruba o vínculo, como no servidor.
    const subjectChanged = found.subjectKind !== input.subjectKind || subjectIdByRequest.get(requestId) !== input.subjectId;
    subjectIdByRequest.set(requestId, input.subjectId);
    const updated: PrivacyRequestDetail = {
      ...found,
      subjectKind: input.subjectKind,
      riskCaseId: subjectChanged ? null : found.riskCaseId,
      version: found.version + 1,
      events: [...found.events, { kind: 'subject_linked', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(clock()).toISOString() }],
    };
    requests[index] = updated;
    const nowMs = clock();
    return succeed({ ...updated, dueStatus: dueStatusOf(updated.dueAt, nowMs, updated.status) });
  }

  /** L7 (art. 20, §A3) — mesma ORDEM de checagem do serviço real (`privacy-request-service.ts#linkRiskCase`). */
  async function linkRiskCase(requestId: string, input: LinkRiskCaseInput): Promise<Result<PrivacyRequestDetail>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (typeof input?.riskCaseId !== 'string' || input.riskCaseId.trim().length === 0) return fail('invalid_body');
    if (typeof input?.expectedVersion !== 'number' || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) return fail('invalid_body');

    const index = requests.findIndex((candidate) => candidate.id === requestId);
    if (index === -1) return fail('not_found');
    const found = requests[index]!;
    if (TERMINAL_STATUSES.includes(found.status)) return fail('request_closed');
    if (found.version !== input.expectedVersion) return fail('request_conflict');
    if (found.type !== 'automated_review') return fail('request_type_not_applicable');
    if (found.riskCaseId !== null && found.riskCaseId !== input.riskCaseId) return fail('risk_case_already_linked');

    const caseSubjectAccountId = riskCaseSubjectAccountId.get(input.riskCaseId);
    if (caseSubjectAccountId === undefined) return fail('risk_case_not_found');
    if (found.subjectKind !== 'account' || subjectIdByRequest.get(requestId) !== caseSubjectAccountId) return fail('subject_mismatch');

    const alreadyLinked = found.riskCaseId === input.riskCaseId;
    // Sobe SEMPRE para 'high' (escalonou agora ou já estava) — mesmo molde de `bumpPriorityToHigh` no servidor; nunca desce.
    riskCasePriority.set(input.riskCaseId, 'high');

    if (!alreadyLinked) {
      requests[index] = {
        ...found,
        riskCaseId: input.riskCaseId,
        version: found.version + 1,
        events: [...found.events, { kind: 'risk_case_linked', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(clock()).toISOString() }],
      };
    }
    const updated = requests[index]!;
    const nowMs = clock();
    return succeed({ ...updated, dueStatus: dueStatusOf(updated.dueAt, nowMs, updated.status) });
  }

  async function sendIdentityCode(requestId: string): Promise<Result<{ readonly emailSent: boolean }>> {
    const blocked = guard();
    if (blocked) return blocked;
    const index = requests.findIndex((candidate) => candidate.id === requestId);
    if (index === -1) return fail('not_found');
    const found = requests[index]!;
    if (TERMINAL_STATUSES.includes(found.status)) return fail('request_closed');
    if (found.subjectKind !== 'account') return fail('subject_not_linked');
    const nowMs = clock();
    const sentWithin24h = (codesSentAt.get(requestId) ?? []).filter((at) => at > nowMs - DAY_MS);
    if (sentWithin24h.length >= IDENTITY_CODE_DAILY_LIMIT) return fail('code_rate_limited');
    codesSentAt.set(requestId, [...sentWithin24h, nowMs]);
    requests[index] = {
      ...found,
      events: [...found.events, { kind: 'identity_code_sent', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(nowMs).toISOString() }],
    };
    return succeed({ emailSent: true });
  }

  async function confirmIdentity(requestId: string, input: ConfirmPrivacyIdentityInput): Promise<Result<PrivacyRequestDetail>> {
    // `manual` só `dono` — checado SEMPRE, mesmo sem `failNext` (mesma regra do serviço real).
    if ('method' in input && input.method === 'manual' && role !== 'dono') return fail('forbidden');
    const blocked = guard();
    if (blocked) return blocked;
    const index = requests.findIndex((candidate) => candidate.id === requestId);
    if (index === -1) return fail('not_found');
    const found = requests[index]!;
    if (TERMINAL_STATUSES.includes(found.status)) return fail('request_closed');
    if (found.version !== input.expectedVersion) return fail('request_conflict');
    if (found.subjectKind === 'unidentified') return fail('subject_not_linked');

    let method: PrivacyRequestIdentityMethod;
    let note: string | null = null;
    if ('method' in input) {
      method = 'manual';
      note = input.note;
    } else {
      if (found.subjectKind !== 'account') return fail('type_not_applicable');
      if (typeof input.code !== 'string' || !/^\d{6}$/.test(input.code)) return fail('invalid_body');
      method = 'email_code';
    }
    const updated: PrivacyRequestDetail = {
      ...found,
      identityStatus: 'verified' as PrivacyRequestIdentityStatus,
      identityMethod: method,
      version: found.version + 1,
      events: [...found.events, { kind: 'identity_verified', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note, createdAt: new Date(clock()).toISOString() }],
    };
    requests[index] = updated;
    const nowMs = clock();
    return succeed({ ...updated, dueStatus: dueStatusOf(updated.dueAt, nowMs, updated.status) });
  }

  async function correctSubject(requestId: string, input: CorrectPrivacySubjectInput, idempotencyKey: string): Promise<Result<CorrectPrivacySubjectResult>> {
    // Só `dono` (LG-D2) — checado SEMPRE, mesmo sem `failNext`, igual ao `manual` de `confirmIdentity`.
    if (role !== 'dono') return fail('forbidden');
    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) return fail('idempotency_key_required');
    const blocked = guard();
    if (blocked) return blocked;
    if (input.fullName === undefined && input.phone === undefined) return fail('invalid_body');
    if (input.fullName !== undefined && (typeof input.fullName !== 'string' || input.fullName.trim().length < 1 || input.fullName.trim().length > 120)) return fail('invalid_body');

    const index = requests.findIndex((candidate) => candidate.id === requestId);
    if (index === -1) return fail('not_found');
    const found = requests[index]!;
    if (TERMINAL_STATUSES.includes(found.status)) return fail('request_closed');
    if (found.subjectKind === 'unidentified') return fail('subject_not_linked');
    if (found.identityStatus !== 'verified') return fail('identity_not_verified');
    if (found.subjectKind !== 'account') return fail('type_not_applicable');

    const fields: CorrectPrivacySubjectResult['fields'] = [
      ...(input.fullName !== undefined ? (['fullName'] as const) : []),
      ...(input.phone !== undefined ? (['phone'] as const) : []),
    ];
    if (fields.length === 0) return succeed({ fields: [] });
    requests[index] = {
      ...found,
      events: [...found.events, { kind: 'corrected', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(clock()).toISOString() }],
    };
    return succeed({ fields });
  }

  async function fulfilExport(requestId: string, input: FulfilPrivacyExportInput, idempotencyKey: string): Promise<Result<FulfilPrivacyExportResult>> {
    // Só dono (LG-D2) — checado SEMPRE, mesmo sem `failNext`, igual ao `correctSubject`.
    if (role !== 'dono') return fail('forbidden');
    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) return fail('idempotency_key_required');
    // Step-up SIMPLIFICADO (mesmo molde de `fare-admin-mock-adapter.ts`): só confere presença de
    // `password`/`code`; `failNext` simula `password_invalid`/`account_locked`/`two_factor_*`.
    if (!input.stepUp?.password || !input.stepUp?.code) return fail('invalid_body');
    const blocked = guard();
    if (blocked) return blocked;

    const index = requests.findIndex((candidate) => candidate.id === requestId);
    if (index === -1) return fail('not_found');
    const found = requests[index]!;
    if (TERMINAL_STATUSES.includes(found.status)) return fail('request_closed');
    if (found.subjectKind === 'unidentified') return fail('subject_not_linked');
    if (found.identityStatus !== 'verified') return fail('identity_not_verified');

    const cached = exportReplay.get(requestId);
    if (cached && cached.idempotencyKey === idempotencyKey) return succeed(cached.result);

    const result: FulfilPrivacyExportResult = { emailSent: true, expiresAt: new Date(clock() + EXPORT_TOKEN_TTL_MS).toISOString() };
    exportReplay.set(requestId, { idempotencyKey, result });
    requests[index] = {
      ...found,
      events: [...found.events, { kind: 'export_sent', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(clock()).toISOString() }],
    };
    return succeed(result);
  }

  async function fulfilDeletion(requestId: string, input: FulfilPrivacyDeletionInput, idempotencyKey: string): Promise<Result<FulfilPrivacyDeletionResult>> {
    // Só dono (LG-D2) — checado SEMPRE, mesmo sem `failNext`, igual a `correctSubject`/`fulfilExport`.
    if (role !== 'dono') return fail('forbidden');
    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) return fail('idempotency_key_required');
    // Step-up SIMPLIFICADO (mesmo molde de `fulfilExport`): só confere presença de `password`/`code`.
    if (!input.stepUp?.password || !input.stepUp?.code) return fail('invalid_body');
    const blocked = guard();
    if (blocked) return blocked;

    const index = requests.findIndex((candidate) => candidate.id === requestId);
    if (index === -1) return fail('not_found');
    const found = requests[index]!;
    if (TERMINAL_STATUSES.includes(found.status)) return fail('request_closed');
    if (found.subjectKind === 'unidentified') return fail('subject_not_linked');
    if (found.identityStatus !== 'verified') return fail('identity_not_verified');

    // LG3: via de mão única — mesma chave repete o resultado já executado; outra chave depois disso é conflito.
    const cached = deletionReplay.get(requestId);
    if (cached) return cached.idempotencyKey === idempotencyKey ? succeed(cached.result) : fail('idempotency_key_reused');

    const subjectId = subjectIdByRequest.get(requestId);
    let outcome: FulfilPrivacyDeletionResult['outcome'];
    if (found.subjectKind === 'account') {
      if (subjectId !== undefined && accountsWithActiveTrip.has(subjectId)) return fail('active_trip');
      outcome = 'account_deleted';
    } else if (found.subjectKind === 'driver_application') {
      if (subjectId !== undefined && driverApplicationsLinkedToDriver.has(subjectId)) return fail('driver_already_linked');
      outcome = 'application_deleted';
    } else {
      outcome = 'waitlist_deleted';
    }

    const result: FulfilPrivacyDeletionResult = { outcome };
    deletionReplay.set(requestId, { idempotencyKey, result });
    requests[index] = {
      ...found,
      events: [...found.events, { kind: 'deletion_executed', fromStatus: null, toStatus: null, adminId: null, actor: 'admin', note: null, createdAt: new Date(clock()).toISOString() }],
    };
    return succeed(result);
  }

  return {
    port: { queue, create, request, subjectLookup, linkSubject, linkRiskCase, sendIdentityCode, confirmIdentity, correctSubject, fulfilExport, fulfilDeletion },
    control: {
      failNext(code) {
        forcedFailure = code;
      },
      setRole(next) {
        role = next;
      },
      riskCasePriorityOf(riskCaseId) {
        return riskCasePriority.get(riskCaseId);
      },
    },
  };
}
