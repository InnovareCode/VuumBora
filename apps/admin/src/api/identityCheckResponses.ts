import {
  IDENTITY_CHECK_REASONS,
  IDENTITY_DECISIONS,
  type AdminIdentityCheckSummary,
  type IdentityCheckDecisionResult,
  type IdentityCheckListPage,
  type IdentityCheckReason,
  type IdentityCheckViewResult,
  type IdentityDecision,
} from './identityCheckTypes';

/**
 * Validação da resposta da conferência de selfie — mesmo padrão autocontido e FALHA FECHADA de
 * `documentReviewResponses.ts`/`safetyAlertResponses.ts`: formato fora do contrato nunca vira dado na
 * tela, vira `contract_mismatch`.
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

function nullableText(source: Obj, name: string): Parsed<string | null> {
  const value = source[name];
  if (value === null) return ok(null);
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto ou null, veio ${typeOf(value)}`);
}

function reason(source: Obj, name: string): Parsed<IdentityCheckReason> {
  const value = source[name];
  return oneOf(IDENTITY_CHECK_REASONS, value) ? ok(value) : fail(`campo "${name}": motivo desconhecido (${typeOf(value)})`);
}

function decision(source: Obj, name: string): Parsed<IdentityDecision> {
  const value = source[name];
  return oneOf(IDENTITY_DECISIONS, value) ? ok(value) : fail(`campo "${name}": decisão desconhecida (${typeOf(value)})`);
}

function parseCheck(raw: unknown, what: string): Parsed<AdminIdentityCheckSummary> {
  if (!isRecord(raw)) return fail(`${what}: esperado objeto, veio ${typeOf(raw)}`);
  const checkId = text(raw, 'checkId');
  if (!checkId.ok) return fail(`${what}: ${checkId.reason}`);
  const driverId = text(raw, 'driverId');
  if (!driverId.ok) return fail(`${what}: ${driverId.reason}`);
  const driverName = text(raw, 'driverName');
  if (!driverName.ok) return fail(`${what}: ${driverName.reason}`);
  const reasonParsed = reason(raw, 'reason');
  if (!reasonParsed.ok) return fail(`${what}: ${reasonParsed.reason}`);
  const submittedAt = text(raw, 'submittedAt');
  if (!submittedAt.ok) return fail(`${what}: ${submittedAt.reason}`);
  return ok({
    checkId: checkId.value,
    driverId: driverId.value,
    driverName: driverName.value,
    reason: reasonParsed.value,
    submittedAt: submittedAt.value,
  });
}

/** `GET /identity-checks`: `{ items }` — sem paginação (contrato). */
export function parseIdentityCheckListResponse(raw: unknown): Parsed<IdentityCheckListPage> {
  if (!isRecord(raw)) return fail(`conferência de selfies: esperado objeto, veio ${typeOf(raw)}`);
  const items = raw['items'];
  if (!Array.isArray(items)) return fail(`conferência de selfies: campo "items": esperado lista, veio ${typeOf(items)}`);
  const parsed: AdminIdentityCheckSummary[] = [];
  for (const [index, item] of items.entries()) {
    const one = parseCheck(item, `conferência de selfies, item ${index}`);
    if (!one.ok) return one;
    parsed.push(one.value);
  }
  return ok({ items: parsed });
}

/** `POST .../:id/view`: `{ selfieUrl, photoUrl, expiresAt }` — `photoUrl` pode ser `null`. */
export function parseIdentityCheckViewResponse(raw: unknown): Parsed<IdentityCheckViewResult> {
  if (!isRecord(raw)) return fail(`conferência de selfies: esperado objeto, veio ${typeOf(raw)}`);
  const selfieUrl = text(raw, 'selfieUrl');
  if (!selfieUrl.ok) return fail(`conferência de selfies: ${selfieUrl.reason}`);
  const photoUrl = nullableText(raw, 'photoUrl');
  if (!photoUrl.ok) return fail(`conferência de selfies: ${photoUrl.reason}`);
  const expiresAt = text(raw, 'expiresAt');
  if (!expiresAt.ok) return fail(`conferência de selfies: ${expiresAt.reason}`);
  return ok({ selfieUrl: selfieUrl.value, photoUrl: photoUrl.value, expiresAt: expiresAt.value });
}

/** `POST .../:id/decide`: `{ checkId, decision }`. */
export function parseIdentityCheckDecisionResponse(raw: unknown): Parsed<IdentityCheckDecisionResult> {
  if (!isRecord(raw)) return fail(`conferência de selfies: esperado objeto, veio ${typeOf(raw)}`);
  const checkId = text(raw, 'checkId');
  if (!checkId.ok) return fail(`conferência de selfies: ${checkId.reason}`);
  const decisionParsed = decision(raw, 'decision');
  if (!decisionParsed.ok) return fail(`conferência de selfies: ${decisionParsed.reason}`);
  return ok({ checkId: checkId.value, decision: decisionParsed.value });
}
