/**
 * Camada de dados da tarifa versionada do painel (F4). Fala só com `fare_rule_versions`/`fare_rule_rates`/
 * `fare_rule_version_periods`/`ride_categories` (migração 0026) — a regra de negócio (step-up, idempotência,
 * pré-checagem das regras de publicação) mora em `services/admin-fare-service.ts`.
 *
 * Não importa `@vuumbora/api-client`: este pacote é consumido pelos APPS (frontend/painel), não pela API —
 * mesmo padrão de `trips/types.ts`/`routes/geo-route.ts`. O CONTRATO (campo a campo) é o de
 * `packages/api-client/src/admin/types.ts` (`CategoryFareRates`/`FareTableVersion`); aqui só a forma de banco.
 */
import type { Pool, PoolClient } from 'pg';
import { decodeCursor, encodeCursor, type DecodedCursor } from '../domain/pagination.js';

type Queryable = Pick<Pool | PoolClient, 'query'>;

/** Espelha `CategoryFareRates` de `packages/api-client/src/admin/types.ts`. */
export interface CategoryFareRates {
  readonly categorySlug: string;
  readonly baseCents: number;
  readonly perKmCents: number;
  readonly perMinuteCents: number;
  readonly minimumFareCents: number;
}

/** Espelha `FareTableVersion` de `packages/api-client/src/admin/types.ts`. */
export interface FareTableVersion {
  readonly fareVersionId: string;
  readonly isTest: boolean;
  readonly validFrom: string;
  readonly validTo?: string;
  readonly note?: string;
  readonly categories: readonly CategoryFareRates[];
}

interface VersionRow {
  id: string;
  is_test: boolean;
  note: string | null;
  valid_from: string;
  valid_to: string | null;
  cursor_value: string;
}

interface RateRow {
  version_id: string;
  category_slug: string;
  base_cents: number;
  per_km_cents: number;
  per_minute_cents: number;
  minimum_fare_cents: number;
}

function toCategoryFareRates(row: RateRow): CategoryFareRates {
  return {
    categorySlug: row.category_slug,
    baseCents: row.base_cents,
    perKmCents: row.per_km_cents,
    perMinuteCents: row.per_minute_cents,
    minimumFareCents: row.minimum_fare_cents,
  };
}

function toVersion(row: VersionRow, rates: readonly CategoryFareRates[]): FareTableVersion {
  return {
    fareVersionId: row.id,
    isTest: row.is_test,
    validFrom: new Date(row.valid_from).toISOString(),
    ...(row.valid_to !== null ? { validTo: new Date(row.valid_to).toISOString() } : {}),
    ...(row.note !== null ? { note: row.note } : {}),
    categories: rates,
  };
}

export { decodeCursor };
export type { DecodedCursor };

export interface ListPublishedVersionsResult {
  readonly items: readonly FareTableVersion[];
  readonly nextCursor?: string;
}

/**
 * Mais recente primeiro. Pede `limit + 1` para saber se há próxima página sem outra consulta (mesma receita
 * de `admin-driver-application-repository.ts`): cursor tem precisão de MICROSSEGUNDO (`to_char`), nunca o
 * `Date` do JS, que truncaria e descartaria a última linha de um lote inserido no mesmo instante.
 */
export async function listPublishedVersions(pool: Queryable, cityCode: string, cursor: DecodedCursor | null, limit: number): Promise<ListPublishedVersionsResult> {
  const params: unknown[] = [cityCode];
  const conditions = ['v.city_code = $1'];
  if (cursor) {
    params.push(cursor.createdAt, cursor.id);
    conditions.push(`(v.valid_from, v.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  params.push(limit + 1);

  const result = await pool.query<VersionRow>(
    `SELECT v.id, v.is_test, v.note, v.valid_from, v.valid_to,
            to_char(v.valid_from AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_value
       FROM fare_rule_version_periods v
      WHERE ${conditions.join(' AND ')}
      ORDER BY v.valid_from DESC, v.id DESC
      LIMIT $${params.length}`,
    params,
  );

  const hasMore = result.rows.length > limit;
  const pageRows = result.rows.slice(0, limit);
  const ids = pageRows.map((row) => row.id);
  const ratesByVersion = await loadRates(pool, ids);
  const items = pageRows.map((row) => toVersion(row, ratesByVersion.get(row.id) ?? []));

  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? encodeCursor(last.cursor_value, last.id) : undefined;
  return { items, ...(nextCursor !== undefined ? { nextCursor } : {}) };
}

async function loadRates(pool: Queryable, versionIds: readonly string[]): Promise<Map<string, CategoryFareRates[]>> {
  const map = new Map<string, CategoryFareRates[]>();
  if (versionIds.length === 0) return map;
  const result = await pool.query<RateRow>(
    `SELECT version_id, category_slug, base_cents, per_km_cents, per_minute_cents, minimum_fare_cents
       FROM fare_rule_rates WHERE version_id = ANY($1::uuid[])`,
    [versionIds],
  );
  for (const row of result.rows) {
    const list = map.get(row.version_id) ?? [];
    list.push(toCategoryFareRates(row));
    map.set(row.version_id, list);
  }
  return map;
}

/** Categorias LIGADAS sem valor no rascunho submetido (23514 `fare_rule_versions_covers_enabled_categories` do gatilho, pré-checada aqui para dar o nome das categorias ao dono). */
export async function findEnabledCategoriesMissing(client: Queryable, submittedSlugs: readonly string[]): Promise<readonly string[]> {
  const result = await client.query<{ slug: string }>(`SELECT slug FROM ride_categories WHERE is_enabled AND NOT (slug = ANY($1::text[])) ORDER BY slug`, [submittedSlugs]);
  return result.rows.map((row) => row.slug);
}

/** A cidade já tem tarifa REAL publicada (23514 `fare_rule_versions_no_test_after_real` do gatilho). */
export async function cityHasRealVersion(client: Queryable, cityCode: string): Promise<boolean> {
  const result = await client.query(`SELECT 1 FROM fare_rule_versions WHERE city_code = $1 AND valid_from IS NOT NULL AND NOT is_test LIMIT 1`, [cityCode]);
  return result.rowCount !== null && result.rowCount > 0;
}

/**
 * Versão já criada com esta chave por este dono (replay do `Idempotency-Key`, índice único da 0026).
 * Lê da VIEW (`fare_rule_version_periods`), não da tabela: `valid_to` não é coluna, é derivado (`lead()`
 * sobre `valid_from`) — só a view sabe se esta versão já foi fechada por uma publicação mais recente.
 */
export async function findByIdempotencyKey(client: Queryable, createdBy: string, idempotencyKey: string): Promise<FareTableVersion | null> {
  const result = await client.query<VersionRow>(
    `SELECT p.id, p.is_test, p.note, p.valid_from, p.valid_to
       FROM fare_rule_version_periods p
       JOIN fare_rule_versions v ON v.id = p.id
      WHERE v.created_by = $1 AND v.idempotency_key = $2`,
    [createdBy, idempotencyKey],
  );
  const row = result.rows[0];
  if (!row) return null;
  const rates = await loadRates(client, [row.id]);
  return toVersion({ ...row, cursor_value: row.valid_from }, rates.get(row.id) ?? []);
}

export interface CreateDraftInput {
  readonly cityCode: string;
  readonly isTest: boolean;
  readonly note: string | null;
  readonly createdBy: string;
  readonly idempotencyKey: string;
  readonly categories: readonly CategoryFareRates[];
}

/** INSERT da versão (rascunho) + INSERT dos valores + UPDATE que publica, na MESMA transação (comentário da 0026). */
export async function createAndPublishDraft(client: PoolClient, input: CreateDraftInput): Promise<FareTableVersion> {
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO fare_rule_versions (city_code, is_test, note, created_by, idempotency_key) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [input.cityCode, input.isTest, input.note, input.createdBy, input.idempotencyKey],
  );
  const id = inserted.rows[0]!.id;

  for (const category of input.categories) {
    await client.query(
      `INSERT INTO fare_rule_rates (version_id, category_slug, base_cents, per_km_cents, per_minute_cents, minimum_fare_cents) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, category.categorySlug, category.baseCents, category.perKmCents, category.perMinuteCents, category.minimumFareCents],
    );
  }

  // `valid_to` não é coluna (é derivado na view); a versão recém-publicada é sempre a vigente DENTRO desta
  // transação (a trava consultiva do gatilho é por transação — nenhuma publicação concorrente a fecha antes do COMMIT).
  const published = await client.query<Omit<VersionRow, 'valid_to' | 'cursor_value'>>(`UPDATE fare_rule_versions SET valid_from = now() WHERE id = $1 RETURNING id, is_test, note, valid_from`, [id]);
  const row = published.rows[0]!;
  return toVersion({ ...row, valid_to: null, cursor_value: row.valid_from }, input.categories);
}
