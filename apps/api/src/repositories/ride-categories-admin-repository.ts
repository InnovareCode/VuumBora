/**
 * Acesso a dados das categorias para o PAINEL (configuração editável, F1 de
 * `docs/arquitetura-configuracao-painel.md`) — todas as categorias, ligadas ou não, com os campos de
 * auditoria/liberação jurídica. `repositories/geo-repository.ts::loadEnabledCategories` continua sendo
 * a leitura de RUNTIME (só as ligadas, campos mínimos) — este arquivo nunca a edita.
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export interface RideCategoryAdminRow {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly seats: number;
  readonly kind: 'base_tier' | 'modifier';
  readonly carriesPassenger: boolean;
  readonly isEnabled: boolean;
  readonly sortOrder: number;
  readonly legalClearanceRequired: boolean;
  readonly legalClearedAt: string | null;
  readonly legalClearedBy: string | null;
  readonly updatedAt: string;
  readonly configVersion: string;
}

interface RideCategorySqlRow {
  slug: string; name: string; description: string; seats: number; kind: 'base_tier' | 'modifier';
  carries_passenger: boolean; is_enabled: boolean; sort_order: number; legal_clearance_required: boolean;
  legal_cleared_at: string | null; legal_cleared_by: string | null; updated_at: string; config_version: string;
}

function mapRow(row: RideCategorySqlRow): RideCategoryAdminRow {
  return {
    slug: row.slug, name: row.name, description: row.description, seats: Number(row.seats), kind: row.kind,
    carriesPassenger: row.carries_passenger, isEnabled: row.is_enabled, sortOrder: Number(row.sort_order),
    legalClearanceRequired: row.legal_clearance_required, legalClearedAt: row.legal_cleared_at, legalClearedBy: row.legal_cleared_by,
    updatedAt: row.updated_at, configVersion: row.config_version,
  };
}

/**
 * `ride_categories` não tem coluna `config_version` (diferente de `dispatch_settings`/0039): o valor é
 * CALCULADO a partir de `updated_at` em microssegundos de época — nunca da string ISO que o Node devolveria
 * de um `Date` (que SÓ tem milissegundo). Achado ao escrever o teste de integração desta rota (03/12/2026):
 * o round-trip "lê `updated_at`, devolve como `expectedConfigVersion`" SEMPRE dava `409 config_conflict`,
 * mesmo na primeira tentativa sem concorrência nenhuma — o `Date` do driver trunca os microssegundos que o
 * gatilho `ride_categories_set_updated_at` (0026) grava, e a comparação `updated_at = $2` nunca batia. Mesma
 * causa-raiz do achado anterior "cursor de paginação perde linha por precisão de timestamp"
 * (`.claude/agent-memory/vega/feedback_cursor_pagination_timestamp_precision.md`), em um lugar novo. A saída
 * aqui reusa o MESMO contrato das outras três configurações (`expectedConfigVersion`/`configVersion` como
 * bigint-texto opaco) em vez de inventar uma convenção de timestamp só para esta tabela — nenhuma camada
 * acima (serviço, rota, zod) precisa saber que esta tabela não tem a coluna de verdade.
 */
const CONFIG_VERSION_EXPR = `(trunc(extract(epoch FROM updated_at) * 1000000))::bigint`;

const COLUMNS = `slug, name, description, seats, kind, carries_passenger, is_enabled, sort_order,
                 legal_clearance_required, legal_cleared_at, legal_cleared_by, updated_at,
                 ${CONFIG_VERSION_EXPR} AS config_version`;

export async function listRideCategoriesForAdmin(db: Queryable): Promise<readonly RideCategoryAdminRow[]> {
  const result = await db.query<RideCategorySqlRow>(`SELECT ${COLUMNS} FROM ride_categories ORDER BY sort_order, slug`);
  return result.rows.map(mapRow);
}

export async function findRideCategoryForAdmin(db: Queryable, slug: string): Promise<RideCategoryAdminRow | null> {
  const result = await db.query<RideCategorySqlRow>(`SELECT ${COLUMNS} FROM ride_categories WHERE slug = $1`, [slug]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
}

export interface RideCategoryPatch {
  readonly name?: string;
  readonly description?: string;
  readonly sortOrder?: number;
  readonly isEnabled?: boolean;
  /** Só preenchido quando a rota concede a liberação jurídica nesta mesma chamada (D-08/D-09). */
  readonly legalClearedBy?: string;
}

export type UpdateRideCategoryOutcome =
  | { readonly kind: 'ok'; readonly row: RideCategoryAdminRow }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'empty_patch' }
  /** `expectedConfigVersion` não bate — outra aba salvou primeiro. */
  | { readonly kind: 'conflict' }
  /** Gatilho `ride_categories_guard` recusou (23514 falta de tarifa/liberação pendente; 42501 liberação fora de regra). */
  | { readonly kind: 'rejected'; readonly sqlState: string; readonly constraint: string | null };

interface PgError { code?: string; constraint?: string }

/**
 * `UPDATE ... WHERE slug = $1 [AND <config_version calculado> = $N]` — SET dinâmico só com as colunas do
 * GRANT da 0040 (nunca com texto do cliente: a lista é SEMPRE fixa, abaixo). Ver o comentário de
 * `CONFIG_VERSION_EXPR`: a comparação usa a MESMA expressão da leitura, nunca `updated_at` bruto.
 */
export async function updateRideCategoryForAdmin(
  db: Queryable,
  slug: string,
  patch: RideCategoryPatch,
  expectedConfigVersion?: bigint,
): Promise<UpdateRideCategoryOutcome> {
  const columns: Readonly<Record<keyof RideCategoryPatch, string>> = {
    name: 'name', description: 'description', sortOrder: 'sort_order', isEnabled: 'is_enabled', legalClearedBy: 'legal_cleared_by',
  };
  const entries = Object.entries(patch) as [keyof RideCategoryPatch, unknown][];
  if (entries.length === 0) return { kind: 'empty_patch' };

  const setParts = entries.map(([field], i) => `${columns[field]} = $${i + 2}`);
  // Conceder a liberação carimba o instante NA MESMA transação (nunca um valor vindo do cliente).
  if ('legalClearedBy' in patch) setParts.push(`legal_cleared_at = now()`);
  const values: unknown[] = [slug, ...entries.map(([, v]) => v)];
  let sql = `UPDATE ride_categories SET ${setParts.join(', ')} WHERE slug = $1`;
  if (expectedConfigVersion !== undefined) {
    sql += ` AND ${CONFIG_VERSION_EXPR} = $${values.length + 1}`;
    values.push(expectedConfigVersion);
  }

  try {
    const result = await db.query(sql, values);
    if (result.rowCount === 0) {
      const exists = await findRideCategoryForAdmin(db, slug);
      if (!exists) return { kind: 'not_found' };
      return { kind: 'conflict' };
    }
  } catch (err) {
    const pg = typeof err === 'object' && err !== null ? (err as PgError) : {};
    if (pg.code === '23514' || pg.code === '42501') return { kind: 'rejected', sqlState: pg.code, constraint: pg.constraint ?? null };
    throw err;
  }
  const row = await findRideCategoryForAdmin(db, slug);
  return { kind: 'ok', row: row! };
}
