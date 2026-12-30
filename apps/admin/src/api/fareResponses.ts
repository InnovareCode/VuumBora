import type { CategoryFareRates, FareSimulationResult, FareTableListResult, FareTableVersion } from './fareTypes';

/** Validação das respostas de tarifa — mesmo padrão autocontido e FALHA FECHADA de `paymentResponses.ts`. */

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

function bool(source: Obj, name: string): Parsed<boolean> {
  const value = source[name];
  return typeof value === 'boolean' ? ok(value) : fail(`campo "${name}": esperado booleano, veio ${typeOf(value)}`);
}

function nonNegativeInt(source: Obj, name: string): Parsed<number> {
  const value = source[name];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? ok(value) : fail(`campo "${name}": esperado inteiro não-negativo, veio ${typeOf(value)}`);
}

export function parseCategoryFareRates(raw: unknown): Parsed<CategoryFareRates> {
  const body = requireObject(raw, 'tarifa de categoria');
  if (!body.ok) return body;
  const categorySlug = text(body.value, 'categorySlug');
  if (!categorySlug.ok) return fail(`tarifa de categoria: ${categorySlug.reason}`);
  const baseCents = nonNegativeInt(body.value, 'baseCents');
  if (!baseCents.ok) return fail(`tarifa de categoria: ${baseCents.reason}`);
  const perKmCents = nonNegativeInt(body.value, 'perKmCents');
  if (!perKmCents.ok) return fail(`tarifa de categoria: ${perKmCents.reason}`);
  const perMinuteCents = nonNegativeInt(body.value, 'perMinuteCents');
  if (!perMinuteCents.ok) return fail(`tarifa de categoria: ${perMinuteCents.reason}`);
  const minimumFareCents = nonNegativeInt(body.value, 'minimumFareCents');
  if (!minimumFareCents.ok) return fail(`tarifa de categoria: ${minimumFareCents.reason}`);
  return ok({ categorySlug: categorySlug.value, baseCents: baseCents.value, perKmCents: perKmCents.value, perMinuteCents: perMinuteCents.value, minimumFareCents: minimumFareCents.value });
}

export function parseFareTableVersion(raw: unknown): Parsed<FareTableVersion> {
  const body = requireObject(raw, 'versão de tarifa');
  if (!body.ok) return body;
  const fareVersionId = text(body.value, 'fareVersionId');
  if (!fareVersionId.ok) return fail(`versão de tarifa: ${fareVersionId.reason}`);
  const isTest = bool(body.value, 'isTest');
  if (!isTest.ok) return fail(`versão de tarifa: ${isTest.reason}`);
  const validFrom = text(body.value, 'validFrom');
  if (!validFrom.ok) return fail(`versão de tarifa: ${validFrom.reason}`);
  const validTo = optionalText(body.value, 'validTo');
  if (!validTo.ok) return fail(`versão de tarifa: ${validTo.reason}`);
  const note = optionalText(body.value, 'note');
  if (!note.ok) return fail(`versão de tarifa: ${note.reason}`);

  const categoriesRaw = body.value['categories'];
  if (!Array.isArray(categoriesRaw)) return fail(`versão de tarifa: campo "categories": esperado lista, veio ${typeOf(categoriesRaw)}`);
  const categories: CategoryFareRates[] = [];
  for (const item of categoriesRaw) {
    const parsed = parseCategoryFareRates(item);
    if (!parsed.ok) return fail(`versão de tarifa: ${parsed.reason}`);
    categories.push(parsed.value);
  }

  return ok({
    fareVersionId: fareVersionId.value,
    isTest: isTest.value,
    validFrom: validFrom.value,
    ...(validTo.value !== undefined ? { validTo: validTo.value } : {}),
    ...(note.value !== undefined ? { note: note.value } : {}),
    categories,
  });
}

export function parseFareTableListResponse(raw: unknown): Parsed<FareTableListResult> {
  const body = requireObject(raw, 'histórico de tarifa');
  if (!body.ok) return body;
  const itemsRaw = body.value['items'];
  if (!Array.isArray(itemsRaw)) return fail(`histórico de tarifa: campo "items": esperado lista, veio ${typeOf(itemsRaw)}`);
  const items: FareTableVersion[] = [];
  for (const item of itemsRaw) {
    const parsed = parseFareTableVersion(item);
    if (!parsed.ok) return fail(`histórico de tarifa: ${parsed.reason}`);
    items.push(parsed.value);
  }
  const nextCursorRaw = body.value['nextCursor'];
  if (nextCursorRaw !== undefined && nextCursorRaw !== null && typeof nextCursorRaw !== 'string') return fail(`histórico de tarifa: campo "nextCursor": esperado texto ou null, veio ${typeOf(nextCursorRaw)}`);
  return ok({ items, nextCursor: nextCursorRaw ?? null });
}

export function parseFareSimulationResponse(raw: unknown): Parsed<FareSimulationResult> {
  const body = requireObject(raw, 'simulação de tarifa');
  if (!body.ok) return body;
  const rowsRaw = body.value['rows'];
  if (!Array.isArray(rowsRaw)) return fail(`simulação de tarifa: campo "rows": esperado lista, veio ${typeOf(rowsRaw)}`);
  const rows: FareSimulationResult['rows'][number][] = [];
  for (const raw2 of rowsRaw) {
    const row = requireObject(raw2, 'simulação de tarifa: linha');
    if (!row.ok) return row;
    const routeIndex = nonNegativeInt(row.value, 'routeIndex');
    if (!routeIndex.ok) return fail(`simulação de tarifa: ${routeIndex.reason}`);
    const categorySlug = text(row.value, 'categorySlug');
    if (!categorySlug.ok) return fail(`simulação de tarifa: ${categorySlug.reason}`);
    const passengerPriceCents = nonNegativeInt(row.value, 'passengerPriceCents');
    if (!passengerPriceCents.ok) return fail(`simulação de tarifa: ${passengerPriceCents.reason}`);
    const earningsObj = requireObject(row.value['driverEarningsCents'], 'simulação de tarifa: campo "driverEarningsCents"');
    if (!earningsObj.ok) return earningsObj;
    const fee20 = nonNegativeInt(earningsObj.value, 'fee20');
    if (!fee20.ok) return fail(`simulação de tarifa: driverEarningsCents.${fee20.reason}`);
    const fee25 = nonNegativeInt(earningsObj.value, 'fee25');
    if (!fee25.ok) return fail(`simulação de tarifa: driverEarningsCents.${fee25.reason}`);
    rows.push({ routeIndex: routeIndex.value, categorySlug: categorySlug.value, passengerPriceCents: passengerPriceCents.value, driverEarningsCents: { fee20: fee20.value, fee25: fee25.value } });
  }
  return ok({ rows });
}
