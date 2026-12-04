/**
 * Camada de dados da comissão e taxa de cancelamento versionadas do painel (F4). Fala só com
 * `platform_fee_versions`/`platform_fee_rates`/`platform_fee_version_periods` (migração 0044) — a regra de
 * negócio mora em `services/admin-platform-fee-service.ts`.
 *
 * Não importa `@vuumbora/api-client` (mesmo motivo de `fare-admin-repository.ts`): o contrato campo a campo é
 * o de `packages/api-client/src/admin/types.ts` (`PlatformFeeRates`/`PlatformFeeVersion`); aqui só a forma de banco.
 */
import type { Pool, PoolClient } from 'pg';
import { decodeCursor, encodeCursor, type DecodedCursor } from '../domain/pagination.js';

type Queryable = Pick<Pool | PoolClient, 'query'>;

export interface PlatformFeeRates {
  readonly categorySlug: string;
  readonly commissionBp: number;
  readonly cancellationFeeCents: number;
}

export interface PlatformFeeVersion {
  readonly feeVersionId: string;
  readonly validFrom: string;
  readonly validTo?: string;
  readonly note?: string;
  readonly rates: readonly PlatformFeeRates[];
}

export { decodeCursor };
export type { DecodedCursor };

interface VersionRow {
  id: string;
  note: string | null;
  valid_from: string;
  valid_to: string | null;
  cursor_value: string;
}

interface RateRow {
  version_id: string;
  category_slug: string;
  commission_bp: number;
  cancellation_fee_cents: number;
}

function toRates(row: RateRow): PlatformFeeRates {
  return { categorySlug: row.category_slug, commissionBp: row.commission_bp, cancellationFeeCents: row.cancellation_fee_cents };
}

function toVersion(row: VersionRow, rates: readonly PlatformFeeRates[]): PlatformFeeVersion {
  return {
    feeVersionId: row.id,
    validFrom: new Date(row.valid_from).toISOString(),
    ...(row.valid_to !== null ? { validTo: new Date(row.valid_to).toISOString() } : {}),
    ...(row.note !== null ? { note: row.note } : {}),
    rates,
  };
}

async function loadRates(pool: Queryable, versionIds: readonly string[]): Promise<Map<string, PlatformFeeRates[]>> {
  const map = new Map<string, PlatformFeeRates[]>();
  if (versionIds.length === 0) return map;
  const result = await pool.query<RateRow>(`SELECT version_id, category_slug, commission_bp, cancellation_fee_cents FROM platform_fee_rates WHERE version_id = ANY($1::uuid[])`, [versionIds]);
  for (const row of result.rows) {
    const list = map.get(row.version_id) ?? [];
    list.push(toRates(row));
    map.set(row.version_id, list);
  }
  return map;
}

export interface ListPublishedVersionsResult {
  readonly items: readonly PlatformFeeVersion[];
  readonly nextCursor?: string;
}

/** Mesma receita de keyset de `fare-admin-repository.ts`: cursor de microssegundo, `limit + 1` para saber se há próxima página. */
export async function listPublishedVersions(pool: Queryable, cityCode: string, cursor: DecodedCursor | null, limit: number): Promise<ListPublishedVersionsResult> {
  const params: unknown[] = [cityCode];
  const conditions = ['v.city_code = $1'];
  if (cursor) {
    params.push(cursor.createdAt, cursor.id);
    conditions.push(`(v.valid_from, v.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  params.push(limit + 1);

  const result = await pool.query<VersionRow>(
    `SELECT v.id, v.note, v.valid_from, v.valid_to,
            to_char(v.valid_from AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_value
       FROM platform_fee_version_periods v
      WHERE ${conditions.join(' AND ')}
      ORDER BY v.valid_from DESC, v.id DESC
      LIMIT $${params.length}`,
    params,
  );

  const hasMore = result.rows.length > limit;
  const pageRows = result.rows.slice(0, limit);
  const ratesByVersion = await loadRates(pool, pageRows.map((row) => row.id));
  const items = pageRows.map((row) => toVersion(row, ratesByVersion.get(row.id) ?? []));

  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? encodeCursor(last.cursor_value, last.id) : undefined;
  return { items, ...(nextCursor !== undefined ? { nextCursor } : {}) };
}

/** Versão já criada com esta chave por este dono (replay do `Idempotency-Key`, índice único da 0044). */
export async function findByIdempotencyKey(client: Queryable, createdBy: string, idempotencyKey: string): Promise<PlatformFeeVersion | null> {
  const result = await client.query<VersionRow>(
    `SELECT p.id, p.note, p.valid_from, p.valid_to
       FROM platform_fee_version_periods p
       JOIN platform_fee_versions v ON v.id = p.id
      WHERE v.created_by = $1 AND v.idempotency_key = $2`,
    [createdBy, idempotencyKey],
  );
  const row = result.rows[0];
  if (!row) return null;
  const rates = await loadRates(client, [row.id]);
  return toVersion(row, rates.get(row.id) ?? []);
}

export interface CreateDraftInput {
  readonly cityCode: string;
  readonly note: string | null;
  readonly createdBy: string;
  readonly idempotencyKey: string;
  readonly rates: readonly PlatformFeeRates[];
}

/** INSERT da versão (rascunho) + INSERT dos valores + UPDATE que publica, na MESMA transação (mesma forma da 0026). */
export async function createAndPublishDraft(client: PoolClient, input: CreateDraftInput): Promise<PlatformFeeVersion> {
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO platform_fee_versions (city_code, note, created_by, idempotency_key) VALUES ($1, $2, $3, $4) RETURNING id`,
    [input.cityCode, input.note, input.createdBy, input.idempotencyKey],
  );
  const id = inserted.rows[0]!.id;

  for (const rate of input.rates) {
    await client.query(`INSERT INTO platform_fee_rates (version_id, category_slug, commission_bp, cancellation_fee_cents) VALUES ($1, $2, $3, $4)`, [
      id,
      rate.categorySlug,
      rate.commissionBp,
      rate.cancellationFeeCents,
    ]);
  }

  // Vigente DENTRO desta transação (trava consultiva do gatilho é por transação, como a tarifa).
  const published = await client.query<Omit<VersionRow, 'valid_to' | 'cursor_value'>>(`UPDATE platform_fee_versions SET valid_from = now() WHERE id = $1 RETURNING id, note, valid_from`, [id]);
  const row = published.rows[0]!;
  return toVersion({ ...row, valid_to: null, cursor_value: row.valid_from }, input.rates);
}
