import type { AggregatedIntegrationsSettings, ConnectionTestResult, DocumentStorageSettings, GeoSettings, SecretState } from './integrationsTypes';

/** Validação das respostas de Mapa/Armazenamento — mesmo padrão autocontido e FALHA FECHADA de `emailSettingsResponses.ts`. */

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

type Obj = Readonly<Record<string, unknown>>;

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });

const SECRET_STATES: readonly SecretState[] = ['set', 'missing', 'unreadable'];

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

function secretState(source: Obj, name: string): Parsed<SecretState> {
  const value = source[name];
  return typeof value === 'string' && (SECRET_STATES as readonly string[]).includes(value)
    ? ok(value as SecretState)
    : fail(`campo "${name}": estado de segredo desconhecido (${typeOf(value)})`);
}

export function parseGeoSettingsResponse(raw: unknown): Parsed<GeoSettings> {
  const body = requireObject(raw, 'configuração de mapa');
  if (!body.ok) return body;

  const serverToken = secretState(body.value, 'serverToken');
  if (!serverToken.ok) return fail(`configuração de mapa: ${serverToken.reason}`);
  const timeoutMs = finiteNumber(body.value, 'timeoutMs');
  if (!timeoutMs.ok) return fail(`configuração de mapa: ${timeoutMs.reason}`);
  const directionsProfile = text(body.value, 'directionsProfile');
  if (!directionsProfile.ok) return fail(`configuração de mapa: ${directionsProfile.reason}`);
  const cacheTtlSeconds = finiteNumber(body.value, 'cacheTtlSeconds');
  if (!cacheTtlSeconds.ok) return fail(`configuração de mapa: ${cacheTtlSeconds.reason}`);

  const budgetObj = requireObject(body.value['dailyBudget'], 'configuração de mapa: campo "dailyBudget"');
  if (!budgetObj.ok) return budgetObj;
  const geocoding = finiteNumber(budgetObj.value, 'geocoding');
  if (!geocoding.ok) return fail(`configuração de mapa: dailyBudget.${geocoding.reason}`);
  const searchbox = finiteNumber(budgetObj.value, 'searchbox');
  if (!searchbox.ok) return fail(`configuração de mapa: dailyBudget.${searchbox.reason}`);
  const reverse = finiteNumber(budgetObj.value, 'reverse');
  if (!reverse.ok) return fail(`configuração de mapa: dailyBudget.${reverse.reason}`);
  const directions = finiteNumber(budgetObj.value, 'directions');
  if (!directions.ok) return fail(`configuração de mapa: dailyBudget.${directions.reason}`);

  const numbers: Record<string, number> = {};
  for (const name of ['searchPerMinute', 'searchPerDay', 'reversePerMinute', 'reversePerDay', 'quotesPerMinute', 'quotesPerDay', 'quoteSupplyProbePerMinute', 'matrixTimeoutMs', 'matrixPerMinute']) {
    const parsed = finiteNumber(body.value, name);
    if (!parsed.ok) return fail(`configuração de mapa: ${parsed.reason}`);
    numbers[name] = parsed.value;
  }

  const seededFromEnvAt = nullableText(body.value, 'seededFromEnvAt');
  if (!seededFromEnvAt.ok) return fail(`configuração de mapa: ${seededFromEnvAt.reason}`);
  const updatedAt = text(body.value, 'updatedAt');
  if (!updatedAt.ok) return fail(`configuração de mapa: ${updatedAt.reason}`);
  const updatedBy = nullableText(body.value, 'updatedBy');
  if (!updatedBy.ok) return fail(`configuração de mapa: ${updatedBy.reason}`);
  const configVersion = text(body.value, 'configVersion');
  if (!configVersion.ok) return fail(`configuração de mapa: ${configVersion.reason}`);

  return ok({
    serverToken: serverToken.value,
    timeoutMs: timeoutMs.value,
    directionsProfile: directionsProfile.value === 'driving' ? 'driving' : 'driving-traffic',
    cacheTtlSeconds: cacheTtlSeconds.value,
    dailyBudget: { geocoding: geocoding.value, searchbox: searchbox.value, reverse: reverse.value, directions: directions.value },
    searchPerMinute: numbers['searchPerMinute']!,
    searchPerDay: numbers['searchPerDay']!,
    reversePerMinute: numbers['reversePerMinute']!,
    reversePerDay: numbers['reversePerDay']!,
    quotesPerMinute: numbers['quotesPerMinute']!,
    quotesPerDay: numbers['quotesPerDay']!,
    quoteSupplyProbePerMinute: numbers['quoteSupplyProbePerMinute']!,
    matrixTimeoutMs: numbers['matrixTimeoutMs']!,
    matrixPerMinute: numbers['matrixPerMinute']!,
    seededFromEnvAt: seededFromEnvAt.value,
    updatedAt: updatedAt.value,
    updatedBy: updatedBy.value,
    configVersion: configVersion.value,
  });
}

export function parseDocumentStorageSettingsResponse(raw: unknown): Parsed<DocumentStorageSettings> {
  const body = requireObject(raw, 'configuração de armazenamento');
  if (!body.ok) return body;

  const endpoint = nullableText(body.value, 'endpoint');
  if (!endpoint.ok) return fail(`configuração de armazenamento: ${endpoint.reason}`);
  const region = nullableText(body.value, 'region');
  if (!region.ok) return fail(`configuração de armazenamento: ${region.reason}`);
  const bucket = nullableText(body.value, 'bucket');
  if (!bucket.ok) return fail(`configuração de armazenamento: ${bucket.reason}`);
  const accessKeyId = nullableText(body.value, 'accessKeyId');
  if (!accessKeyId.ok) return fail(`configuração de armazenamento: ${accessKeyId.reason}`);
  const secretAccessKey = secretState(body.value, 'secretAccessKey');
  if (!secretAccessKey.ok) return fail(`configuração de armazenamento: ${secretAccessKey.reason}`);
  const forcePathStyle = bool(body.value, 'forcePathStyle');
  if (!forcePathStyle.ok) return fail(`configuração de armazenamento: ${forcePathStyle.reason}`);
  const seededFromEnvAt = nullableText(body.value, 'seededFromEnvAt');
  if (!seededFromEnvAt.ok) return fail(`configuração de armazenamento: ${seededFromEnvAt.reason}`);
  const updatedAt = text(body.value, 'updatedAt');
  if (!updatedAt.ok) return fail(`configuração de armazenamento: ${updatedAt.reason}`);
  const updatedBy = nullableText(body.value, 'updatedBy');
  if (!updatedBy.ok) return fail(`configuração de armazenamento: ${updatedBy.reason}`);
  const configVersion = text(body.value, 'configVersion');
  if (!configVersion.ok) return fail(`configuração de armazenamento: ${configVersion.reason}`);

  return ok({
    endpoint: endpoint.value,
    region: region.value,
    bucket: bucket.value,
    accessKeyId: accessKeyId.value,
    secretAccessKey: secretAccessKey.value,
    forcePathStyle: forcePathStyle.value,
    seededFromEnvAt: seededFromEnvAt.value,
    updatedAt: updatedAt.value,
    updatedBy: updatedBy.value,
    configVersion: configVersion.value,
  });
}

/**
 * `GET /v1/admin/settings`: cada seção aparece ou não segundo o papel (AUSENTE, nunca `null`) — uma
 * chave ausente vira `undefined` aqui (sem permissão), nunca um erro de contrato. Só vira `contract_mismatch`
 * se a chave VIER e for malformada (aí sim é a API e o painel em versões diferentes).
 */
export function parseAggregatedIntegrationsResponse(raw: unknown): Parsed<AggregatedIntegrationsSettings> {
  const body = requireObject(raw, 'configuração agregada');
  if (!body.ok) return body;

  let geo: GeoSettings | undefined;
  if (body.value['geo'] !== undefined) {
    const parsed = parseGeoSettingsResponse(body.value['geo']);
    if (!parsed.ok) return fail(`configuração agregada: ${parsed.reason}`);
    geo = parsed.value;
  }

  let documentStorage: DocumentStorageSettings | undefined;
  if (body.value['documentStorage'] !== undefined) {
    const parsed = parseDocumentStorageSettingsResponse(body.value['documentStorage']);
    if (!parsed.ok) return fail(`configuração agregada: ${parsed.reason}`);
    documentStorage = parsed.value;
  }

  return ok({ ...(geo !== undefined ? { geo } : {}), ...(documentStorage !== undefined ? { documentStorage } : {}) });
}

export function parseConnectionTestResponse(raw: unknown): Parsed<ConnectionTestResult> {
  const body = requireObject(raw, 'resultado do teste de conexão');
  if (!body.ok) return body;
  if (body.value['reachable'] !== true) {
    return fail(`resultado do teste de conexão: campo "reachable": esperado true, veio ${typeOf(body.value['reachable'])}`);
  }
  return ok({ reachable: true });
}
