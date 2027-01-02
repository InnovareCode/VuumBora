/**
 * Lógica de negócio da corrida do PASSAGEIRO (M5, fatia C4 — `docs/plano-m5.md` §2, §9, N17).
 *
 * Camadas: rota (`passenger-route.ts`, validação de forma) → este serviço (regra + transação) →
 * `repository.ts` (SQL). Nenhuma consulta SQL aqui fora das funções do repositório.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import { cancelTrip as decideCancel, isPickupCodeVisible } from '@vuumbora/domain';
import { decodeCursor, encodeCursor } from '../domain/pagination.js';
import { IdempotencyKeyReusedError, withIdempotency } from './idempotency.js';
import { toPassengerCurrentTrip, toPassengerHistoryEntry, toPassengerSnapshot, type PassengerCurrentTripDto, type PassengerTripHistoryEntryDto, type PassengerTripSnapshotDto } from './mapping.js';
import { findPickupCode, insertPickupCode } from './pickup-code-repository.js';
import { notifyDriverRideCancelled } from '../services/push-notification-service.js';
import {
  applyTripTransition,
  findDriverSummaryForTripVehicle,
  findQuoteForTripRequest,
  findQuoteRouteAndPrice,
  getCurrentTripForPassenger,
  getTripById,
  historyForPassenger,
  insertTrip,
  insertTripEvent,
  isCategoryEnabled,
  searchTimeoutSecondsForCity,
  TERMINAL_STATUSES,
} from './repository.js';
import { enqueueJob } from '../jobs/index.js';
import { GEO_CITY_CODE } from '../services/geo-service.js';
import type { TripStatus } from './types.js';

interface PgError { readonly code?: string; readonly constraint?: string }

export interface PassengerTripServiceDeps {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
  /** N17 (`lib/homologation-flags.ts`): fora da homologação, `request` nunca chega a abrir transação. */
  readonly allowUnbilledTrips: boolean;
}

export interface RequestTripInput {
  readonly quoteId: string;
  readonly paymentMethodId: string;
  readonly preferFavorite?: boolean | undefined;
}

export type RequestTripOutcome =
  | { readonly kind: 'ok'; readonly tripId: string; readonly status: TripStatus }
  | { readonly kind: 'validation'; readonly fields: Readonly<Record<string, string>> }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'quote_expired' }
  | { readonly kind: 'category_unavailable' }
  | { readonly kind: 'active_trip_exists' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'trips_not_available' }
  | { readonly kind: 'unavailable' };

/** Resposta cacheada pela idempotência — forma estável, independe do `kind` de erro (guardada como JSON). */
interface CachedBody {
  readonly kind: string;
  readonly tripId?: string;
  readonly status?: TripStatus;
}

export async function requestTrip(deps: PassengerTripServiceDeps, accountId: string, input: RequestTripInput, idempotencyKey: string): Promise<RequestTripOutcome> {
  if (!deps.allowUnbilledTrips) return { kind: 'trips_not_available' };
  if (input.paymentMethodId !== 'test') {
    return { kind: 'validation', fields: { paymentMethodId: 'No ambiente de testes, só o método de pagamento de teste está disponível.' } };
  }

  const client = await deps.pool.connect();
  try {
    await client.query('BEGIN');
    const outcome = await withIdempotency<CachedBody>(
      client,
      { accountId, route: 'POST /v1/trips', idempotencyKey, requestBody: input },
      async () => {
        const quote = await findQuoteForTripRequest(client, input.quoteId, accountId);
        if (!quote) return { status: 404, body: { kind: 'not_found' } };
        if (quote.expired) return { status: 409, body: { kind: 'quote_expired' } };
        if (!(await isCategoryEnabled(client, quote.categorySlug))) return { status: 409, body: { kind: 'category_unavailable' } };
        // I-1 (auditoria do Órion): `allowUnbilledTrips` (N17) e `ALLOW_TEST_FARES` (N8, decide se `quote.isTest`
        // pode ser true) são flags INDEPENDENTES — erro humano de configuração pode ligar uma e não a outra. Sem
        // esta checagem, um ambiente assim deixaria o passageiro consumir uma cotação REAL pelo fluxo sem cobrança:
        // corrida completa, motorista esperando o valor real, nunca cobrado. O dado já estava em `quote.isTest`
        // (buscado e nunca checado) — custo zero.
        if (!quote.isTest) return { status: 503, body: { kind: 'trips_not_available' } };

        // SAVEPOINT (§3.2 do plano: "desfaz até o SAVEPOINT"): um 23505 esperado (I4/uso único da cotação) deixaria a
        // transação ABORTADA para qualquer comando seguinte (inclusive a gravação da idempotência, abaixo) se não
        // fosse desfeito até aqui — sem o SAVEPOINT, o conflito esperado vazava como 503 `unavailable` em vez do
        // 409 certo (medido: foi exatamente o que aconteceu antes desta correção).
        let tripId: string;
        await client.query('SAVEPOINT insert_trip');
        try {
          const trip = await insertTrip(client, {
            passengerId: accountId,
            categorySlug: quote.categorySlug,
            fareQuoteId: quote.id,
            preferFavorite: input.preferFavorite ?? false,
            billingMode: 'unbilled',
            origin: { label: quote.origin.label, address: quote.origin.label, lat: quote.origin.lat, lng: quote.origin.lng, neighborhood: quote.origin.neighborhood },
            destination: { label: quote.destination.label, address: quote.destination.label, lat: quote.destination.lat, lng: quote.destination.lng, neighborhood: quote.destination.neighborhood },
          });
          await client.query('RELEASE SAVEPOINT insert_trip');
          tripId = trip.id;
        } catch (err) {
          await client.query('ROLLBACK TO SAVEPOINT insert_trip');
          const pg = err as PgError;
          if (pg.code === '23505' && pg.constraint === 'trips_one_active_per_passenger') return { status: 409, body: { kind: 'active_trip_exists' } };
          if (pg.code === '23505' && pg.constraint === 'trips_fare_quote_key') return { status: 409, body: { kind: 'quote_expired' } };
          throw err;
        }

        await insertTripEvent(client, { tripId, fromStatus: null, toStatus: 'requested', actorType: 'passenger', actorId: accountId, idempotencyKey });
        await insertPickupCode(client, tripId);

        // Sem Pix no M5 (§2.1): a busca começa na hora, na MESMA transação do pedido.
        const searching = await applyTripTransition(client, { tripId, from: ['requested'], to: 'searching_driver', set: { search_started_at: new Date().toISOString() } });
        if (!searching) throw new Error(`trip ${tripId}: transição requested->searching_driver falhou logo após o INSERT (inesperado)`);
        await insertTripEvent(client, { tripId, fromStatus: 'requested', toStatus: 'searching_driver', actorType: 'system', actorId: null });

        // C5 (despacho) registra os handlers destes dois trabalhos — até lá eles ficam pendentes (reentregues, depois
        // `failed` nas tentativas, sem efeito observável para quem usa a API: ver `jobs/registry.ts`).
        await enqueueJob(client, { kind: 'dispatch', tripId });
        const searchTimeoutSeconds = await searchTimeoutSecondsForCity(client, GEO_CITY_CODE);
        await enqueueJob(client, { kind: 'search_timeout', tripId, runAt: new Date(Date.now() + searchTimeoutSeconds * 1000) });

        return { status: 200, body: { kind: 'ok', tripId, status: 'searching_driver' } };
      },
    );
    await client.query('COMMIT');
    if (outcome.body.kind === 'ok') return { kind: 'ok', tripId: outcome.body.tripId!, status: outcome.body.status! };
    return outcome.body as RequestTripOutcome;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof IdempotencyKeyReusedError) return { kind: 'idempotency_key_reused' };
    deps.log.error({ event: 'trip_request_failed_internal', message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}

async function loadDriverSummary(pool: Pool, driverId: string | null, vehicleId: string | null) {
  if (!driverId || !vehicleId) return null;
  return findDriverSummaryForTripVehicle(pool, driverId, vehicleId);
}

export type StatusOutcome = { readonly kind: 'ok'; readonly snapshot: PassengerTripSnapshotDto } | { readonly kind: 'not_found' };

export async function getPassengerTripStatus(pool: Pool, accountId: string, tripId: string): Promise<StatusOutcome> {
  const trip = await getTripById(pool, tripId);
  if (!trip || trip.passengerId !== accountId) return { kind: 'not_found' };
  const driver = await loadDriverSummary(pool, trip.driverId, trip.vehicleId);
  const pickupCode = isPickupCodeVisible(trip.status) ? await findPickupCode(pool, tripId).catch(() => null) : null;
  return { kind: 'ok', snapshot: toPassengerSnapshot(trip, driver, pickupCode) };
}

export async function getCurrentPassengerTrip(pool: Pool, accountId: string): Promise<PassengerCurrentTripDto | null> {
  const trip = await getCurrentTripForPassenger(pool, accountId);
  if (!trip) return null;
  const driver = await loadDriverSummary(pool, trip.driverId, trip.vehicleId);
  const pickupCode = isPickupCodeVisible(trip.status) ? await findPickupCode(pool, trip.id).catch(() => null) : null;
  const quote = await findQuoteRouteAndPrice(pool, trip.fareQuoteId);
  return toPassengerCurrentTrip(trip, driver, pickupCode, quote?.durationS);
}

export type CancelReason = 'change_of_plans' | 'driver_too_far' | 'found_another_way' | 'other';

export type CancelOutcome =
  | { readonly kind: 'ok'; readonly status: TripStatus }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'invalid_transition' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'unavailable' };

export async function cancelPassengerTrip(deps: PassengerTripServiceDeps, accountId: string, tripId: string, reason: CancelReason | undefined, idempotencyKey: string): Promise<CancelOutcome> {
  const client = await deps.pool.connect();
  // M5 C13 (push remoto): só fica preenchido quando o CORPO rodou de verdade (não num replay idempotente)
  // E havia motorista atribuído (senão ninguém para avisar).
  let freshAssignedDriverId: string | undefined;
  try {
    await client.query('BEGIN');
    const outcome = await withIdempotency<{ kind: string; status?: TripStatus }>(
      client,
      { accountId, route: 'POST /v1/trips/:id/cancel', idempotencyKey, requestBody: { tripId, reason } },
      async () => {
        const existing = await getTripById(client, tripId);
        if (!existing || existing.passengerId !== accountId) return { status: 404, body: { kind: 'not_found' } };

        const decision = decideCancel(existing.status, 'passenger');
        if (!decision.ok) return { status: 409, body: { kind: 'invalid_transition' } };

        const updated = await applyTripTransition(client, {
          tripId,
          from: [existing.status],
          to: 'cancelled',
          set: { cancelled_at: new Date().toISOString(), cancelled_by: 'passenger', cancellation_reason: reason ?? null },
        });
        if (!updated) return { status: 409, body: { kind: 'invalid_transition' } };
        await insertTripEvent(client, { tripId, fromStatus: existing.status, toStatus: 'cancelled', actorType: 'passenger', actorId: accountId, reason: reason ?? null, idempotencyKey });
        if (existing.driverId) freshAssignedDriverId = existing.driverId;
        return { status: 200, body: { kind: 'ok', status: 'cancelled' as TripStatus } };
      },
    );
    await client.query('COMMIT');
    if (freshAssignedDriverId) notifyDriverRideCancelled(freshAssignedDriverId, tripId, deps.log);
    return outcome.body as CancelOutcome;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof IdempotencyKeyReusedError) return { kind: 'idempotency_key_reused' };
    deps.log.error({ event: 'trip_cancel_failed_internal', message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}

export interface HistoryInput {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

export type HistoryOutcome =
  | { readonly kind: 'ok'; readonly items: readonly PassengerTripHistoryEntryDto[]; readonly nextCursor?: string }
  | { readonly kind: 'validation'; readonly fields: Readonly<Record<string, string>> };

const MAX_HISTORY_LIMIT = 50;
const DEFAULT_HISTORY_LIMIT = 20;

export async function getPassengerTripHistory(pool: Pool, accountId: string, input: HistoryInput): Promise<HistoryOutcome> {
  const limit = Math.min(input.limit && input.limit > 0 ? input.limit : DEFAULT_HISTORY_LIMIT, MAX_HISTORY_LIMIT);
  const from = input.from ? new Date(input.from) : undefined;
  const to = input.to ? new Date(input.to) : undefined;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) return { kind: 'validation', fields: { from: 'Data inválida.' } };
  if (from && to && from.getTime() > to.getTime()) return { kind: 'validation', fields: { from: '"from" não pode ser depois de "to".' } };
  const cursor = input.cursor ? decodeCursor(input.cursor) : null;
  if (input.cursor && !cursor) return { kind: 'validation', fields: { cursor: 'Cursor inválido.' } };

  const page = await historyForPassenger(pool, accountId, { cursor, limit, from, to });
  const items = await Promise.all(
    page.rows.map(async (row) => {
      const trip = (await getTripById(pool, row.id))!;
      const driver = await loadDriverSummary(pool, trip.driverId, trip.vehicleId);
      const quote = await findQuoteRouteAndPrice(pool, trip.fareQuoteId);
      return toPassengerHistoryEntry(trip, driver, { distanceM: quote?.distanceM ?? 0, durationS: quote?.durationS ?? 0 });
    }),
  );
  return { kind: 'ok', items, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) };
}

export type ReceiptOutcome =
  | { readonly kind: 'ok'; readonly entry: PassengerTripHistoryEntryDto }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_completed' };

/**
 * `GET /v1/trips/:id/receipt`: o MESMO item que apareceria no histórico (`toPassengerHistoryEntry`),
 * para uma corrida só — rota SEPARADA de `GET /v1/trips/:id` de propósito (achado do dono, 02/12/2026):
 * aquela é consultada em laço durante a corrida (polling de status) e não deve carregar endereço e
 * preço a cada chamada; esta é um pedido único, sob demanda, de quem já terminou a corrida.
 *
 * Dono errado e corrida inexistente dão a MESMA resposta (`not_found`, mesmo padrão de
 * `getPassengerTripStatus`) — nunca vaza a existência de uma corrida de outra conta. Corrida própria
 * mas ainda não terminal é `not_completed` (vocabulário já usado em `rate()`/`rateConflict`, não é
 * `not_found`: o passageiro sabe que a corrida existe, só ainda não tem comprovante dela).
 */
export async function getPassengerTripReceipt(pool: Pool, accountId: string, tripId: string): Promise<ReceiptOutcome> {
  const trip = await getTripById(pool, tripId);
  if (!trip || trip.passengerId !== accountId) return { kind: 'not_found' };
  if (!TERMINAL_STATUSES.has(trip.status)) return { kind: 'not_completed' };
  const driver = await loadDriverSummary(pool, trip.driverId, trip.vehicleId);
  const quote = await findQuoteRouteAndPrice(pool, trip.fareQuoteId);
  const entry = toPassengerHistoryEntry(trip, driver, { distanceM: quote?.distanceM ?? 0, durationS: quote?.durationS ?? 0 });
  return { kind: 'ok', entry };
}

export { encodeCursor };
