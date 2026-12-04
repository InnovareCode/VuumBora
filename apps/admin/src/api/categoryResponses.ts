import type { AdminRideCategory, CategoryKind } from './categoryTypes';

/** Validação das respostas de categorias — mesmo padrão autocontido e FALHA FECHADA de `dispatchSettingsResponses.ts`. */

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

type Obj = Readonly<Record<string, unknown>>;

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });

const CATEGORY_KINDS: readonly CategoryKind[] = ['base_tier', 'modifier'];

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

function text(source: Obj, name: string): Parsed<string> {
  const value = source[name];
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto, veio ${typeOf(value)}`);
}

function nullableText(source: Obj, name: string): Parsed<string | null> {
  const value = source[name];
  if (value === null || value === undefined) return ok(null);
  return typeof value === 'string' ? ok(value) : fail(`campo "${name}": esperado texto ou null, veio ${typeOf(value)}`);
}

function finiteNumber(source: Obj, name: string): Parsed<number> {
  const value = source[name];
  return typeof value === 'number' && Number.isFinite(value) ? ok(value) : fail(`campo "${name}": esperado número, veio ${typeOf(value)}`);
}

function bool(source: Obj, name: string): Parsed<boolean> {
  const value = source[name];
  return typeof value === 'boolean' ? ok(value) : fail(`campo "${name}": esperado booleano, veio ${typeOf(value)}`);
}

function kind(source: Obj, name: string): Parsed<CategoryKind> {
  const value = source[name];
  return typeof value === 'string' && (CATEGORY_KINDS as readonly string[]).includes(value) ? ok(value as CategoryKind) : fail(`campo "${name}": valor desconhecido (${typeOf(value)})`);
}

function parseCategory(raw: unknown, what: string): Parsed<AdminRideCategory> {
  if (!isRecord(raw)) return fail(`${what}: esperado objeto, veio ${typeOf(raw)}`);
  const slug = text(raw, 'slug');
  if (!slug.ok) return fail(`${what}: ${slug.reason}`);
  const name = text(raw, 'name');
  if (!name.ok) return fail(`${what}: ${name.reason}`);
  const description = text(raw, 'description');
  if (!description.ok) return fail(`${what}: ${description.reason}`);
  const seats = finiteNumber(raw, 'seats');
  if (!seats.ok) return fail(`${what}: ${seats.reason}`);
  const categoryKind = kind(raw, 'kind');
  if (!categoryKind.ok) return fail(`${what}: ${categoryKind.reason}`);
  const carriesPassenger = bool(raw, 'carriesPassenger');
  if (!carriesPassenger.ok) return fail(`${what}: ${carriesPassenger.reason}`);
  const isEnabled = bool(raw, 'isEnabled');
  if (!isEnabled.ok) return fail(`${what}: ${isEnabled.reason}`);
  const sortOrder = finiteNumber(raw, 'sortOrder');
  if (!sortOrder.ok) return fail(`${what}: ${sortOrder.reason}`);
  const legalClearanceRequired = bool(raw, 'legalClearanceRequired');
  if (!legalClearanceRequired.ok) return fail(`${what}: ${legalClearanceRequired.reason}`);
  const legalClearedAt = nullableText(raw, 'legalClearedAt');
  if (!legalClearedAt.ok) return fail(`${what}: ${legalClearedAt.reason}`);
  const legalClearedBy = nullableText(raw, 'legalClearedBy');
  if (!legalClearedBy.ok) return fail(`${what}: ${legalClearedBy.reason}`);
  const updatedAt = text(raw, 'updatedAt');
  if (!updatedAt.ok) return fail(`${what}: ${updatedAt.reason}`);
  const configVersion = text(raw, 'configVersion');
  if (!configVersion.ok) return fail(`${what}: ${configVersion.reason}`);

  return ok({
    slug: slug.value, name: name.value, description: description.value, seats: seats.value, kind: categoryKind.value,
    carriesPassenger: carriesPassenger.value, isEnabled: isEnabled.value, sortOrder: sortOrder.value,
    legalClearanceRequired: legalClearanceRequired.value, legalClearedAt: legalClearedAt.value, legalClearedBy: legalClearedBy.value,
    updatedAt: updatedAt.value, configVersion: configVersion.value,
  });
}

export function parseCategoryResponse(raw: unknown): Parsed<AdminRideCategory> {
  return parseCategory(raw, 'categoria');
}

export function parseCategoryListResponse(raw: unknown): Parsed<readonly AdminRideCategory[]> {
  if (!Array.isArray(raw)) return fail(`categorias: esperado lista, veio ${typeOf(raw)}`);
  const items: AdminRideCategory[] = [];
  for (const [index, item] of raw.entries()) {
    const one = parseCategory(item, `categorias, item ${index}`);
    if (!one.ok) return one;
    items.push(one.value);
  }
  return ok(items);
}
