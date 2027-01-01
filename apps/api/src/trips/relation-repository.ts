/**
 * Acesso a dados das quatro tabelas da 0029 (M5, fatia C11+C12 — `docs/plano-m5.md` §9/§10):
 * `passenger_favorite_drivers`, `trip_ratings`, `trip_safety_alerts`, `trip_share_links`.
 *
 * A REGRA de negócio de cada tabela já mora no gatilho do banco (0029) — este arquivo só grava/lê; quem
 * chama (`relation-service.ts`) traduz o erro de restrição (`err.constraint`) para o `kind` do contrato.
 * Mesma separação de `repository.ts` (núcleo da corrida): nenhuma regra aqui, só SQL.
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export interface PgError {
  readonly code?: string;
  readonly constraint?: string;
}

// ---------------------------------------------------------------- passenger_favorite_drivers

export interface FavoriteDriverRow {
  readonly driverId: string;
  readonly fullName: string;
}

/** `null` = sem favorito guardado (resultado válido, nunca `404` — `FavoriteDriverPort.get`). */
export async function findFavoriteDriver(db: Queryable, passengerId: string): Promise<FavoriteDriverRow | null> {
  const result = await db.query<{ driver_id: string; full_name: string }>(
    `SELECT f.driver_id, a.full_name FROM passenger_favorite_drivers f JOIN accounts a ON a.id = f.driver_id WHERE f.passenger_id = $1`,
    [passengerId],
  );
  const row = result.rows[0];
  return row ? { driverId: row.driver_id, fullName: row.full_name } : null;
}

/**
 * `set()` sobrescreve (PK é só `passenger_id` — um favorito por vez, nunca uma lista). O gatilho
 * `passenger_favorite_drivers_guard` (0029) recusa (23514) sem corrida `completed` do par — quem chama
 * traduz para `409 no_completed_trip_with_driver`.
 */
export async function upsertFavoriteDriver(db: Queryable, passengerId: string, driverId: string): Promise<void> {
  await db.query(
    `INSERT INTO passenger_favorite_drivers (passenger_id, driver_id) VALUES ($1, $2)
     ON CONFLICT (passenger_id) DO UPDATE SET driver_id = EXCLUDED.driver_id`,
    [passengerId, driverId],
  );
}

/** Idempotente por natureza: remover quem já não é favorito (ou nunca houve favorito) afeta zero linhas e ainda é sucesso. */
export async function clearFavoriteDriver(db: Queryable, passengerId: string): Promise<void> {
  await db.query(`DELETE FROM passenger_favorite_drivers WHERE passenger_id = $1`, [passengerId]);
}

// ---------------------------------------------------------------- trip_ratings

export interface InsertTripRatingInput {
  readonly tripId: string;
  readonly raterId: string;
  readonly rateeId: string;
  readonly stars: number;
  readonly comment: string | null;
}

/**
 * O gatilho `trip_ratings_guard` (0029) faz TODA a checagem de negócio (completed, par certo, janela de
 * `RATING_WINDOW_DAYS`) — aqui só o `INSERT`. `UNIQUE(trip_id)` vira `23505` (já avaliada); os `23514`
 * distinguem por `err.constraint` (`trip_ratings_requires_completed_trip`/`trip_ratings_window_closed`).
 */
export async function findTripRating(db: Queryable, tripId: string): Promise<{ readonly stars: number; readonly comment: string | null } | null> {
  const result = await db.query<{ stars: number; comment: string | null }>(`SELECT stars, comment FROM trip_ratings WHERE trip_id = $1`, [tripId]);
  return result.rows[0] ?? null;
}

export async function insertTripRating(client: PoolClient, input: InsertTripRatingInput): Promise<void> {
  await client.query(
    `INSERT INTO trip_ratings (trip_id, rater_id, ratee_id, stars, comment) VALUES ($1, $2, $3, $4, $5)`,
    [input.tripId, input.raterId, input.rateeId, input.stars, input.comment],
  );
}

// ---------------------------------------------------------------- trip_safety_alerts

/** `driver_mismatch` (0065): o passageiro diz que não é o motorista da foto. */
export type SafetyAlertKind = 'sos' | 'driver_mismatch';

export interface InsertSafetyAlertInput {
  readonly kind?: SafetyAlertKind;
  readonly tripId: string;
  readonly role: 'passenger' | 'driver';
  readonly actorId: string;
  readonly point: { readonly lat: number; readonly lng: number } | null;
}

/**
 * §8: grava o alerta (o que faz "chegar ao painel" — `listSafetyAlertsForAdmin`, abaixo, é a leitura que o
 * quadro `ops.sos` usa). O gatilho `trip_safety_alerts_guard` (0029) confere que quem alerta é o
 * passageiro da corrida OU o motorista ATRIBUÍDO (mesma regra A3) — `23503`/`23514` viram `404 not_found`
 * (nunca `403`, contrato de `SafetyPort`).
 */
export async function insertSafetyAlert(client: PoolClient, input: InsertSafetyAlertInput): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO trip_safety_alerts (trip_id, raised_by_role, raised_by_id, point_lat, point_lng, kind) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.tripId, input.role, input.actorId, input.point?.lat ?? null, input.point?.lng ?? null, input.kind ?? 'sos'],
  );
  return result.rows[0]!.id;
}

export async function findDriverMismatchAlert(db: Queryable, tripId: string): Promise<string | null> {
  const result = await db.query<{ id: string }>(`SELECT id FROM trip_safety_alerts WHERE trip_id = $1 AND kind = 'driver_mismatch' LIMIT 1`, [tripId]);
  return result.rows[0]?.id ?? null;
}

export interface SafetyAlertAdminRow {
  readonly id: string;
  readonly kind: SafetyAlertKind;
  readonly trip_id: string;
  readonly raised_by_role: 'passenger' | 'driver';
  readonly raised_by_id: string;
  readonly point_lat: number | null;
  readonly point_lng: number | null;
  readonly created_at: Date;
}

export interface ListSafetyAlertsFilter {
  readonly cursor?: { readonly createdAt: string; readonly id: string } | null;
  readonly limit: number;
}

export interface SafetyAlertAdminPage {
  readonly rows: readonly SafetyAlertAdminRow[];
  readonly hasMore: boolean;
}

/**
 * `GET /v1/admin/safety-alerts` (leitura do quadro `ops.sos`, §8/C15): mais RECENTE primeiro, por cursor
 * (`created_at`, `id`) — mesma técnica de `historyForPassenger`/`historyForDriver` (`repository.ts`), nunca
 * "todas de uma vez" (a tabela é `append-only`, cresce sem teto).
 */
export async function listSafetyAlertsForAdmin(db: Queryable, filter: ListSafetyAlertsFilter): Promise<SafetyAlertAdminPage> {
  const conditions: string[] = [];
  const values: unknown[] = [];
  if (filter.cursor) {
    values.push(filter.cursor.createdAt, filter.cursor.id);
    conditions.push(`(created_at, id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`);
  }
  values.push(filter.limit + 1);
  const result = await db.query<SafetyAlertAdminRow>(
    `SELECT id, kind, trip_id, raised_by_role, raised_by_id, point_lat, point_lng, created_at FROM trip_safety_alerts
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY created_at DESC, id DESC LIMIT $${values.length}`,
    values,
  );
  const hasMore = result.rows.length > filter.limit;
  return { rows: hasMore ? result.rows.slice(0, filter.limit) : result.rows, hasMore };
}

// ---------------------------------------------------------------- trip_share_links

export interface ShareLinkRow {
  readonly token: string;
  readonly expiresAt: Date;
}

export async function findShareLinkByTripId(db: Queryable, tripId: string): Promise<ShareLinkRow | null> {
  const result = await db.query<{ token: string; expires_at: Date }>(`SELECT token, expires_at FROM trip_share_links WHERE trip_id = $1`, [tripId]);
  const row = result.rows[0];
  return row ? { token: row.token, expiresAt: row.expires_at } : null;
}

/**
 * `UNIQUE(trip_id)` é a idempotência de NEGÓCIO (migração 0029: "nunca gera token novo para a mesma
 * corrida, qualquer que seja a `idempotencyKey`") — `ON CONFLICT DO NOTHING` + releitura cobre a corrida
 * entre duas chamadas concorrentes sem depender do `pg_advisory_xact_lock` da `Idempotency-Key` (que `
 * withIdempotency`, em volta desta função, ainda aplica, pela mesma convenção das outras rotas `POST`).
 */
export async function insertOrGetShareLink(client: PoolClient, tripId: string, createdBy: string, token: string): Promise<ShareLinkRow> {
  const inserted = await client.query<{ token: string; expires_at: Date }>(
    `INSERT INTO trip_share_links (trip_id, token, created_by) VALUES ($1, $2, $3) ON CONFLICT (trip_id) DO NOTHING RETURNING token, expires_at`,
    [tripId, token, createdBy],
  );
  const insertedRow = inserted.rows[0];
  if (insertedRow) return { token: insertedRow.token, expiresAt: insertedRow.expires_at };
  const existing = await findShareLinkByTripId(client, tripId);
  if (!existing) throw new Error(`trip_share_links: ON CONFLICT sem linha e releitura vazia para a corrida ${tripId} (inesperado)`);
  return existing;
}

/**
 * Token válido pelo TETO de 24h (`expires_at`, defesa em profundidade) — o gate REAL (corrida ainda não
 * terminal) é conferido por quem chama, em `relation-service.ts#viewSharedTrip`, lendo `trips.status`.
 */
export async function findTripIdByShareToken(db: Queryable, token: string): Promise<string | null> {
  const result = await db.query<{ trip_id: string }>(`SELECT trip_id FROM trip_share_links WHERE token = $1 AND expires_at > now()`, [token]);
  return result.rows[0]?.trip_id ?? null;
}
