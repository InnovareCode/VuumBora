import { PRIVACY_REQUEST_STATUSES, PRIVACY_REQUEST_TYPES, type PrivacyRequestDetail, type PrivacyRequestEvent, type PrivacyRequestQueueItem, type PrivacyRequestQueueResult } from './privacyTypes';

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

const CHANNELS = ['email', 'self_service', 'app', 'other'] as const;
const SUBJECT_KINDS = ['account', 'driver_application', 'waitlist', 'unidentified'] as const;
const DUE_STATUSES = ['on_time', 'due_soon', 'overdue'] as const;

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
  const createdAt = text(v, 'createdAt');
  if (!createdAt.ok) return fail(`pedido da fila LGPD: ${createdAt.reason}`);
  return ok({
    id: id.value,
    protocol: protocol.value,
    type: type.value,
    channel: channel.value,
    subjectKind: subjectKind.value,
    status: status.value,
    receivedAt: receivedAt.value,
    dueAt: dueAt.value,
    deadlineDaysApplied: deadlineDaysApplied.value,
    dueStatus: dueStatus.value,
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
