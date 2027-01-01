import {
  SAFETY_ALERT_KINDS,
  SAFETY_ALERT_RAISED_BY_ROLES,
  type AdminSafetyAlertSummary,
  type SafetyAlertKind,
  type SafetyAlertListPage,
  type SafetyAlertPoint,
  type SafetyAlertRaisedByRole,
} from './safetyAlertTypes';

/**
 * Validação da resposta do quadro `ops.sos` (§8/C15) — mesmo padrão autocontido e FALHA FECHADA de
 * `adminTripResponses.ts`/`documentReviewResponses.ts`: formato fora do contrato nunca vira dado na
 * tela, vira `contract_mismatch` (ver `createHttpSafetyAlertAdapter`).
 */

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

function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

function text(source: Obj, name: string): Parsed<string> {
  const value = source[name];
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto, veio ${typeOf(value)}`);
}

function optionalText(source: Obj, name: string): Parsed<string | undefined> {
  const value = source[name];
  if (value === undefined || value === null) return ok(undefined);
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto ou ausente, veio ${typeOf(value)}`);
}

function finiteNumber(source: Obj, name: string): Parsed<number> {
  const value = source[name];
  return typeof value === 'number' && Number.isFinite(value) ? ok(value) : fail(`campo "${name}": esperado número, veio ${typeOf(value)}`);
}

function raisedByRole(source: Obj, name: string): Parsed<SafetyAlertRaisedByRole> {
  const value = source[name];
  return oneOf(SAFETY_ALERT_RAISED_BY_ROLES, value) ? ok(value) : fail(`campo "${name}": ator desconhecido (${typeOf(value)})`);
}

function alertKind(source: Obj, name: string): Parsed<SafetyAlertKind> {
  const value = source[name];
  return oneOf(SAFETY_ALERT_KINDS, value) ? ok(value) : fail(`campo "${name}": tipo de alerta desconhecido (${typeOf(value)})`);
}

function parsePoint(raw: unknown, what: string): Parsed<SafetyAlertPoint> {
  if (!isRecord(raw)) return fail(`${what}: esperado objeto, veio ${typeOf(raw)}`);
  const latitude = finiteNumber(raw, 'latitude');
  if (!latitude.ok) return fail(`${what}: ${latitude.reason}`);
  const longitude = finiteNumber(raw, 'longitude');
  if (!longitude.ok) return fail(`${what}: ${longitude.reason}`);
  return ok({ latitude: latitude.value, longitude: longitude.value });
}

function parseAlert(raw: unknown, what: string): Parsed<AdminSafetyAlertSummary> {
  if (!isRecord(raw)) return fail(`${what}: esperado objeto, veio ${typeOf(raw)}`);
  const alertId = text(raw, 'alertId');
  if (!alertId.ok) return fail(`${what}: ${alertId.reason}`);
  const tripId = text(raw, 'tripId');
  if (!tripId.ok) return fail(`${what}: ${tripId.reason}`);
  const kind = alertKind(raw, 'kind');
  if (!kind.ok) return fail(`${what}: ${kind.reason}`);
  const role = raisedByRole(raw, 'raisedByRole');
  if (!role.ok) return fail(`${what}: ${role.reason}`);
  const raisedById = text(raw, 'raisedById');
  if (!raisedById.ok) return fail(`${what}: ${raisedById.reason}`);
  const createdAt = text(raw, 'createdAt');
  if (!createdAt.ok) return fail(`${what}: ${createdAt.reason}`);
  let point: SafetyAlertPoint | undefined;
  if (raw['point'] !== undefined && raw['point'] !== null) {
    const parsed = parsePoint(raw['point'], `${what}, campo "point"`);
    if (!parsed.ok) return parsed;
    point = parsed.value;
  }
  return ok({
    alertId: alertId.value,
    tripId: tripId.value,
    kind: kind.value,
    raisedByRole: role.value,
    raisedById: raisedById.value,
    ...(point ? { point } : {}),
    createdAt: createdAt.value,
  });
}

/** `GET /safety-alerts`: `{ items, nextCursor? }`. Mesma convenção das outras listas do painel. */
export function parseSafetyAlertListResponse(raw: unknown): Parsed<SafetyAlertListPage> {
  if (!isRecord(raw)) return fail(`alertas de SOS: esperado objeto, veio ${typeOf(raw)}`);
  const items = raw['items'];
  if (!Array.isArray(items)) return fail(`alertas de SOS: campo "items": esperado lista, veio ${typeOf(items)}`);
  const parsed: AdminSafetyAlertSummary[] = [];
  for (const [index, item] of items.entries()) {
    const one = parseAlert(item, `alertas de SOS, item ${index}`);
    if (!one.ok) return one;
    parsed.push(one.value);
  }
  const nextCursor = optionalText(raw, 'nextCursor');
  if (!nextCursor.ok) return fail(`alertas de SOS: ${nextCursor.reason}`);
  return ok({ items: parsed, ...(nextCursor.value !== undefined ? { nextCursor: nextCursor.value } : {}) });
}
