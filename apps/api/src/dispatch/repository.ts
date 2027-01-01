/**
 * Acesso a dados do despacho (M5, fatia C5 — `docs/plano-m5.md` §3, §5, §9, §10). Mesma separação de
 * `trips/repository.ts`: SQL aqui, regra em `dispatch-job.ts`/`offer-service.ts`/`availability-service.ts`.
 *
 * Reusa (importa, nunca edita) `trips/repository.ts` para a ÚNICA porta de escrita de `trips.status`
 * (`applyTripTransition`) — o aceite de oferta (`searching_driver -> driver_assigned`) e o fim da busca
 * (`-> failed`) passam por ali, não por uma segunda função aqui (comentário da própria `repository.ts` da
 * C4: "nasce aqui, não em dispatch/**, para não haver duas portas de escrita em trips.status").
 */
import type { Pool, PoolClient } from 'pg';
import { BUSINESS_TIME_ZONE } from '../domain/birth-date.js';
import type { DispatchSettingsRow, TripOfferRow, TripOfferStatus } from './types.js';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

const DEFAULT_SETTINGS: DispatchSettingsRow = {
  offerTtlSeconds: 15, searchTimeoutSeconds: 180, initialRadiusKm: 3, maxRadiusKm: 10,
  // Sem linha em dispatch_settings (cidade não semeada): o padrão seguro é o MESMO raio inicial do despacho,
  // nunca o máximo — mesma razão da 0035.
  supplyRadiusKm: 3,
  supplyHighMinDrivers: 2, supplyEtaRangeWidthS: 180,
  // Mesmos valores que eram constante fixa no código antes da 0039 (configuração editável pelo painel).
  favoriteMaxEtaS: 600, favoriteMaxMultiple: 2, missedOffersThreshold: 2, candidateLimit: 10, quoteTtlSeconds: 300,
};

interface DispatchSettingsSqlRow {
  offer_ttl_seconds: number; search_timeout_seconds: number; initial_radius_km: string; max_radius_km: string;
  supply_radius_km: string; supply_high_min_drivers: number; supply_eta_range_width_s: number;
  favorite_max_eta_s: number; favorite_max_multiple: string; missed_offers_threshold: number;
  candidate_limit: number; quote_ttl_seconds: number;
}

function mapSettingsRow(row: DispatchSettingsSqlRow): DispatchSettingsRow {
  return {
    offerTtlSeconds: row.offer_ttl_seconds,
    searchTimeoutSeconds: row.search_timeout_seconds,
    initialRadiusKm: Number(row.initial_radius_km),
    maxRadiusKm: Number(row.max_radius_km),
    supplyRadiusKm: Number(row.supply_radius_km),
    supplyHighMinDrivers: row.supply_high_min_drivers,
    supplyEtaRangeWidthS: row.supply_eta_range_width_s,
    favoriteMaxEtaS: row.favorite_max_eta_s,
    favoriteMaxMultiple: Number(row.favorite_max_multiple),
    missedOffersThreshold: row.missed_offers_threshold,
    candidateLimit: row.candidate_limit,
    quoteTtlSeconds: row.quote_ttl_seconds,
  };
}

export async function findDispatchSettings(db: Queryable, cityCode: string): Promise<DispatchSettingsRow> {
  const result = await db.query<DispatchSettingsSqlRow>(
    `SELECT offer_ttl_seconds, search_timeout_seconds, initial_radius_km, max_radius_km, supply_radius_km,
            supply_high_min_drivers, supply_eta_range_width_s, favorite_max_eta_s, favorite_max_multiple,
            missed_offers_threshold, candidate_limit, quote_ttl_seconds
       FROM dispatch_settings WHERE city_code = $1`,
    [cityCode],
  );
  const row = result.rows[0];
  return row ? mapSettingsRow(row) : DEFAULT_SETTINGS;
}

/** Regras da 0064, dado do operador: quantos recebem a mesma corrida e quando cancelar demais vira pausa. Ainda fora do painel. */
export interface OfferPolicy {
  readonly batchSize: number;
  readonly cancelLimit: number;
  readonly cancelPauseMinutes: number;
}

const DEFAULT_OFFER_POLICY: OfferPolicy = { batchSize: 5, cancelLimit: 3, cancelPauseMinutes: 30 };

export async function findOfferPolicy(db: Queryable, cityCode: string): Promise<OfferPolicy> {
  const result = await db.query<{ offer_batch_size: number; driver_cancel_limit: number; driver_cancel_pause_minutes: number }>(
    `SELECT offer_batch_size, driver_cancel_limit, driver_cancel_pause_minutes FROM dispatch_settings WHERE city_code = $1`,
    [cityCode],
  );
  const row = result.rows[0];
  return row ? { batchSize: row.offer_batch_size, cancelLimit: row.driver_cancel_limit, cancelPauseMinutes: row.driver_cancel_pause_minutes } : DEFAULT_OFFER_POLICY;
}

/** Visão ADMIN (painel): a mesma linha, mais a chave e o que o painel precisa para concorrência otimista/auditoria. */
export interface DispatchSettingsAdminRow extends DispatchSettingsRow {
  readonly cityCode: string;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  readonly configVersion: string;
}

export async function findDispatchSettingsForAdmin(db: Queryable, cityCode: string): Promise<DispatchSettingsAdminRow | null> {
  const result = await db.query<DispatchSettingsSqlRow & { city_code: string; updated_at: string; updated_by: string | null; config_version: string }>(
    `SELECT offer_ttl_seconds, search_timeout_seconds, initial_radius_km, max_radius_km, supply_radius_km,
            supply_high_min_drivers, supply_eta_range_width_s, favorite_max_eta_s, favorite_max_multiple,
            missed_offers_threshold, candidate_limit, quote_ttl_seconds,
            city_code, updated_at, updated_by, config_version
       FROM dispatch_settings WHERE city_code = $1`,
    [cityCode],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { ...mapSettingsRow(row), cityCode: row.city_code, updatedAt: row.updated_at, updatedBy: row.updated_by, configVersion: row.config_version };
}

/** Mapa campo (camelCase do domínio) → coluna liberada pelo GRANT da 0039. Nunca `city_code`/`created_at`/`config_version`. */
const DISPATCH_SETTINGS_COLUMNS: Readonly<Record<keyof DispatchSettingsPatch, string>> = {
  offerTtlSeconds: 'offer_ttl_seconds',
  searchTimeoutSeconds: 'search_timeout_seconds',
  initialRadiusKm: 'initial_radius_km',
  maxRadiusKm: 'max_radius_km',
  supplyRadiusKm: 'supply_radius_km',
  supplyHighMinDrivers: 'supply_high_min_drivers',
  supplyEtaRangeWidthS: 'supply_eta_range_width_s',
  favoriteMaxEtaS: 'favorite_max_eta_s',
  favoriteMaxMultiple: 'favorite_max_multiple',
  missedOffersThreshold: 'missed_offers_threshold',
  candidateLimit: 'candidate_limit',
  quoteTtlSeconds: 'quote_ttl_seconds',
};

export type DispatchSettingsPatch = Partial<DispatchSettingsRow>;

export type UpdateDispatchSettingsOutcome =
  | { readonly kind: 'ok'; readonly row: DispatchSettingsAdminRow }
  | { readonly kind: 'not_found' }
  /** Nenhum campo no corpo (nada a fazer) — distinto de `not_found` para a rota não confundir os dois 404/400. */
  | { readonly kind: 'empty_patch' }
  /** `expectedConfigVersion` não bate com o que está gravado agora: outra aba salvou primeiro. */
  | { readonly kind: 'conflict' }
  /** CHECK recusou (ex.: interdependência `search_timeout_seconds >= offer_ttl_seconds`, 0027/0035). */
  | { readonly kind: 'rejected'; readonly constraint: string | null };

interface PgError { code?: string; constraint?: string }

/**
 * `UPDATE ... WHERE city_code = $1 [AND config_version = $N]` — SET dinâmico só com as colunas do GRANT
 * (nunca monta SQL com texto vindo do cliente: a lista de colunas é SEMPRE `DISPATCH_SETTINGS_COLUMNS`,
 * nunca uma chave arbitrária do corpo). Zero linhas afetadas por causa do `expectedConfigVersion` é
 * `conflict`; zero linhas porque a cidade não existe é `not_found` (uma leitura extra separa os dois).
 */
export async function updateDispatchSettingsForAdmin(
  db: Queryable,
  cityCode: string,
  patch: DispatchSettingsPatch,
  adminId: string,
  expectedConfigVersion?: bigint,
): Promise<UpdateDispatchSettingsOutcome> {
  const entries = Object.entries(patch) as [keyof DispatchSettingsPatch, number][];
  if (entries.length === 0) return { kind: 'empty_patch' };

  const setSql = entries.map(([field], i) => `${DISPATCH_SETTINGS_COLUMNS[field]} = $${i + 3}`).join(', ');
  const values: unknown[] = [cityCode, adminId, ...entries.map(([, v]) => v)];
  let sql = `UPDATE dispatch_settings SET ${setSql}, updated_by = $2 WHERE city_code = $1`;
  if (expectedConfigVersion !== undefined) {
    sql += ` AND config_version = $${values.length + 1}`;
    values.push(expectedConfigVersion);
  }

  let result;
  try {
    result = await db.query(sql, values);
  } catch (err) {
    const pg = typeof err === 'object' && err !== null ? (err as PgError) : {};
    if (pg.code === '23514') return { kind: 'rejected', constraint: pg.constraint ?? null };
    throw err;
  }
  if (result.rowCount === 0) {
    const exists = await findDispatchSettingsForAdmin(db, cityCode);
    if (!exists) return { kind: 'not_found' };
    return { kind: 'conflict' };
  }
  const row = await findDispatchSettingsForAdmin(db, cityCode);
  return { kind: 'ok', row: row! };
}

export async function listExcludedDriverIds(db: Queryable, tripId: string): Promise<readonly string[]> {
  const result = await db.query<{ driver_id: string }>(`SELECT driver_id FROM trip_dispatch_exclusions WHERE trip_id = $1`, [tripId]);
  return result.rows.map((row) => row.driver_id);
}

// ---------------------------------------------------------------------------------------------------------------------
// Candidatos (§3.2 passo 1, §3.3, §3.4)
// ---------------------------------------------------------------------------------------------------------------------

export interface CandidateRow {
  readonly driverId: string;
  readonly lat: number;
  readonly lng: number;
  readonly onlineSince: Date;
}

/**
 * `MODIFIER` (`motorista_mulher`, `pet`) exige linha `active` em `driver_category_eligibility` (§3.4) — é a
 * única parte do filtro condicionada pela categoria pedida.
 *
 * **Lacuna conhecida (registrada no handoff para Cronos/Atlas):** o §3.4 do plano descreve "Conforto só com
 * marcação manual do admin" em `driver_category_eligibility`, mas o gatilho da 0028
 * (`driver_category_eligibility_guard`) só aceita categoria `modifier` naquela tabela — hoje não existe
 * NENHUMA coluna em `vehicles`/`drivers` para marcar um veículo Conforto, nem o gatilho aceitaria a linha
 * mesmo que existisse. Até a Cronos resolver isso (coluna nova ou tabela), `base_tier` (`vuumbora` E
 * `conforto`) é elegível automaticamente aqui (qualquer motorista `approved` com veículo `active`) — dívida
 * CONSCIENTE, documentada, não um esquecimento.
 */
const MODIFIER_CATEGORIES: ReadonlySet<string> = new Set(['motorista_mulher', 'pet']);

/** Caixa delimitadora em graus a partir de um raio em km (N7: sem PostGIS, aproximação suficiente para Natal). */
function boundingBoxDegrees(lat: number, lng: number, radiusKm: number): { minLat: number; maxLat: number; minLng: number; maxLng: number } {
  const dLat = radiusKm / 111;
  const dLng = radiusKm / (111 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

/** Haversine em SQL (N7: sem PostGIS) — mesma fórmula de `domain/geo-search.ts#haversineM`, em metros. */
const HAVERSINE_SQL = `
  6371000 * 2 * asin(sqrt(
    power(sin(radians(p.lat - $1) / 2), 2)
    + cos(radians($1)) * cos(radians(p.lat)) * power(sin(radians(p.lng - $2) / 2), 2)
  ))
`;

export interface FindCandidatesInput {
  readonly tripId: string;
  readonly categorySlug: string;
  readonly originLat: number;
  readonly originLng: number;
  readonly radiusKm: number;
  readonly excludeDriverIds: readonly string[];
  readonly limit: number;
  /** Só o mapa de carros próximos: quem está com uma oferta na mão continua na rua. O despacho nunca liga isto. */
  readonly includeWithPendingOffer?: boolean;
}

/**
 * Motoristas candidatos (§3.2 passo 1): online, posição com `fix_at` há menos de 30 s, `approved` com
 * veículo `active`, sem oferta pendente, sem corrida ativa (I2/I3 já impediriam no INSERT — filtrar aqui
 * evita gastar uma chamada de Matrix com quem não pode receber a oferta), fora da exclusão desta corrida,
 * elegível à categoria, dentro da caixa. Os 10 mais próximos em linha reta (a Matrix refina o passo 2).
 */
export async function findCandidates(db: Queryable, input: FindCandidatesInput): Promise<readonly CandidateRow[]> {
  const box = boundingBoxDegrees(input.originLat, input.originLng, input.radiusKm);
  const requiresEligibility = MODIFIER_CATEGORIES.has(input.categorySlug);
  const result = await db.query<{ driver_id: string; lat: number; lng: number; online_since: Date }>(
    `SELECT d.account_id AS driver_id, p.lat, p.lng, s.updated_at AS online_since
       FROM driver_online_state s
       JOIN driver_presence p ON p.driver_id = s.driver_id
       JOIN drivers d ON d.account_id = s.driver_id
      WHERE s.online = TRUE
        AND p.fix_at > now() - interval '30 seconds'
        AND p.lat BETWEEN $3 AND $4 AND p.lng BETWEEN $5 AND $6
        AND d.status = 'approved'
        AND EXISTS (SELECT 1 FROM vehicles v WHERE v.driver_id = d.account_id AND v.status = 'active')
        AND ($12::boolean OR NOT EXISTS (SELECT 1 FROM trip_offers o WHERE o.driver_id = d.account_id AND o.status = 'pending'))
        AND NOT EXISTS (
              SELECT 1 FROM trips t2
               WHERE t2.driver_id = d.account_id AND t2.status IN ('driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'))
        AND d.account_id <> ALL($7::uuid[])
        AND NOT EXISTS (SELECT 1 FROM trip_dispatch_exclusions x WHERE x.trip_id = $8 AND x.driver_id = d.account_id)
        AND ($9::boolean = FALSE OR EXISTS (
              SELECT 1 FROM driver_category_eligibility e WHERE e.driver_id = d.account_id AND e.category_slug = $10 AND e.status = 'active'))
      ORDER BY ${HAVERSINE_SQL} ASC
      LIMIT $11`,
    [
      input.originLat, input.originLng,
      box.minLat, box.maxLat, box.minLng, box.maxLng,
      input.excludeDriverIds,
      input.tripId,
      requiresEligibility,
      input.categorySlug,
      input.limit,
      input.includeWithPendingOffer ?? false,
    ],
  );
  return result.rows.map((row) => ({ driverId: row.driver_id, lat: row.lat, lng: row.lng, onlineSince: row.online_since }));
}

export interface FindFavoriteCandidateInput {
  readonly tripId: string;
  readonly passengerId: string;
  readonly categorySlug: string;
  readonly excludeDriverIds: readonly string[];
}

/**
 * O favorito do passageiro, SE ele passa pelo mesmo filtro de `findCandidates` MAIS `accepts_favorite`
 * (§3.3) — `null` se não há favorito, ou se ele não qualifica agora (custo zero, segue a fila normal). O
 * teto de tempo até o embarque (≤ 10 min, ≤ 2× o do mais próximo) é decidido por quem chama, com a MESMA
 * estimativa (Matrix/haversine) usada para o resto da fila — não aqui, que é só leitura de candidato.
 */
export async function findFavoriteCandidate(db: Queryable, input: FindFavoriteCandidateInput): Promise<CandidateRow | null> {
  const requiresEligibility = MODIFIER_CATEGORIES.has(input.categorySlug);
  const result = await db.query<{ driver_id: string; lat: number; lng: number; online_since: Date }>(
    `SELECT d.account_id AS driver_id, p.lat, p.lng, s.updated_at AS online_since
       FROM passenger_favorite_drivers f
       JOIN driver_online_state s ON s.driver_id = f.driver_id
       JOIN driver_presence p ON p.driver_id = s.driver_id
       JOIN drivers d ON d.account_id = s.driver_id
       -- LEFT (nunca JOIN): a linha de driver_preferences nasce sob demanda (GET/PUT, fatia C11) — um
       -- motorista que nunca abriu a tela de preferências não tem linha ainda, e o padrão seguro do
       -- próprio contrato (packages/api-client/src/driver/types.ts, DriverPreferences) é acceptsFavorite
       -- = true (§3.3: 'nasce TRUE'). Com JOIN comum, TODO motorista sem linha sumiria da janela do
       -- favorito — achado real ao testar (nenhum motorista de teste tinha a linha).
       LEFT JOIN driver_preferences pr ON pr.driver_id = d.account_id
      WHERE f.passenger_id = $1
        AND s.online = TRUE
        AND p.fix_at > now() - interval '30 seconds'
        AND COALESCE(pr.accepts_favorite, TRUE) = TRUE
        AND d.status = 'approved'
        AND EXISTS (SELECT 1 FROM vehicles v WHERE v.driver_id = d.account_id AND v.status = 'active')
        AND NOT EXISTS (SELECT 1 FROM trip_offers o WHERE o.driver_id = d.account_id AND o.status = 'pending')
        AND NOT EXISTS (
              SELECT 1 FROM trips t2
               WHERE t2.driver_id = d.account_id AND t2.status IN ('driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'))
        AND NOT EXISTS (SELECT 1 FROM trip_dispatch_exclusions x WHERE x.trip_id = $2 AND x.driver_id = d.account_id)
        AND ($3::boolean = FALSE OR EXISTS (
              SELECT 1 FROM driver_category_eligibility e WHERE e.driver_id = d.account_id AND e.category_slug = $4 AND e.status = 'active'))
      LIMIT 1`,
    [input.passengerId, input.tripId, requiresEligibility, input.categorySlug],
  );
  const row = result.rows[0];
  // `excludeDriverIds` é conferido em JS (lista curta, raramente > 1 dígito) — evita mais um parâmetro posicional.
  if (!row || input.excludeDriverIds.includes(row.driver_id)) return null;
  return { driverId: row.driver_id, lat: row.lat, lng: row.lng, onlineSince: row.online_since };
}

// ---------------------------------------------------------------------------------------------------------------------
// Ofertas (§2.2, §3, trip_offers da 0027)
// ---------------------------------------------------------------------------------------------------------------------

function mapOfferRow(row: {
  id: string; trip_id: string; driver_id: string; status: TripOfferStatus; is_favorite: boolean;
  decline_reason: string | null; revoked_reason: 'cancelled' | 'expired' | 'taken' | null; created_at: Date; expires_at: Date; responded_at: Date | null;
}): TripOfferRow {
  return {
    id: row.id, tripId: row.trip_id, driverId: row.driver_id, status: row.status, isFavorite: row.is_favorite,
    declineReason: row.decline_reason, revokedReason: row.revoked_reason, createdAt: row.created_at, expiresAt: row.expires_at, respondedAt: row.responded_at,
  };
}

const OFFER_COLUMNS = 'id, trip_id, driver_id, status, is_favorite, decline_reason, revoked_reason, created_at, expires_at, responded_at';

export type InsertOfferResult = { readonly kind: 'ok'; readonly offer: TripOfferRow } | { readonly kind: 'conflict' };

/**
 * I2 (§3.1) protege o `INSERT`: se o motorista já tem oferta pendente (outra corrida escolheu-o primeiro), o
 * `unique_violation` (23505) vira `{kind:'conflict'}` — quem chama segue sem ele, sem derrubar o trabalho. SAVEPOINT em volta (mesma lição da C4, bug 1): sem
 * ele, o 23505 esperado deixaria a transação ABORTADA para o resto do `dispatch-job`.
 */
export async function insertOffer(client: PoolClient, input: { readonly tripId: string; readonly driverId: string; readonly isFavorite: boolean; readonly ttlSeconds: number }): Promise<InsertOfferResult> {
  await client.query('SAVEPOINT insert_offer');
  try {
    const result = await client.query(
      `INSERT INTO trip_offers (trip_id, driver_id, is_favorite, expires_at) VALUES ($1, $2, $3, now() + ($4::double precision * interval '1 second'))
       RETURNING ${OFFER_COLUMNS}`,
      [input.tripId, input.driverId, input.isFavorite, input.ttlSeconds],
    );
    await client.query('RELEASE SAVEPOINT insert_offer');
    return { kind: 'ok', offer: mapOfferRow(result.rows[0] as never) };
  } catch (err) {
    await client.query('ROLLBACK TO SAVEPOINT insert_offer');
    const pg = err as { readonly code?: string };
    if (pg.code === '23505') return { kind: 'conflict' };
    throw err;
  }
}

export async function findOfferById(db: Queryable, offerId: string): Promise<TripOfferRow | null> {
  const result = await db.query(`SELECT ${OFFER_COLUMNS} FROM trip_offers WHERE id = $1`, [offerId]);
  return result.rows[0] ? mapOfferRow(result.rows[0] as never) : null;
}

export async function lockOfferById(client: PoolClient, offerId: string): Promise<TripOfferRow | null> {
  const result = await client.query(`SELECT ${OFFER_COLUMNS} FROM trip_offers WHERE id = $1 FOR UPDATE`, [offerId]);
  return result.rows[0] ? mapOfferRow(result.rows[0] as never) : null;
}

export async function findPendingOfferForDriver(db: Queryable, driverId: string): Promise<TripOfferRow | null> {
  const result = await db.query(`SELECT ${OFFER_COLUMNS} FROM trip_offers WHERE driver_id = $1 AND status = 'pending'`, [driverId]);
  return result.rows[0] ? mapOfferRow(result.rows[0] as never) : null;
}

/**
 * Encerra a rodada de `anchorOfferId`: toda oferta ainda pendente da corrida que vence até o mesmo instante dela. O prazo é
 * comparado DENTRO do banco: passar por `Date` corta os microssegundos e nenhuma oferta casaria. Na ordem do motorista.
 */
export async function expirePendingOffers(client: PoolClient, tripId: string, anchorOfferId: string): Promise<readonly string[]> {
  const result = await client.query<{ driver_id: string }>(
    `UPDATE trip_offers SET status = 'expired' WHERE trip_id = $1 AND status = 'pending'
        AND expires_at <= (SELECT a.expires_at FROM trip_offers a WHERE a.id = $2) RETURNING driver_id`,
    [tripId, anchorOfferId],
  );
  return result.rows.map((row) => row.driver_id).sort();
}

/** `0` linhas = já não estava `pending` (outro caminho resolveu primeiro) — idempotente, quem chama decide o que fazer. */
export async function markOfferAccepted(client: PoolClient, offerId: string, driverId: string): Promise<boolean> {
  const result = await client.query(
    `UPDATE trip_offers SET status = 'accepted' WHERE id = $1 AND driver_id = $2 AND status = 'pending' AND expires_at > clock_timestamp()`,
    [offerId, driverId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function markOfferDeclined(client: PoolClient, offerId: string, driverId: string, reason: string | null): Promise<boolean> {
  const result = await client.query(
    `UPDATE trip_offers SET status = 'declined', decline_reason = $3 WHERE id = $1 AND driver_id = $2 AND status = 'pending'`,
    [offerId, driverId, reason],
  );
  return (result.rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Disponibilidade e presença (§5, §9, N12, N20 — migração 0028)
// ---------------------------------------------------------------------------------------------------------------------

export async function hasPendingOfferForDriver(db: Queryable, driverId: string): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM trip_offers WHERE driver_id = $1 AND status = 'pending'`, [driverId]);
  return (result.rowCount ?? 0) > 0;
}

/** §3.2 passo 4: "se já tem oferta pendente, sai sem fazer nada" — lido de `trip_offers`, não de `trips.current_offer_id`. */
export async function hasPendingOfferForTrip(db: Queryable, tripId: string): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM trip_offers WHERE trip_id = $1 AND status = 'pending' LIMIT 1`, [tripId]);
  return (result.rowCount ?? 0) > 0;
}

export async function findFavoriteDriverId(db: Queryable, passengerId: string): Promise<string | null> {
  const result = await db.query<{ driver_id: string }>(`SELECT driver_id FROM passenger_favorite_drivers WHERE passenger_id = $1`, [passengerId]);
  return result.rows[0]?.driver_id ?? null;
}

/** Quando a busca ATUAL começou (pode ter sido refeita: devolução do motorista reabre uma janela nova, §7) — usado para o raio crescente (§3.2 passo 1). `null` = quem chama cai para `requestedAt` (aproximação aceita: ver nota do handoff). */
export async function findSearchStartedAt(db: Queryable, tripId: string): Promise<Date | null> {
  const result = await db.query<{ search_started_at: Date | null }>(`SELECT search_started_at FROM trips WHERE id = $1`, [tripId]);
  return result.rows[0]?.search_started_at ?? null;
}

export interface DriverOnlineStateRow {
  readonly online: boolean;
  readonly consecutiveMissedOffers: number;
  readonly offlineReason: OfflineReason | null;
  /** Pausa por cancelamentos ainda valendo; `null` = nenhuma. */
  readonly pausedUntil: Date | null;
}

export type OfflineReason = 'missed_offers' | 'document_expired' | 'suspended' | 'under_review' | 'cancel_limit' | 'selfie_required';

/**
 * `online=TRUE` confia em quem chama já ter conferido `driver_availability_blockers()` (mesma checagem de
 * `services/driver-onboarding-service.ts#setAvailability`) — o gatilho da 0028 confere de novo (defesa em
 * profundidade), mas aqui não tentamos distinguir QUAL bloqueio pela mensagem do erro: quem chama decide
 * ANTES, e se um bug chegasse a violar isso mesmo assim, o `23514` sobe como erro interno (503), nunca como
 * corrida silenciosamente deixada online.
 */
export async function upsertDriverOnlineState(client: PoolClient, driverId: string, online: boolean): Promise<DriverOnlineStateRow> {
  const result = await client.query<{ online: boolean; consecutive_missed_offers: number; offline_reason: OfflineReason | null; paused_until: Date | null }>(
    `INSERT INTO driver_online_state (driver_id, online) VALUES ($1, $2)
     ON CONFLICT (driver_id) DO UPDATE SET online = EXCLUDED.online, offline_reason = CASE WHEN EXCLUDED.online THEN NULL ELSE driver_online_state.offline_reason END
     RETURNING online, consecutive_missed_offers, offline_reason, paused_until`,
    [driverId, online],
  );
  const row = result.rows[0]!;
  return { online: row.online, consecutiveMissedOffers: row.consecutive_missed_offers, offlineReason: row.offline_reason, pausedUntil: row.paused_until };
}

/** O estado persistido, só leitura; `null` = nunca ligou. */
export async function findDriverOnlineState(db: Queryable, driverId: string): Promise<Pick<DriverOnlineStateRow, 'online' | 'offlineReason' | 'pausedUntil'> | null> {
  const result = await db.query<{ online: boolean; offline_reason: OfflineReason | null; paused_until: Date | null }>(
    `SELECT online, offline_reason, CASE WHEN paused_until > now() THEN paused_until END AS paused_until FROM driver_online_state WHERE driver_id = $1`,
    [driverId],
  );
  const row = result.rows[0];
  return row ? { online: row.online, offlineReason: row.offline_reason, pausedUntil: row.paused_until } : null;
}

/** Posição "agora" do motorista (§5) — usada para exibir distância/ETA até o embarque numa oferta já existente (resposta de `accept`/`current()`), sem gastar outra chamada à Matrix (`haversineEstimate` já basta para exibição). */
export async function findDriverPresence(db: Queryable, driverId: string): Promise<{ readonly lat: number; readonly lng: number; readonly accuracyM: number | null } | null> {
  const result = await db.query<{ lat: number; lng: number; accuracy_m: number | null }>(`SELECT lat, lng, accuracy_m FROM driver_presence WHERE driver_id = $1`, [driverId]);
  const row = result.rows[0];
  return row ? { lat: row.lat, lng: row.lng, accuracyM: row.accuracy_m } : null;
}

export interface LocationFixInput {
  readonly lat: number;
  readonly lng: number;
  readonly heading: number | null;
  readonly accuracyM: number | null;
  readonly mocked: boolean;
  readonly at: Date;
}

/** "Agora" do motorista (§5) — chamado ao ligar (`PUT /v1/driver/availability`) e a cada lote de posição. */
export async function upsertDriverPresence(client: PoolClient, driverId: string, fix: LocationFixInput): Promise<void> {
  await client.query(
    `INSERT INTO driver_presence (driver_id, lat, lng, heading, accuracy_m, mocked, fix_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (driver_id) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, heading = EXCLUDED.heading,
       accuracy_m = EXCLUDED.accuracy_m, mocked = EXCLUDED.mocked, fix_at = EXCLUDED.fix_at, received_at = now()
     WHERE driver_presence.fix_at <= EXCLUDED.fix_at`,
    [driverId, fix.lat, fix.lng, fix.heading, fix.accuracyM, fix.mocked, fix.at],
  );
}

/**
 * A trilha DURÁVEL da corrida (§5: "um ponto a cada >= 10s pelo `at`"; dedup por `(driver_id, at)`). Pontos
 * fora da janela aceita (gatilho `trip_location_points_guard`, 0028) são DESCARTADOS em silêncio — um lote
 * de GPS maltratado não pode derrubar o lote inteiro, nem contar como erro do app.
 */
export async function insertTripLocationPoints(client: PoolClient, tripId: string, driverId: string, fixes: readonly LocationFixInput[]): Promise<number> {
  let inserted = 0;
  for (const fix of fixes) {
    try {
      await client.query('SAVEPOINT insert_location_point');
      const result = await client.query(
        `INSERT INTO trip_location_points (trip_id, driver_id, lat, lng, heading, accuracy_m, mocked, at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (driver_id, at) DO NOTHING`,
        [tripId, driverId, fix.lat, fix.lng, fix.heading, fix.accuracyM, fix.mocked, fix.at],
      );
      await client.query('RELEASE SAVEPOINT insert_location_point');
      inserted += result.rowCount ?? 0;
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT insert_location_point');
      const pg = err as { readonly code?: string };
      if (pg.code !== '22007') throw err; // só engole "fora da janela aceita"; qualquer outro erro sobe
    }
  }
  return inserted;
}

/** A corrida NÃO terminal atribuída a este motorista agora, ou `null` — para decidir se o lote grava trilha também. */
export async function findActiveTripIdForDriver(db: Queryable, driverId: string): Promise<string | null> {
  const result = await db.query<{ id: string }>(
    `SELECT id FROM trips WHERE driver_id = $1 AND status IN ('driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress') LIMIT 1`,
    [driverId],
  );
  return result.rows[0]?.id ?? null;
}

/**
 * N20: duas ofertas perdidas SEGUIDAS tiram o motorista do ar. `forcedOffline` avisa quem chama (job de
 * `expire_offer`) para publicar `driver.availability` quando o tempo real (C6) estiver no ar.
 */
export async function incrementMissedOffersAndMaybeForceOffline(client: PoolClient, driverId: string, threshold: number): Promise<{ readonly consecutiveMissedOffers: number; readonly forcedOffline: boolean }> {
  const result = await client.query<{ consecutive_missed_offers: number; online: boolean }>(
    `UPDATE driver_online_state SET consecutive_missed_offers = consecutive_missed_offers + 1 WHERE driver_id = $1 RETURNING consecutive_missed_offers, online`,
    [driverId],
  );
  const row = result.rows[0];
  if (!row) return { consecutiveMissedOffers: 0, forcedOffline: false };
  if (row.online && row.consecutive_missed_offers >= threshold) {
    await client.query(`UPDATE driver_online_state SET online = FALSE, offline_reason = 'missed_offers' WHERE driver_id = $1`, [driverId]);
    return { consecutiveMissedOffers: row.consecutive_missed_offers, forcedOffline: true };
  }
  return { consecutiveMissedOffers: row.consecutive_missed_offers, forcedOffline: false };
}

/**
 * Conta os cancelamentos depois do aceite no dia de Natal e, ao chegar no limite, tira o motorista do ar até a pausa acabar.
 * Chamar na MESMA transação do cancelamento, depois do `trip_events` dele. Passageiro ausente não conta: o motorista foi e
 * esperou. Do limite em diante, cada novo cancelamento do dia pausa de novo.
 */
export async function pauseDriverOnCancelLimit(client: PoolClient, driverId: string, policy: OfferPolicy): Promise<boolean> {
  const counted = await client.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM trip_events
      WHERE actor_type = 'driver' AND actor_id = $1 AND to_status IN ('searching_driver', 'cancelled')
        AND reason IS DISTINCT FROM 'passenger_no_show'
        AND created_at >= date_trunc('day', now() AT TIME ZONE '${BUSINESS_TIME_ZONE}') AT TIME ZONE '${BUSINESS_TIME_ZONE}'`,
    [driverId],
  );
  if ((counted.rows[0]?.total ?? 0) < policy.cancelLimit) return false;
  await client.query(
    `UPDATE driver_online_state SET online = FALSE, offline_reason = 'cancel_limit', paused_until = now() + make_interval(mins => $2) WHERE driver_id = $1`,
    [driverId, policy.cancelPauseMinutes],
  );
  return true;
}

/** O motorista respondeu a tempo (aceitou ou recusou): a sequência de "perdidas" zera. */
export async function resetMissedOffers(client: PoolClient, driverId: string): Promise<void> {
  await client.query(`UPDATE driver_online_state SET consecutive_missed_offers = 0 WHERE driver_id = $1 AND consecutive_missed_offers <> 0`, [driverId]);
}

export { MODIFIER_CATEGORIES };
