import {
  PRIVACY_REQUEST_STATUSES,
  PRIVACY_REQUEST_TYPES,
  type CorrectPrivacySubjectResult,
  type FulfilPrivacyDeletionResult,
  type FulfilPrivacyExportResult,
  type PrivacyCorrectionField,
  type PrivacyDeletionOutcome,
  type PrivacyRequestDetail,
  type PrivacyRequestEvent,
  type PrivacyRequestQueueItem,
  type PrivacyRequestQueueResult,
  type PrivacySubjectAccountMatch,
  type PrivacySubjectDriverApplicationMatch,
  type PrivacySubjectLookupResult,
  type PrivacySubjectWaitlistMatch,
} from './privacyTypes';

/** Validação das respostas da fila LGPD — mesmo padrão autocontido e FALHA FECHADA de `fareResponses.ts`. */

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

type Obj = Readonly<Record<string, unknown>>;

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });

function isRecord(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function typeOf(value: unknown): string {
  if (value === undefined) return 'ausente';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'lista';
  if (value === '') return 'texto vazio';
  return typeof value === 'string' ? 'texto' : typeof value;
}

function requireObject(raw: unknown, what: string): Parsed<Obj> {
  return isRecord(raw) ? ok(raw) : fail(`${what}: esperado objeto, veio ${typeOf(raw)}`);
}

function text(source: Obj, name: string): Parsed<string> {
  const value = source[name];
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto, veio ${typeOf(value)}`);
}

function nullableText(source: Obj, name: string): Parsed<string | null> {
  const value = source[name];
  if (value === null) return ok(null);
  return typeof value === 'string' ? ok(value) : fail(`campo "${name}": esperado texto ou null, veio ${typeOf(value)}`);
}

function nonNegativeInt(source: Obj, name: string): Parsed<number> {
  const value = source[name];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? ok(value) : fail(`campo "${name}": esperado inteiro não-negativo, veio ${typeOf(value)}`);
}

function oneOf<T extends string>(source: Obj, name: string, allowed: readonly T[]): Parsed<T> {
  const value = source[name];
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? ok(value as T) : fail(`campo "${name}": esperado um de ${allowed.join('/')}, veio ${typeOf(value)}`);
}

function nullableOneOf<T extends string>(source: Obj, name: string, allowed: readonly T[]): Parsed<T | null> {
  const value = source[name];
  if (value === null) return ok(null);
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? ok(value as T) : fail(`campo "${name}": esperado um de ${allowed.join('/')} ou null, veio ${typeOf(value)}`);
}

const CHANNELS = ['email', 'self_service', 'app', 'other'] as const;
const SUBJECT_KINDS = ['account', 'driver_application', 'waitlist', 'unidentified'] as const;
const DUE_STATUSES = ['on_time', 'due_soon', 'overdue'] as const;
const IDENTITY_STATUSES = ['pending', 'verified', 'failed', 'not_required'] as const;
const IDENTITY_METHODS = ['app_session', 'email_code', 'manual'] as const;

export function parsePrivacyRequestQueueItem(raw: unknown): Parsed<PrivacyRequestQueueItem> {
  const body = requireObject(raw, 'pedido da fila LGPD');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`pedido da fila LGPD: ${id.reason}`);
  const protocol = text(v, 'protocol');
  if (!protocol.ok) return fail(`pedido da fila LGPD: ${protocol.reason}`);
  const type = oneOf(v, 'type', PRIVACY_REQUEST_TYPES);
  if (!type.ok) return fail(`pedido da fila LGPD: ${type.reason}`);
  const channel = oneOf(v, 'channel', CHANNELS);
  if (!channel.ok) return fail(`pedido da fila LGPD: ${channel.reason}`);
  const subjectKind = oneOf(v, 'subjectKind', SUBJECT_KINDS);
  if (!subjectKind.ok) return fail(`pedido da fila LGPD: ${subjectKind.reason}`);
  const identityStatus = oneOf(v, 'identityStatus', IDENTITY_STATUSES);
  if (!identityStatus.ok) return fail(`pedido da fila LGPD: ${identityStatus.reason}`);
  const identityMethod = nullableOneOf(v, 'identityMethod', IDENTITY_METHODS);
  if (!identityMethod.ok) return fail(`pedido da fila LGPD: ${identityMethod.reason}`);
  const status = oneOf(v, 'status', PRIVACY_REQUEST_STATUSES);
  if (!status.ok) return fail(`pedido da fila LGPD: ${status.reason}`);
  const receivedAt = text(v, 'receivedAt');
  if (!receivedAt.ok) return fail(`pedido da fila LGPD: ${receivedAt.reason}`);
  const dueAt = text(v, 'dueAt');
  if (!dueAt.ok) return fail(`pedido da fila LGPD: ${dueAt.reason}`);
  const deadlineDaysApplied = nonNegativeInt(v, 'deadlineDaysApplied');
  if (!deadlineDaysApplied.ok) return fail(`pedido da fila LGPD: ${deadlineDaysApplied.reason}`);
  const dueStatus = oneOf(v, 'dueStatus', DUE_STATUSES);
  if (!dueStatus.ok) return fail(`pedido da fila LGPD: ${dueStatus.reason}`);
  const riskCaseId = nullableText(v, 'riskCaseId');
  if (!riskCaseId.ok) return fail(`pedido da fila LGPD: ${riskCaseId.reason}`);
  const version = nonNegativeInt(v, 'version');
  if (!version.ok) return fail(`pedido da fila LGPD: ${version.reason}`);
  const createdAt = text(v, 'createdAt');
  if (!createdAt.ok) return fail(`pedido da fila LGPD: ${createdAt.reason}`);
  return ok({
    id: id.value,
    protocol: protocol.value,
    type: type.value,
    channel: channel.value,
    subjectKind: subjectKind.value,
    identityStatus: identityStatus.value,
    identityMethod: identityMethod.value,
    status: status.value,
    receivedAt: receivedAt.value,
    dueAt: dueAt.value,
    deadlineDaysApplied: deadlineDaysApplied.value,
    dueStatus: dueStatus.value,
    riskCaseId: riskCaseId.value,
    version: version.value,
    createdAt: createdAt.value,
  });
}

export function parsePrivacyRequestQueueResponse(raw: unknown): Parsed<PrivacyRequestQueueResult> {
  const body = requireObject(raw, 'fila LGPD');
  if (!body.ok) return body;
  const itemsRaw = body.value['items'];
  if (!Array.isArray(itemsRaw)) return fail(`fila LGPD: campo "items": esperado lista, veio ${typeOf(itemsRaw)}`);
  const items: PrivacyRequestQueueItem[] = [];
  for (const item of itemsRaw) {
    const parsed = parsePrivacyRequestQueueItem(item);
    if (!parsed.ok) return fail(`fila LGPD: ${parsed.reason}`);
    items.push(parsed.value);
  }
  const nextCursorRaw = body.value['nextCursor'];
  if (nextCursorRaw !== undefined && nextCursorRaw !== null && typeof nextCursorRaw !== 'string') return fail(`fila LGPD: campo "nextCursor": esperado texto ou null, veio ${typeOf(nextCursorRaw)}`);
  return ok({ items, nextCursor: nextCursorRaw ?? null });
}

function parsePrivacyRequestEvent(raw: unknown): Parsed<PrivacyRequestEvent> {
  const body = requireObject(raw, 'evento da trilha');
  if (!body.ok) return body;
  const v = body.value;
  const kind = text(v, 'kind');
  if (!kind.ok) return fail(`evento da trilha: ${kind.reason}`);
  const fromStatusRaw = v['fromStatus'];
  if (fromStatusRaw !== null && !(PRIVACY_REQUEST_STATUSES as readonly string[]).includes(fromStatusRaw as string)) return fail(`evento da trilha: campo "fromStatus" inválido: ${typeOf(fromStatusRaw)}`);
  const toStatusRaw = v['toStatus'];
  if (toStatusRaw !== null && !(PRIVACY_REQUEST_STATUSES as readonly string[]).includes(toStatusRaw as string)) return fail(`evento da trilha: campo "toStatus" inválido: ${typeOf(toStatusRaw)}`);
  const adminId = nullableText(v, 'adminId');
  if (!adminId.ok) return fail(`evento da trilha: ${adminId.reason}`);
  const actor = v['actor'];
  if (actor !== 'admin' && actor !== 'system') return fail(`evento da trilha: campo "actor": esperado admin/system, veio ${typeOf(actor)}`);
  const note = nullableText(v, 'note');
  if (!note.ok) return fail(`evento da trilha: ${note.reason}`);
  const createdAt = text(v, 'createdAt');
  if (!createdAt.ok) return fail(`evento da trilha: ${createdAt.reason}`);
  return ok({
    kind: kind.value,
    fromStatus: fromStatusRaw as PrivacyRequestEvent['fromStatus'],
    toStatus: toStatusRaw as PrivacyRequestEvent['toStatus'],
    adminId: adminId.value,
    actor,
    note: note.value,
    createdAt: createdAt.value,
  });
}

export function parsePrivacyRequestDetail(raw: unknown): Parsed<PrivacyRequestDetail> {
  const base = parsePrivacyRequestQueueItem(raw);
  if (!base.ok) return base;
  const body = requireObject(raw, 'detalhe do pedido');
  if (!body.ok) return body;
  const requesterEmail = text(body.value, 'requesterEmail');
  if (!requesterEmail.ok) return fail(`detalhe do pedido: ${requesterEmail.reason}`);
  const description = nullableText(body.value, 'description');
  if (!description.ok) return fail(`detalhe do pedido: ${description.reason}`);
  const eventsRaw = body.value['events'];
  if (!Array.isArray(eventsRaw)) return fail(`detalhe do pedido: campo "events": esperado lista, veio ${typeOf(eventsRaw)}`);
  const events: PrivacyRequestEvent[] = [];
  for (const event of eventsRaw) {
    const parsed = parsePrivacyRequestEvent(event);
    if (!parsed.ok) return fail(`detalhe do pedido: ${parsed.reason}`);
    events.push(parsed.value);
  }
  return ok({ ...base.value, requesterEmail: requesterEmail.value, description: description.value, events });
}

const ACCOUNT_TYPES = ['passenger', 'driver'] as const;

function parsePrivacySubjectAccountMatch(raw: unknown): Parsed<PrivacySubjectAccountMatch> {
  const body = requireObject(raw, 'conta encontrada');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`conta encontrada: ${id.reason}`);
  const accountType = oneOf(v, 'accountType', ACCOUNT_TYPES);
  if (!accountType.ok) return fail(`conta encontrada: ${accountType.reason}`);
  const email = text(v, 'email');
  if (!email.ok) return fail(`conta encontrada: ${email.reason}`);
  const fullName = text(v, 'fullName');
  if (!fullName.ok) return fail(`conta encontrada: ${fullName.reason}`);
  const status = text(v, 'status');
  if (!status.ok) return fail(`conta encontrada: ${status.reason}`);
  const createdAt = text(v, 'createdAt');
  if (!createdAt.ok) return fail(`conta encontrada: ${createdAt.reason}`);
  return ok({ id: id.value, accountType: accountType.value, email: email.value, fullName: fullName.value, status: status.value, createdAt: createdAt.value });
}

function parsePrivacySubjectDriverApplicationMatch(raw: unknown): Parsed<PrivacySubjectDriverApplicationMatch> {
  const body = requireObject(raw, 'candidatura encontrada');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`candidatura encontrada: ${id.reason}`);
  const email = text(v, 'email');
  if (!email.ok) return fail(`candidatura encontrada: ${email.reason}`);
  const name = text(v, 'name');
  if (!name.ok) return fail(`candidatura encontrada: ${name.reason}`);
  const status = text(v, 'status');
  if (!status.ok) return fail(`candidatura encontrada: ${status.reason}`);
  const createdAt = text(v, 'createdAt');
  if (!createdAt.ok) return fail(`candidatura encontrada: ${createdAt.reason}`);
  return ok({ id: id.value, email: email.value, name: name.value, status: status.value, createdAt: createdAt.value });
}

function parsePrivacySubjectWaitlistMatch(raw: unknown): Parsed<PrivacySubjectWaitlistMatch> {
  const body = requireObject(raw, 'inscrição encontrada');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`inscrição encontrada: ${id.reason}`);
  const email = text(v, 'email');
  if (!email.ok) return fail(`inscrição encontrada: ${email.reason}`);
  const createdAt = text(v, 'createdAt');
  if (!createdAt.ok) return fail(`inscrição encontrada: ${createdAt.reason}`);
  return ok({ id: id.value, email: email.value, createdAt: createdAt.value });
}

export function parsePrivacySubjectLookupResult(raw: unknown): Parsed<PrivacySubjectLookupResult> {
  const body = requireObject(raw, 'busca de titular');
  if (!body.ok) return body;
  const accountsRaw = body.value['accounts'];
  const applicationsRaw = body.value['driverApplications'];
  const waitlistRaw = body.value['waitlistSignups'];
  if (!Array.isArray(accountsRaw)) return fail(`busca de titular: campo "accounts": esperado lista, veio ${typeOf(accountsRaw)}`);
  if (!Array.isArray(applicationsRaw)) return fail(`busca de titular: campo "driverApplications": esperado lista, veio ${typeOf(applicationsRaw)}`);
  if (!Array.isArray(waitlistRaw)) return fail(`busca de titular: campo "waitlistSignups": esperado lista, veio ${typeOf(waitlistRaw)}`);
  const accounts: PrivacySubjectAccountMatch[] = [];
  for (const entry of accountsRaw) {
    const parsed = parsePrivacySubjectAccountMatch(entry);
    if (!parsed.ok) return fail(`busca de titular: ${parsed.reason}`);
    accounts.push(parsed.value);
  }
  const driverApplications: PrivacySubjectDriverApplicationMatch[] = [];
  for (const entry of applicationsRaw) {
    const parsed = parsePrivacySubjectDriverApplicationMatch(entry);
    if (!parsed.ok) return fail(`busca de titular: ${parsed.reason}`);
    driverApplications.push(parsed.value);
  }
  const waitlistSignups: PrivacySubjectWaitlistMatch[] = [];
  for (const entry of waitlistRaw) {
    const parsed = parsePrivacySubjectWaitlistMatch(entry);
    if (!parsed.ok) return fail(`busca de titular: ${parsed.reason}`);
    waitlistSignups.push(parsed.value);
  }
  return ok({ accounts, driverApplications, waitlistSignups });
}

export function parsePrivacyIdentityEmailSent(raw: unknown): Parsed<{ readonly emailSent: boolean }> {
  const body = requireObject(raw, 'envio do código');
  if (!body.ok) return body;
  const value = body.value['emailSent'];
  if (typeof value !== 'boolean') return fail(`envio do código: campo "emailSent": esperado booleano, veio ${typeOf(value)}`);
  return ok({ emailSent: value });
}

const CORRECTION_FIELDS = ['fullName', 'phone'] as const satisfies readonly PrivacyCorrectionField[];

export function parseCorrectPrivacySubjectResult(raw: unknown): Parsed<CorrectPrivacySubjectResult> {
  const body = requireObject(raw, 'correção de dados do titular');
  if (!body.ok) return body;
  const fieldsRaw = body.value['fields'];
  if (!Array.isArray(fieldsRaw)) return fail(`correção de dados do titular: campo "fields": esperado lista, veio ${typeOf(fieldsRaw)}`);
  const fields: PrivacyCorrectionField[] = [];
  for (const entry of fieldsRaw) {
    if (!(CORRECTION_FIELDS as readonly string[]).includes(entry as string)) {
      return fail(`correção de dados do titular: campo "fields": esperado fullName/phone, veio ${typeOf(entry)}`);
    }
    fields.push(entry as PrivacyCorrectionField);
  }
  return ok({ fields });
}

/** Pacote de dados (L2): a resposta diz se o e-mail saiu e até quando o link vale — nunca o token. */
export function parseFulfilPrivacyExportResult(raw: unknown): Parsed<FulfilPrivacyExportResult> {
  const body = requireObject(raw, 'envio do pacote de dados');
  if (!body.ok) return body;
  const emailSent = body.value['emailSent'];
  if (typeof emailSent !== 'boolean') return fail(`envio do pacote de dados: campo "emailSent": esperado booleano, veio ${typeOf(emailSent)}`);
  const expiresAt = text(body.value, 'expiresAt');
  if (!expiresAt.ok) return expiresAt;
  return ok({ emailSent, expiresAt: expiresAt.value });
}

const DELETION_OUTCOMES = ['account_deleted', 'application_deleted', 'waitlist_deleted'] as const satisfies readonly PrivacyDeletionOutcome[];

/** Eliminação do sujeito (L4): só diz O QUE foi eliminado — decidido pelo vínculo, nunca pela tela. */
export function parseFulfilPrivacyDeletionResult(raw: unknown): Parsed<FulfilPrivacyDeletionResult> {
  const body = requireObject(raw, 'eliminação de dado do titular');
  if (!body.ok) return body;
  const outcome = oneOf(body.value, 'outcome', DELETION_OUTCOMES);
  if (!outcome.ok) return fail(`eliminação de dado do titular: ${outcome.reason}`);
  return ok({ outcome: outcome.value });
}
