import type { PlatformFeeListResult, PlatformFeeRates, PlatformFeeVersion } from './platformFeeTypes';

/** Validação das respostas de comissão/cancelamento — mesmo padrão autocontido e FALHA FECHADA de `fareResponses.ts`. */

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

function optionalText(source: Obj, name: string): Parsed<string | undefined> {
  const value = source[name];
  if (value === undefined) return ok(undefined);
  return typeof value === 'string' ? ok(value) : fail(`campo "${name}": esperado texto ou ausente, veio ${typeOf(value)}`);
}

function nonNegativeInt(source: Obj, name: string): Parsed<number> {
  const value = source[name];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? ok(value) : fail(`campo "${name}": esperado inteiro não-negativo, veio ${typeOf(value)}`);
}

export function parsePlatformFeeRates(raw: unknown): Parsed<PlatformFeeRates> {
  const body = requireObject(raw, 'comissão de categoria');
  if (!body.ok) return body;
  const categorySlug = text(body.value, 'categorySlug');
  if (!categorySlug.ok) return fail(`comissão de categoria: ${categorySlug.reason}`);
  const commissionBp = nonNegativeInt(body.value, 'commissionBp');
  if (!commissionBp.ok) return fail(`comissão de categoria: ${commissionBp.reason}`);
  const cancellationFeeCents = nonNegativeInt(body.value, 'cancellationFeeCents');
  if (!cancellationFeeCents.ok) return fail(`comissão de categoria: ${cancellationFeeCents.reason}`);
  return ok({ categorySlug: categorySlug.value, commissionBp: commissionBp.value, cancellationFeeCents: cancellationFeeCents.value });
}

export function parsePlatformFeeVersion(raw: unknown): Parsed<PlatformFeeVersion> {
  const body = requireObject(raw, 'versão de comissão');
  if (!body.ok) return body;
  const feeVersionId = text(body.value, 'feeVersionId');
  if (!feeVersionId.ok) return fail(`versão de comissão: ${feeVersionId.reason}`);
  const validFrom = text(body.value, 'validFrom');
  if (!validFrom.ok) return fail(`versão de comissão: ${validFrom.reason}`);
  const validTo = optionalText(body.value, 'validTo');
  if (!validTo.ok) return fail(`versão de comissão: ${validTo.reason}`);
  const note = optionalText(body.value, 'note');
  if (!note.ok) return fail(`versão de comissão: ${note.reason}`);

  const ratesRaw = body.value['rates'];
  if (!Array.isArray(ratesRaw)) return fail(`versão de comissão: campo "rates": esperado lista, veio ${typeOf(ratesRaw)}`);
  const rates: PlatformFeeRates[] = [];
  for (const item of ratesRaw) {
    const parsed = parsePlatformFeeRates(item);
    if (!parsed.ok) return fail(`versão de comissão: ${parsed.reason}`);
    rates.push(parsed.value);
  }

  return ok({
    feeVersionId: feeVersionId.value,
    validFrom: validFrom.value,
    ...(validTo.value !== undefined ? { validTo: validTo.value } : {}),
    ...(note.value !== undefined ? { note: note.value } : {}),
    rates,
  });
}

export function parsePlatformFeeListResponse(raw: unknown): Parsed<PlatformFeeListResult> {
  const body = requireObject(raw, 'histórico de comissão');
  if (!body.ok) return body;
  const itemsRaw = body.value['items'];
  if (!Array.isArray(itemsRaw)) return fail(`histórico de comissão: campo "items": esperado lista, veio ${typeOf(itemsRaw)}`);
  const items: PlatformFeeVersion[] = [];
  for (const item of itemsRaw) {
    const parsed = parsePlatformFeeVersion(item);
    if (!parsed.ok) return fail(`histórico de comissão: ${parsed.reason}`);
    items.push(parsed.value);
  }
  const nextCursorRaw = body.value['nextCursor'];
  if (nextCursorRaw !== undefined && nextCursorRaw !== null && typeof nextCursorRaw !== 'string') return fail(`histórico de comissão: campo "nextCursor": esperado texto ou null, veio ${typeOf(nextCursorRaw)}`);
  return ok({ items, nextCursor: nextCursorRaw ?? null });
}
