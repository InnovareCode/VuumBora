/**
 * Acesso a dados da corrida (M5, fatia C4). `applyTripTransition` é a função ÚNICA que muda `trips.status`
 * (plano §2.1: "toda transição passa por uma função só no servidor") — ela faz o `UPDATE ... WHERE id = $1
 * AND status = ANY($from)` condicional (zero linhas = recusa, quem chama decide 404 ou 409) e grava
 * `trip_events` na MESMA chamada teria de ser na mesma transação de quem usa `client`. O gatilho
 * `trips_guard` (0027) é a segunda camada: mesmo que esta função tivesse um bug e tentasse uma transição
 * fora do grafo, o banco recusa (I6).
 *
 * Esta função é a que a fatia C5 (despacho) também usa para `searching_driver -> driver_assigned` — nasce
 * aqui, não em `dispatch/**`, para não haver duas portas de escrita em `trips.status`.
 */
import type { Pool, PoolClient } from 'pg';
import { decodeCursor, encodeCursor, type DecodedCursor } from '../domain/pagination.js';
import { mapTripRow, TERMINAL_STATUSES, type DriverSummaryRow, type PassengerSummaryRow, type TripDbRow, type TripRecord, type TripStatus } from './types.js';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export interface CreateTripInput {
  readonly passengerId: string;
  readonly categorySlug: string;
  readonly fareQuoteId: string;
  readonly preferFavorite: boolean;
  readonly billingMode: 'unbilled' | 'billed';
  readonly origin: { readonly label: string; readonly address: string; readonly lat: number; readonly lng: number; readonly neighborhood: string | null };
  readonly destination: { readonly label: string; readonly address: string; readonly lat: number; readonly lng: number; readonly neighborhood: string | null };
}

/** `trips_fare_quote_key` (uso único da cotação) e `trips_one_active_per_passenger` (I4) são erros de restrição — quem chama trata `err.constraint`. */
export async function insertTrip(client: PoolClient, input: CreateTripInput): Promise<TripRecord> {
  const result = await client.query<TripDbRow>(
    `INSERT INTO trips (
       passenger_id, category_slug, fare_quote_id, prefer_favorite, billing_mode,
       origin_label, origin_address, origin_lat, origin_lng, origin_neighborhood,
       destination_label, destination_address, destination_lat, destination_lng, destination_neighborhood
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING *`,
    [
      input.passengerId, input.categorySlug, input.fareQuoteId, input.preferFavorite, input.billingMode,
      input.origin.label, input.origin.address, input.origin.lat, input.origin.lng, input.origin.neighborhood,
      input.destination.label, input.destination.address, input.destination.lat, input.destination.lng, input.destination.neighborhood,
    ],
  );
  return mapTripRow(result.rows[0]!);
}

export type TransitionSetValue = string | number | boolean | null;

export interface ApplyTransitionInput {
  readonly tripId: string;
  readonly from: readonly TripStatus[];
  readonly to: TripStatus;
  /** Colunas extra a gravar JUNTO com a transição — nomes fixos do código, nunca vindos do cliente (sem risco de injeção). */
  readonly set?: Readonly<Record<string, TransitionSetValue>>;
}

/** `null` = zero linhas afetadas (a corrida não estava em nenhum dos estados de `from`, ou não existe — quem chama distingue com uma leitura, se precisar). */
export async function applyTripTransition(client: PoolClient, input: ApplyTransitionInput): Promise<TripRecord | null> {
  const setEntries = Object.entries(input.set ?? {});
  const setSql = setEntries.map(([col], i) => `${col} = $${i + 4}`).join(', ');
  const sql = `UPDATE trips SET status = $1${setSql ? ', ' + setSql : ''} WHERE id = $2 AND status = ANY($3) RETURNING *`;
  const values: unknown[] = [input.to, input.tripId, input.from, ...setEntries.map(([, v]) => v)];
  const result = await client.query<TripDbRow>(sql, values);
  const row = result.rows[0];
  if (!row) return null;
  // Saiu da busca: as ofertas ainda no ar acabam NA MESMA transação, e os motoristas ficam livres na hora. O UPDATE acima já
  // travou a corrida, então nenhum outro caminho mexe nessas ofertas ao mesmo tempo (ver `offer-service.ts`).
  if (input.from.includes('searching_driver') && input.to !== 'searching_driver') {
    await client.query(`UPDATE trip_offers SET status = 'revoked', revoked_reason = $2 WHERE trip_id = $1 AND status = 'pending'`, [
      input.tripId,
      input.to === 'driver_assigned' ? 'taken' : 'cancelled',
    ]);
  }
  return mapTripRow(row);
}

export interface InsertTripEventInput {
  readonly tripId: string;
  readonly fromStatus: TripStatus | null;
  readonly toStatus: TripStatus;
  readonly actorType: 'passenger' | 'driver' | 'system' | 'admin';
  readonly actorId: string | null;
  readonly reason?: string | null;
  readonly idempotencyKey?: string | null;
  readonly metadata?: Record<string, unknown>;
}

export async function insertTripEvent(client: PoolClient, input: InsertTripEventInput): Promise<void> {
  await client.query(
    `INSERT INTO trip_events (trip_id, from_status, to_status, actor_type, actor_id, reason, idempotency_key, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
    [input.tripId, input.fromStatus, input.toStatus, input.actorType, input.actorId, input.reason ?? null, input.idempotencyKey ?? null, JSON.stringify(input.metadata ?? {})],
  );
}

export async function insertDispatchExclusion(client: PoolClient, tripId: string, driverId: string, reason: 'declined' | 'expired' | 'returned'): Promise<void> {
  await client.query(
    `INSERT INTO trip_dispatch_exclusions (trip_id, driver_id, reason) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
    [tripId, driverId, reason],
  );
}

export async function getTripById(db: Queryable, tripId: string): Promise<TripRecord | null> {
  const result = await db.query<TripDbRow>(`SELECT * FROM trips WHERE id = $1`, [tripId]);
  return result.rows[0] ? mapTripRow(result.rows[0]) : null;
}

/** `FOR UPDATE`: usado por quem precisa travar a linha antes de decidir a transição (ex.: `start` com PIN, concorrência de cancelamento). */
export async function lockTripById(client: PoolClient, tripId: string): Promise<TripRecord | null> {
  const result = await client.query<TripDbRow>(`SELECT * FROM trips WHERE id = $1 FOR UPDATE`, [tripId]);
  return result.rows[0] ? mapTripRow(result.rows[0]) : null;
}

export async function getCurrentTripForPassenger(db: Queryable, passengerId: string): Promise<TripRecord | null> {
  const result = await db.query<TripDbRow>(
    `SELECT * FROM trips WHERE passenger_id = $1 AND status NOT IN ('completed','cancelled','failed') ORDER BY created_at DESC LIMIT 1`,
    [passengerId],
  );
  return result.rows[0] ? mapTripRow(result.rows[0]) : null;
}

/**
 * `FOR UPDATE`: usada pelo bloqueio administrativo de passageiro (`passenger-moderation-service.ts`), que
 * precisa travar a corrida não terminal ANTES de decidir se cancela — mesma trava de `lockTripById`, só que
 * por passageiro (no máximo uma corrida não terminal por passageiro, `trips_one_active_per_passenger`, I4).
 */
export async function lockCurrentTripForPassenger(client: PoolClient, passengerId: string): Promise<TripRecord | null> {
  const result = await client.query<TripDbRow>(
    `SELECT * FROM trips WHERE passenger_id = $1 AND status NOT IN ('completed','cancelled','failed') ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
    [passengerId],
  );
  return result.rows[0] ? mapTripRow(result.rows[0]) : null;
}

/** A3: a corrida à qual ESTE motorista está atribuído agora (não terminal). */
export async function getCurrentTripForDriver(db: Queryable, driverId: string): Promise<TripRecord | null> {
  const result = await db.query<TripDbRow>(
    `SELECT * FROM trips WHERE driver_id = $1 AND status NOT IN ('completed','cancelled','failed') ORDER BY created_at DESC LIMIT 1`,
    [driverId],
  );
  return result.rows[0] ? mapTripRow(result.rows[0]) : null;
}

/** Veículo exato ligado à corrida (travado no aceite, `trips.vehicle_id`) — nunca "o veículo ativo hoje" (pode ter trocado desde então). */
export async function findDriverSummaryForTripVehicle(db: Queryable, driverId: string, vehicleId: string): Promise<DriverSummaryRow | null> {
  const result = await db.query<DriverSummaryRow>(
    `SELECT a.id AS driver_id, a.full_name, v.plate, v.brand, v.model, v.color,
            (SELECT d.id FROM driver_documents d WHERE d.driver_id = a.id AND d.type_code = 'profile_photo' AND d.status = 'approved') AS photo_document_id
       FROM accounts a, vehicles v
      WHERE a.id = $1 AND v.id = $2`,
    [driverId, vehicleId],
  );
  return result.rows[0] ?? null;
}

export async function findPassengerSummary(db: Queryable, passengerId: string): Promise<PassengerSummaryRow | null> {
  const result = await db.query<PassengerSummaryRow>(`SELECT full_name FROM accounts WHERE id = $1`, [passengerId]);
  return result.rows[0] ?? null;
}

export interface QuoteForTripRequest {
  readonly id: string;
  readonly categorySlug: string;
  readonly priceCents: number;
  readonly isTest: boolean;
  readonly expired: boolean;
  readonly origin: { readonly label: string; readonly lat: number; readonly lng: number; readonly neighborhood: string | null };
  readonly destination: { readonly label: string; readonly lat: number; readonly lng: number; readonly neighborhood: string | null };
}

/**
 * Cotação a consumir no pedido (`POST /v1/trips`) — por (id, account_id): de outra conta é igual a
 * inexistente (404, sem distinguir, checklist de `services/quote-service.ts`). `expired` já vem calculado
 * pelo RELÓGIO DO BANCO (`clock_timestamp()`), nunca `Date.now()` do processo.
 *
 * `fare_quotes` guarda o texto confirmado pelo passageiro (`label`), o ponto e o bairro (0058; `null` = desconhecido).
 * Não há um `address` à parte: o pedido usa o `label`, que já é o endereço completo que o app mostrou.
 */
export async function findQuoteForTripRequest(client: PoolClient, quoteId: string, accountId: string): Promise<QuoteForTripRequest | null> {
  const result = await client.query<{
    id: string; category_slug: string; price_cents: number; is_test: boolean; expired: boolean;
    origin_label: string; origin_lat: number; origin_lng: number;
    destination_label: string; destination_lat: number; destination_lng: number;
    origin_neighborhood: string | null; destination_neighborhood: string | null;
  }>(
    `SELECT q.id, q.category_slug, q.price_cents, v.is_test, (clock_timestamp() >= q.expires_at) AS expired,
            q.origin_label, q.origin_lat, q.origin_lng, q.destination_label, q.destination_lat, q.destination_lng,
            q.origin_neighborhood, q.destination_neighborhood
       FROM fare_quotes q JOIN fare_rule_versions v ON v.id = q.fare_version_id
      WHERE q.id = $1 AND q.account_id = $2`,
    [quoteId, accountId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    categorySlug: row.category_slug,
    priceCents: Number(row.price_cents),
    isTest: row.is_test,
    expired: row.expired,
    origin: { label: row.origin_label, lat: row.origin_lat, lng: row.origin_lng, neighborhood: row.origin_neighborhood },
    destination: { label: row.destination_label, lat: row.destination_lat, lng: row.destination_lng, neighborhood: row.destination_neighborhood },
  };
}

/** `true` se a categoria existe e está LIGADA agora (pode ter sido desligada entre a cotação e o pedido — `category_unavailable`). */
export async function isCategoryEnabled(db: Queryable, categorySlug: string): Promise<boolean> {
  const result = await db.query<{ is_enabled: boolean }>(`SELECT is_enabled FROM ride_categories WHERE slug = $1`, [categorySlug]);
  return result.rows[0]?.is_enabled ?? false;
}

export interface QuoteRouteAndPrice {
  readonly priceCents: number;
  readonly distanceM: number;
  readonly durationS: number;
}

/**
 * Preço e rota FECHADOS da cotação consumida por esta corrida (D-06) — nunca recalculados. `priceCents` é
 * usado como `estimatedPayout`/`payout` até o M6 decidir o repasse variável (D-23): simplificação
 * consciente, sem desconto de taxa de plataforma.
 */
export async function findQuoteRouteAndPrice(db: Queryable, fareQuoteId: string): Promise<QuoteRouteAndPrice | null> {
  const result = await db.query<{ price_cents: number; distance_m: number; duration_s: number }>(
    `SELECT price_cents, distance_m, duration_s FROM fare_quotes WHERE id = $1`,
    [fareQuoteId],
  );
  const row = result.rows[0];
  return row ? { priceCents: Number(row.price_cents), distanceM: Number(row.distance_m), durationS: Number(row.duration_s) } : null;
}

interface TripTrackPointRow {
  readonly lat: number;
  readonly lng: number;
  readonly accuracy_m: number | null;
  readonly mocked: boolean;
  readonly at: Date;
}

/**
 * Rastro da corrida (`trip_location_points`, 0028) restrito à janela `started_at..completed_at` —
 * `completeTrip` (`driver-service.ts`) usa isto para medir `final_distance_m` de verdade (0036), não
 * mais copiar da Mapbox. Fora desta janela entra trilha de FASES anteriores (driver_assigned/en_route),
 * que é deslocamento até o embarque, não a corrida em si.
 */
export async function findTripLocationPointsForDistance(db: Queryable, tripId: string, from: Date, to: Date): Promise<readonly TripTrackPointRow[]> {
  const result = await db.query<TripTrackPointRow>(
    `SELECT lat, lng, accuracy_m, mocked, at FROM trip_location_points WHERE trip_id = $1 AND at BETWEEN $2 AND $3 ORDER BY at`,
    [tripId, from.toISOString(), to.toISOString()],
  );
  return result.rows;
}

export async function searchTimeoutSecondsForCity(db: Queryable, cityCode: string): Promise<number> {
  const result = await db.query<{ search_timeout_seconds: number }>(`SELECT search_timeout_seconds FROM dispatch_settings WHERE city_code = $1`, [cityCode]);
  return result.rows[0]?.search_timeout_seconds ?? 180;
}

export interface HistoryFilter {
  readonly cursor?: DecodedCursor | null;
  readonly limit: number;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
}

export interface HistoryPage {
  readonly rows: readonly TripDbRow[];
  readonly nextCursor: string | null;
}

/** Histórico do PASSAGEIRO: toda corrida TERMINAL dele, mais recente primeiro, por cursor (created_at, id). */
export async function historyForPassenger(db: Queryable, passengerId: string, filter: HistoryFilter): Promise<HistoryPage> {
  const conditions = [`passenger_id = $1`, `status IN ('completed','cancelled','failed')`];
  const values: unknown[] = [passengerId];
  if (filter.from) { values.push(filter.from); conditions.push(`created_at >= $${values.length}`); }
  if (filter.to) { values.push(filter.to); conditions.push(`created_at <= $${values.length}`); }
  if (filter.cursor) {
    values.push(filter.cursor.createdAt, filter.cursor.id);
    conditions.push(`(created_at, id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`);
  }
  values.push(filter.limit + 1);
  const result = await db.query<TripDbRow>(
    `SELECT * FROM trips WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT $${values.length}`,
    values,
  );
  return paginate(result.rows, filter.limit);
}

/** O `endedAt` do histórico (`mapping.ts`): é por ele que o período filtra e a lista ordena, senão a corrida que vira a meia-noite some de "Hoje". */
const ENDED_AT = 'COALESCE(completed_at, cancelled_at, created_at)';

/**
 * Histórico do MOTORISTA: só corrida terminal em que ele TERMINOU atribuído (P1 da conferência PP-12) — um
 * motorista que devolveu a corrida para a busca (`driver_id` virou `NULL` na volta) nunca aparece aqui para
 * essa corrida, porque a linha de `trips` já não tem `driver_id = $1` depois que outro motorista assume.
 */
export async function historyForDriver(db: Queryable, driverId: string, filter: HistoryFilter): Promise<HistoryPage> {
  const conditions = [`driver_id = $1`, `status IN ('completed','cancelled')`];
  const values: unknown[] = [driverId];
  if (filter.from) { values.push(filter.from); conditions.push(`${ENDED_AT} >= $${values.length}`); }
  if (filter.to) { values.push(filter.to); conditions.push(`${ENDED_AT} <= $${values.length}`); }
  if (filter.cursor) {
    values.push(filter.cursor.createdAt, filter.cursor.id);
    conditions.push(`(${ENDED_AT}, id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`);
  }
  values.push(filter.limit + 1);
  const result = await db.query<TripDbRow>(
    `SELECT * FROM trips WHERE ${conditions.join(' AND ')} ORDER BY ${ENDED_AT} DESC, id DESC LIMIT $${values.length}`,
    values,
  );
  return paginate(result.rows, filter.limit, (row) => row.completed_at ?? row.cancelled_at ?? row.created_at);
}

function paginate(rows: readonly TripDbRow[], limit: number, sortedBy: (row: TripDbRow) => Date = (row) => row.created_at): HistoryPage {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return { rows: page, nextCursor: hasMore && last ? encodeCursor(sortedBy(last).toISOString(), last.id) : null };
}

export { decodeCursor };

/** `GET /v1/admin/trips?status=active`: toda corrida NÃO terminal, mais recente primeiro — sem cursor (lista operacional, não histórico; teto fixo evita "todas de uma vez"). */
export async function listActiveTripsForAdmin(db: Queryable, limit: number): Promise<readonly TripDbRow[]> {
  const result = await db.query<TripDbRow>(
    `SELECT * FROM trips WHERE status NOT IN ('completed','cancelled','failed') ORDER BY created_at DESC LIMIT $1`,
    [limit],
  );
  return result.rows;
}

export interface TripEventRow {
  readonly id: string;
  readonly from_status: TripStatus | null;
  readonly to_status: TripStatus;
  readonly actor_type: 'passenger' | 'driver' | 'system' | 'admin';
  readonly actor_id: string | null;
  readonly reason: string | null;
  readonly metadata: Record<string, unknown>;
  readonly created_at: Date;
}

export async function listTripEvents(db: Queryable, tripId: string): Promise<readonly TripEventRow[]> {
  const result = await db.query<TripEventRow>(`SELECT * FROM trip_events WHERE trip_id = $1 ORDER BY created_at ASC`, [tripId]);
  return result.rows;
}

export { TERMINAL_STATUSES };
