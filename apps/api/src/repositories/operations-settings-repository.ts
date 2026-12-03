/**
 * Acesso a dados das configurações singleton editáveis pelo painel — Mapbox (`geo_provider_settings`,
 * migração 0042) e armazenamento de documentos (`document_storage_settings`, migração 0043). F2 de
 * `docs/arquitetura-configuracao-painel.md`. As duas são UMA linha (`id = 1`), sem INSERT para a API
 * (a linha nasce da migração; o boot só SEMEIA por UPDATE — `lib/operations-settings-seed.ts`).
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export interface GeoProviderSettingsRow {
  readonly serverTokenEnc: string | null;
  readonly timeoutMs: number;
  readonly directionsProfile: string;
  readonly cacheTtlSeconds: number;
  readonly dailyBudgetGeocoding: number;
  readonly dailyBudgetSearchbox: number;
  readonly dailyBudgetReverse: number;
  readonly dailyBudgetDirections: number;
  readonly searchPerMinute: number;
  readonly searchPerDay: number;
  readonly reversePerMinute: number;
  readonly reversePerDay: number;
  readonly quotesPerMinute: number;
  readonly quotesPerDay: number;
  readonly quoteSupplyProbePerMinute: number;
  readonly matrixTimeoutMs: number;
  readonly matrixPerMinute: number;
  readonly seededFromEnvAt: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  readonly configVersion: string;
}

const GEO_COLUMNS = `server_token_enc, timeout_ms, directions_profile, cache_ttl_seconds,
  daily_budget_geocoding, daily_budget_searchbox, daily_budget_reverse, daily_budget_directions,
  search_per_minute, search_per_day, reverse_per_minute, reverse_per_day,
  quotes_per_minute, quotes_per_day, quote_supply_probe_per_minute,
  matrix_timeout_ms, matrix_per_minute, seeded_from_env_at, updated_at, updated_by, config_version`;

interface GeoSqlRow {
  server_token_enc: string | null; timeout_ms: number; directions_profile: string; cache_ttl_seconds: number;
  daily_budget_geocoding: number; daily_budget_searchbox: number; daily_budget_reverse: number; daily_budget_directions: number;
  search_per_minute: number; search_per_day: number; reverse_per_minute: number; reverse_per_day: number;
  quotes_per_minute: number; quotes_per_day: number; quote_supply_probe_per_minute: number;
  matrix_timeout_ms: number; matrix_per_minute: number; seeded_from_env_at: string | null;
  updated_at: string; updated_by: string | null; config_version: string;
}

function mapGeoRow(row: GeoSqlRow): GeoProviderSettingsRow {
  return {
    serverTokenEnc: row.server_token_enc, timeoutMs: row.timeout_ms, directionsProfile: row.directions_profile,
    cacheTtlSeconds: row.cache_ttl_seconds, dailyBudgetGeocoding: row.daily_budget_geocoding,
    dailyBudgetSearchbox: row.daily_budget_searchbox, dailyBudgetReverse: row.daily_budget_reverse,
    dailyBudgetDirections: row.daily_budget_directions, searchPerMinute: row.search_per_minute, searchPerDay: row.search_per_day,
    reversePerMinute: row.reverse_per_minute, reversePerDay: row.reverse_per_day, quotesPerMinute: row.quotes_per_minute,
    quotesPerDay: row.quotes_per_day, quoteSupplyProbePerMinute: row.quote_supply_probe_per_minute,
    matrixTimeoutMs: row.matrix_timeout_ms, matrixPerMinute: row.matrix_per_minute, seededFromEnvAt: row.seeded_from_env_at,
    updatedAt: row.updated_at, updatedBy: row.updated_by, configVersion: row.config_version,
  };
}

export async function findGeoProviderSettings(db: Queryable): Promise<GeoProviderSettingsRow> {
  const result = await db.query<GeoSqlRow>(`SELECT ${GEO_COLUMNS} FROM geo_provider_settings WHERE id = 1`);
  // Singleton semeado pela migração (0042): a linha SEMPRE existe.
  return mapGeoRow(result.rows[0]!);
}

export interface GeoProviderSettingsPatch {
  readonly serverTokenEnc?: string;
  readonly timeoutMs?: number;
  readonly directionsProfile?: string;
  readonly cacheTtlSeconds?: number;
  readonly dailyBudgetGeocoding?: number;
  readonly dailyBudgetSearchbox?: number;
  readonly dailyBudgetReverse?: number;
  readonly dailyBudgetDirections?: number;
  readonly searchPerMinute?: number;
  readonly searchPerDay?: number;
  readonly reversePerMinute?: number;
  readonly reversePerDay?: number;
  readonly quotesPerMinute?: number;
  readonly quotesPerDay?: number;
  readonly quoteSupplyProbePerMinute?: number;
  readonly matrixTimeoutMs?: number;
  readonly matrixPerMinute?: number;
}

const GEO_PATCH_COLUMNS: Readonly<Record<keyof GeoProviderSettingsPatch, string>> = {
  serverTokenEnc: 'server_token_enc', timeoutMs: 'timeout_ms', directionsProfile: 'directions_profile',
  cacheTtlSeconds: 'cache_ttl_seconds', dailyBudgetGeocoding: 'daily_budget_geocoding', dailyBudgetSearchbox: 'daily_budget_searchbox',
  dailyBudgetReverse: 'daily_budget_reverse', dailyBudgetDirections: 'daily_budget_directions', searchPerMinute: 'search_per_minute',
  searchPerDay: 'search_per_day', reversePerMinute: 'reverse_per_minute', reversePerDay: 'reverse_per_day',
  quotesPerMinute: 'quotes_per_minute', quotesPerDay: 'quotes_per_day', quoteSupplyProbePerMinute: 'quote_supply_probe_per_minute',
  matrixTimeoutMs: 'matrix_timeout_ms', matrixPerMinute: 'matrix_per_minute',
};

export type UpdateSingletonOutcome<Row> =
  | { readonly kind: 'ok'; readonly row: Row }
  | { readonly kind: 'empty_patch' }
  | { readonly kind: 'conflict' };

export async function updateGeoProviderSettings(
  db: Queryable,
  patch: GeoProviderSettingsPatch,
  adminId: string,
  expectedConfigVersion?: bigint,
): Promise<UpdateSingletonOutcome<GeoProviderSettingsRow>> {
  const entries = Object.entries(patch) as [keyof GeoProviderSettingsPatch, unknown][];
  if (entries.length === 0) return { kind: 'empty_patch' };
  const setSql = entries.map(([field], i) => `${GEO_PATCH_COLUMNS[field]} = $${i + 2}`).join(', ');
  const values: unknown[] = [adminId, ...entries.map(([, v]) => v)];
  let sql = `UPDATE geo_provider_settings SET ${setSql}, updated_by = $1 WHERE id = 1`;
  if (expectedConfigVersion !== undefined) {
    sql += ` AND config_version = $${values.length + 1}`;
    values.push(expectedConfigVersion);
  }
  const result = await db.query(sql, values);
  if (result.rowCount === 0) return { kind: 'conflict' };
  return { kind: 'ok', row: await findGeoProviderSettings(db) };
}

export interface DocumentStorageSettingsRow {
  readonly endpoint: string | null;
  readonly region: string | null;
  readonly bucket: string | null;
  readonly accessKeyId: string | null;
  readonly secretAccessKeyEnc: string | null;
  readonly forcePathStyle: boolean;
  readonly seededFromEnvAt: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  readonly configVersion: string;
}

const STORAGE_COLUMNS = `endpoint, region, bucket, access_key_id, secret_access_key_enc, force_path_style,
  seeded_from_env_at, updated_at, updated_by, config_version`;

interface StorageSqlRow {
  endpoint: string | null; region: string | null; bucket: string | null; access_key_id: string | null;
  secret_access_key_enc: string | null; force_path_style: boolean; seeded_from_env_at: string | null;
  updated_at: string; updated_by: string | null; config_version: string;
}

function mapStorageRow(row: StorageSqlRow): DocumentStorageSettingsRow {
  return {
    endpoint: row.endpoint, region: row.region, bucket: row.bucket, accessKeyId: row.access_key_id,
    secretAccessKeyEnc: row.secret_access_key_enc, forcePathStyle: row.force_path_style, seededFromEnvAt: row.seeded_from_env_at,
    updatedAt: row.updated_at, updatedBy: row.updated_by, configVersion: row.config_version,
  };
}

export async function findDocumentStorageSettings(db: Queryable): Promise<DocumentStorageSettingsRow> {
  const result = await db.query<StorageSqlRow>(`SELECT ${STORAGE_COLUMNS} FROM document_storage_settings WHERE id = 1`);
  return mapStorageRow(result.rows[0]!);
}

export interface DocumentStorageSettingsPatch {
  readonly endpoint?: string;
  readonly region?: string;
  readonly bucket?: string;
  readonly accessKeyId?: string;
  readonly secretAccessKeyEnc?: string;
  readonly forcePathStyle?: boolean;
}

const STORAGE_PATCH_COLUMNS: Readonly<Record<keyof DocumentStorageSettingsPatch, string>> = {
  endpoint: 'endpoint', region: 'region', bucket: 'bucket', accessKeyId: 'access_key_id',
  secretAccessKeyEnc: 'secret_access_key_enc', forcePathStyle: 'force_path_style',
};

export async function updateDocumentStorageSettings(
  db: Queryable,
  patch: DocumentStorageSettingsPatch,
  adminId: string,
  expectedConfigVersion?: bigint,
): Promise<UpdateSingletonOutcome<DocumentStorageSettingsRow>> {
  const entries = Object.entries(patch) as [keyof DocumentStorageSettingsPatch, unknown][];
  if (entries.length === 0) return { kind: 'empty_patch' };
  const setSql = entries.map(([field], i) => `${STORAGE_PATCH_COLUMNS[field]} = $${i + 2}`).join(', ');
  const values: unknown[] = [adminId, ...entries.map(([, v]) => v)];
  let sql = `UPDATE document_storage_settings SET ${setSql}, updated_by = $1 WHERE id = 1`;
  if (expectedConfigVersion !== undefined) {
    sql += ` AND config_version = $${values.length + 1}`;
    values.push(expectedConfigVersion);
  }
  const result = await db.query(sql, values);
  if (result.rowCount === 0) return { kind: 'conflict' };
  return { kind: 'ok', row: await findDocumentStorageSettings(db) };
}
