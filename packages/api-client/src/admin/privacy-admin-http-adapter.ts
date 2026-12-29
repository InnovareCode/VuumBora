/**
 * Adaptador `http` de `AdminPrivacyPort` (L0+L1+L2+L3): `GET/POST /v1/admin/privacy/requests`,
 * `GET /v1/admin/privacy/requests/:id`, `POST /v1/admin/privacy/subject-lookup`,
 * `POST /v1/admin/privacy/requests/:id/subject`, `.../identity/{send-code,confirm}`,
 * `.../fulfil/correction`, `.../fulfil/export` e `.../fulfil/deletion` (`apps/api/src/routes/
 * admin-privacy-route.ts`). Mesmo transporte de `platform-fee-admin-http-adapter.ts` (`./admin-http`).
 */
import type { CursorPage } from '../index';
import { fieldsOfCatalog } from '../server-error';
import { createAdminHttpRequester, type AdminHttpOptions } from './admin-http';
import {
  ADMIN_PRIVACY_ERRORS,
  CONCRETE_SUBJECT_KINDS,
  PRIVACY_REQUEST_TYPES,
  type AdminPrivacyPort,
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
  type PrivacyRequestEvent,
  type PrivacyRequestIdentityMethod,
  type PrivacyRequestIdentityStatus,
  type PrivacyRequestQueueItem,
  type PrivacyRequestStatus,
  type PrivacyRequestType,
  type PrivacySubjectAccountMatch,
  type PrivacySubjectDriverApplicationMatch,
  type PrivacySubjectLookupInput,
  type PrivacySubjectLookupResult,
  type PrivacySubjectWaitlistMatch,
} from './types';

export type PrivacyAdminHttpOptions = AdminHttpOptions;

const FIELDS = fieldsOfCatalog(ADMIN_PRIVACY_ERRORS);
const STATUSES: readonly string[] = ['received', 'identity_pending', 'in_progress', 'waiting_requester', 'fulfilled', 'partially_fulfilled', 'refused', 'withdrawn'];
const CHANNELS: readonly string[] = ['email', 'self_service', 'app', 'other'];
const SUBJECT_KINDS: readonly string[] = ['account', 'driver_application', 'waitlist', 'unidentified'];
const DUE_STATUSES: readonly string[] = ['on_time', 'due_soon', 'overdue'];
const IDENTITY_STATUSES: readonly string[] = ['pending', 'verified', 'failed', 'not_required'];
const IDENTITY_METHODS: readonly string[] = ['app_session', 'email_code', 'manual'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isText(value: unknown): value is string {
  return typeof value === 'string';
}
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function isOneOf(value: unknown, allowed: readonly string[]): boolean {
  return typeof value === 'string' && allowed.includes(value);
}

function parseQueueItem(value: unknown): PrivacyRequestQueueItem | null {
  if (!isRecord(value)) return null;
  const { id, protocol, type, channel, subjectKind, identityStatus, identityMethod, status, receivedAt, dueAt, deadlineDaysApplied, dueStatus, riskCaseId, version, createdAt } = value;
  if (!isText(id) || !isText(protocol)) return null;
  if (!isOneOf(type, PRIVACY_REQUEST_TYPES)) return null;
  if (!isOneOf(channel, CHANNELS) || !isOneOf(subjectKind, SUBJECT_KINDS) || !isOneOf(status, STATUSES) || !isOneOf(dueStatus, DUE_STATUSES)) return null;
  if (!isOneOf(identityStatus, IDENTITY_STATUSES)) return null;
  if (identityMethod !== null && !isOneOf(identityMethod, IDENTITY_METHODS)) return null;
  if (riskCaseId !== null && !isText(riskCaseId)) return null;
  if (!isText(receivedAt) || !isText(dueAt) || !isFiniteNumber(deadlineDaysApplied) || !isFiniteNumber(version) || !isText(createdAt)) return null;
  return {
    id,
    protocol,
    type: type as PrivacyRequestType,
    channel: channel as PrivacyRequestQueueItem['channel'],
    subjectKind: subjectKind as PrivacyRequestQueueItem['subjectKind'],
    identityStatus: identityStatus as PrivacyRequestIdentityStatus,
    identityMethod: identityMethod as PrivacyRequestIdentityMethod | null,
    status: status as PrivacyRequestStatus,
    receivedAt,
    dueAt,
    deadlineDaysApplied,
    dueStatus: dueStatus as PrivacyRequestQueueItem['dueStatus'],
    riskCaseId: riskCaseId as string | null,
    version,
    createdAt,
  };
}

function parseEvent(value: unknown): PrivacyRequestEvent | null {
  if (!isRecord(value)) return null;
  const { kind, fromStatus, toStatus, adminId, actor, note, createdAt } = value;
  if (!isText(kind) || !isText(createdAt)) return null;
  if (fromStatus !== null && !isOneOf(fromStatus, STATUSES)) return null;
  if (toStatus !== null && !isOneOf(toStatus, STATUSES)) return null;
  if (adminId !== null && !isText(adminId)) return null;
  if (actor !== 'admin' && actor !== 'system') return null;
  if (note !== null && !isText(note)) return null;
  return {
    kind,
    fromStatus: fromStatus as PrivacyRequestStatus | null,
    toStatus: toStatus as PrivacyRequestStatus | null,
    adminId: adminId as string | null,
    actor,
    note: note as string | null,
    createdAt,
  };
}

function parseDetail(value: unknown): PrivacyRequestDetail | null {
  const base = parseQueueItem(value);
  if (!base || !isRecord(value)) return null;
  const { requesterEmail, description, events } = value;
  if (!isText(requesterEmail) || !Array.isArray(events)) return null;
  if (description !== null && !isText(description)) return null;
  const parsedEvents = events.map(parseEvent);
  if (parsedEvents.some((event) => event === null)) return null;
  return { ...base, requesterEmail, description: description as string | null, events: parsedEvents as PrivacyRequestEvent[] };
}

function parsePage(value: unknown): CursorPage<PrivacyRequestQueueItem> | null {
  if (!isRecord(value) || !Array.isArray(value['items'])) return null;
  const items = value['items'].map(parseQueueItem);
  if (items.some((item) => item === null)) return null;
  const nextCursor = value['nextCursor'];
  return { items: items as PrivacyRequestQueueItem[], ...(isText(nextCursor) ? { nextCursor } : {}) };
}

function parseAccountMatch(value: unknown): PrivacySubjectAccountMatch | null {
  if (!isRecord(value)) return null;
  const { id, accountType, email, fullName, status, createdAt } = value;
  if (!isText(id) || (accountType !== 'passenger' && accountType !== 'driver') || !isText(email) || !isText(fullName) || !isText(status) || !isText(createdAt)) return null;
  return { id, accountType, email, fullName, status, createdAt };
}

function parseDriverApplicationMatch(value: unknown): PrivacySubjectDriverApplicationMatch | null {
  if (!isRecord(value)) return null;
  const { id, email, name, status, createdAt } = value;
  if (!isText(id) || !isText(email) || !isText(name) || !isText(status) || !isText(createdAt)) return null;
  return { id, email, name, status, createdAt };
}

function parseWaitlistMatch(value: unknown): PrivacySubjectWaitlistMatch | null {
  if (!isRecord(value)) return null;
  const { id, email, createdAt } = value;
  if (!isText(id) || !isText(email) || !isText(createdAt)) return null;
  return { id, email, createdAt };
}

function parseSubjectLookupResult(value: unknown): PrivacySubjectLookupResult | null {
  if (!isRecord(value)) return null;
  const { accounts, driverApplications, waitlistSignups } = value;
  if (!Array.isArray(accounts) || !Array.isArray(driverApplications) || !Array.isArray(waitlistSignups)) return null;
  const parsedAccounts = accounts.map(parseAccountMatch);
  const parsedApplications = driverApplications.map(parseDriverApplicationMatch);
  const parsedWaitlist = waitlistSignups.map(parseWaitlistMatch);
  if (parsedAccounts.some((a) => a === null) || parsedApplications.some((a) => a === null) || parsedWaitlist.some((a) => a === null)) return null;
  return {
    accounts: parsedAccounts as PrivacySubjectAccountMatch[],
    driverApplications: parsedApplications as PrivacySubjectDriverApplicationMatch[],
    waitlistSignups: parsedWaitlist as PrivacySubjectWaitlistMatch[],
  };
}

function parseEmailSent(value: unknown): { readonly emailSent: boolean } | null {
  if (!isRecord(value) || typeof value['emailSent'] !== 'boolean') return null;
  return { emailSent: value['emailSent'] };
}

const CORRECTION_FIELDS: readonly string[] = ['fullName', 'phone'];

function parseCorrectionResult(value: unknown): CorrectPrivacySubjectResult | null {
  if (!isRecord(value) || !Array.isArray(value['fields'])) return null;
  const fields = value['fields'];
  if (fields.some((field) => !isOneOf(field, CORRECTION_FIELDS))) return null;
  return { fields: fields as CorrectPrivacySubjectResult['fields'] };
}

function parseFulfilExportResult(value: unknown): FulfilPrivacyExportResult | null {
  if (!isRecord(value) || typeof value['emailSent'] !== 'boolean' || !isText(value['expiresAt'])) return null;
  return { emailSent: value['emailSent'], expiresAt: value['expiresAt'] };
}

const DELETION_OUTCOMES: readonly string[] = ['account_deleted', 'application_deleted', 'waitlist_deleted'];

function parseFulfilDeletionResult(value: unknown): FulfilPrivacyDeletionResult | null {
  if (!isRecord(value) || !isOneOf(value['outcome'], DELETION_OUTCOMES)) return null;
  return { outcome: value['outcome'] as FulfilPrivacyDeletionResult['outcome'] };
}

export function createHttpAdminPrivacy(options: PrivacyAdminHttpOptions): AdminPrivacyPort {
  const request = createAdminHttpRequester(options, 'createHttpAdminPrivacy');
  return {
    async queue(input = {}) {
      const query = new URLSearchParams();
      if (input.status !== undefined) query.set('status', input.status);
      if (input.type !== undefined) query.set('type', input.type);
      if (input.due !== undefined) query.set('due', input.due);
      if (input.cursor !== undefined) query.set('cursor', input.cursor);
      if (input.limit !== undefined) query.set('limit', String(input.limit));
      const qs = query.toString();
      return request({ method: 'GET', path: `/v1/admin/privacy/requests${qs ? `?${qs}` : ''}`, fields: FIELDS, parse: parsePage });
    },
    async create(input: CreatePrivacyRequestInput) {
      return request({
        method: 'POST',
        path: '/v1/admin/privacy/requests',
        body: { type: input.type, requesterEmail: input.requesterEmail, ...(input.description !== undefined ? { description: input.description } : {}), receivedAt: input.receivedAt },
        fields: FIELDS,
        parse: parseQueueItem,
      });
    },
    async request(requestId: string) {
      return request({ method: 'GET', path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}`, fields: FIELDS, parse: parseDetail });
    },
    async subjectLookup(input: PrivacySubjectLookupInput) {
      return request({ method: 'POST', path: '/v1/admin/privacy/subject-lookup', body: { email: input.email }, fields: FIELDS, parse: parseSubjectLookupResult });
    },
    async linkSubject(requestId: string, input: LinkPrivacySubjectInput) {
      if (!(CONCRETE_SUBJECT_KINDS as readonly string[]).includes(input.subjectKind)) throw new TypeError('createHttpAdminPrivacy.linkSubject: subjectKind inválido');
      return request({
        method: 'POST',
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/subject`,
        body: { subjectKind: input.subjectKind, subjectId: input.subjectId, expectedVersion: input.expectedVersion },
        fields: FIELDS,
        parse: parseDetail,
      });
    },
    async linkRiskCase(requestId: string, input: LinkRiskCaseInput) {
      return request({
        method: 'POST',
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/risk-case`,
        body: { riskCaseId: input.riskCaseId, expectedVersion: input.expectedVersion },
        fields: FIELDS,
        parse: parseDetail,
      });
    },
    async sendIdentityCode(requestId: string) {
      return request({
        method: 'POST',
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/identity/send-code`,
        body: {},
        fields: FIELDS,
        parse: parseEmailSent,
      });
    },
    async confirmIdentity(requestId: string, input: ConfirmPrivacyIdentityInput) {
      const body = 'method' in input ? { method: input.method, note: input.note, expectedVersion: input.expectedVersion } : { code: input.code, expectedVersion: input.expectedVersion };
      return request({
        method: 'POST',
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/identity/confirm`,
        body,
        fields: FIELDS,
        parse: parseDetail,
      });
    },
    async correctSubject(requestId: string, input: CorrectPrivacySubjectInput, idempotencyKey: string) {
      return request({
        method: 'POST',
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/fulfil/correction`,
        body: { ...(input.fullName !== undefined ? { fullName: input.fullName } : {}), ...(input.phone !== undefined ? { phone: input.phone } : {}) },
        headers: { 'Idempotency-Key': idempotencyKey },
        fields: FIELDS,
        parse: parseCorrectionResult,
      });
    },
    async fulfilExport(requestId: string, input: FulfilPrivacyExportInput, idempotencyKey: string) {
      return request({
        method: 'POST',
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/fulfil/export`,
        body: { stepUp: input.stepUp },
        headers: { 'Idempotency-Key': idempotencyKey },
        fields: FIELDS,
        parse: parseFulfilExportResult,
      });
    },
    async fulfilDeletion(requestId: string, input: FulfilPrivacyDeletionInput, idempotencyKey: string) {
      return request({
        method: 'POST',
        path: `/v1/admin/privacy/requests/${encodeURIComponent(requestId)}/fulfil/deletion`,
        body: { stepUp: input.stepUp },
        headers: { 'Idempotency-Key': idempotencyKey },
        fields: FIELDS,
        parse: parseFulfilDeletionResult,
      });
    },
  };
}
