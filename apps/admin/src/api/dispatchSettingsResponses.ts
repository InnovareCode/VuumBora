import { DISPATCH_SETTINGS_FIELDS, type AdminDispatchSettings } from './dispatchSettingsTypes';

/**
 * Validação da resposta de despacho — mesmo padrão autocontido e FALHA FECHADA de
 * `safetyAlertResponses.ts`/`adminTripResponses.ts`.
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

export function parseDispatchSettingsResponse(raw: unknown): Parsed<AdminDispatchSettings> {
  const body = isRecord(raw) ? ok(raw) : fail(`configuração de despacho: esperado objeto, veio ${typeOf(raw)}`);
  if (!body.ok) return body;

  const cityCode = text(body.value, 'cityCode');
  if (!cityCode.ok) return fail(`configuração de despacho: ${cityCode.reason}`);

  const fields: Record<string, number> = {};
  for (const name of DISPATCH_SETTINGS_FIELDS) {
    const parsed = finiteNumber(body.value, name);
    if (!parsed.ok) return fail(`configuração de despacho: ${parsed.reason}`);
    fields[name] = parsed.value;
  }

  const updatedAt = text(body.value, 'updatedAt');
  if (!updatedAt.ok) return fail(`configuração de despacho: ${updatedAt.reason}`);
  const updatedBy = nullableText(body.value, 'updatedBy');
  if (!updatedBy.ok) return fail(`configuração de despacho: ${updatedBy.reason}`);
  const configVersion = text(body.value, 'configVersion');
  if (!configVersion.ok) return fail(`configuração de despacho: ${configVersion.reason}`);

  return ok({
    cityCode: cityCode.value,
    ...(fields as unknown as Omit<AdminDispatchSettings, 'cityCode' | 'updatedAt' | 'updatedBy' | 'configVersion'>),
    updatedAt: updatedAt.value,
    updatedBy: updatedBy.value,
    configVersion: configVersion.value,
  });
}
