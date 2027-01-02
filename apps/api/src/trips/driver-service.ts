/**
 * Lógica de negócio da corrida do MOTORISTA (M5, fatia C4 — `docs/plano-m5.md` §2, §6, §7, N16).
 * A3 em toda função: `DriverTripPort` só vale para o motorista ATRIBUÍDO — fora disso, `404 not_found`
 * (nunca `403`, para não confirmar que a corrida existe).
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { cancelTrip as decideCancel, isAtPickup, isPickupCodeFormat, PASSENGER_NO_SHOW_WAIT_SECONDS, PICKUP_SERVER_SLACK_METERS } from '@vuumbora/domain';
import { decodeCursor } from '../domain/pagination.js';
import { IdempotencyKeyReusedError, withIdempotency } from './idempotency.js';
import { toDriverHistoryEntry, toDriverSnapshot, type DriverTripHistoryEntryDto, type DriverTripSnapshotDto } from './mapping.js';
import { countPickupAttempts, findPickupCode, insertPickupAttempt } from './pickup-code-repository.js';
import { haversineMeters, measureTripDistance, type TrackPoint } from './distance-measurement.js';
import {
  applyTripTransition,
  findPassengerSummary,
  findQuoteRouteAndPrice,
  findTripLocationPointsForDistance,
  getCurrentTripForDriver,
  getTripById,
  historyForDriver,
  insertDispatchExclusion,
  insertTripEvent,
  lockTripById,
  searchTimeoutSecondsForCity,
} from './repository.js';
import { findDriverPresence, findOfferPolicy, pauseDriverOnCancelLimit } from '../dispatch/repository.js';
import { enqueueJob } from '../jobs/index.js';
import { GEO_CITY_CODE } from '../services/geo-service.js';
import { notifyPassengerDriverArrived, notifyPassengerRideEnded } from '../services/push-notification-service.js';
import type { TripRecord, TripStatus } from './types.js';

const PICKUP_ATTEMPT_LIMIT = 5;

export interface DriverTripServiceDeps {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

async function toSnapshot(pool: Pool, trip: TripRecord): Promise<DriverTripSnapshotDto> {
  const passenger = await findPassengerSummary(pool, trip.passengerId);
  const quote = await findQuoteRouteAndPrice(pool, trip.fareQuoteId);
  return toDriverSnapshot(trip, passenger, quote?.priceCents ?? 0, quote?.durationS);
}

export type DriverStatusOutcome = { readonly kind: 'ok'; readonly snapshot: DriverTripSnapshotDto } | { readonly kind: 'not_found' };

export async function getDriverTripStatus(pool: Pool, driverId: string, tripId: string): Promise<DriverStatusOutcome> {
  const trip = await getTripById(pool, tripId);
  if (!trip || trip.driverId !== driverId) return { kind: 'not_found' };
  return { kind: 'ok', snapshot: await toSnapshot(pool, trip) };
}

export async function getCurrentDriverTrip(pool: Pool, driverId: string): Promise<DriverTripSnapshotDto | null> {
  const trip = await getCurrentTripForDriver(pool, driverId);
  if (!trip) return null;
  return toSnapshot(pool, trip);
}

type SimpleOutcome<TOk> =
  | { readonly kind: 'ok'; readonly snapshot: TOk }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'invalid_transition' }
  | { readonly kind: 'too_far_from_pickup' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'unavailable' };

async function runDriverTransition(
  deps: DriverTripServiceDeps,
  driverId: string,
  tripId: string,
  route: string,
  idempotencyKey: string,
  requestBody: unknown,
  step: (trip: TripRecord, client: PoolClient) => Promise<{ status: number; body: { kind: string } } | 'invalid_transition'>,
): Promise<SimpleOutcome<DriverTripSnapshotDto>> {
  const client = await deps.pool.connect();
  try {
    await client.query('BEGIN');
    const outcome = await withIdempotency<{ kind: string; tripId?: string }>(client, { accountId: driverId, route, idempotencyKey, requestBody }, async () => {
      const trip = await lockTripById(client, tripId);
      if (!trip || trip.driverId !== driverId) return { status: 404, body: { kind: 'not_found' } };
      const result = await step(trip, client);
      if (result === 'invalid_transition') return { status: 409, body: { kind: 'invalid_transition' } };
      return result;
    });
    await client.query('COMMIT');
    if (outcome.body.kind !== 'ok') return outcome.body as SimpleOutcome<DriverTripSnapshotDto>;
    const trip = await getTripById(deps.pool, tripId);
    return { kind: 'ok', snapshot: await toSnapshot(deps.pool, trip!) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof IdempotencyKeyReusedError) return { kind: 'idempotency_key_reused' };
    deps.log.error({ event: 'driver_trip_action_failed_internal', route, message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}

export async function markArrived(deps: DriverTripServiceDeps, driverId: string, tripId: string, idempotencyKey: string): Promise<SimpleOutcome<DriverTripSnapshotDto>> {
  // M5 C13 (push remoto): só fica preenchido quando o CORPO rodou de verdade (não num replay idempotente).
  let freshPassengerId: string | undefined;
  const result = await runDriverTransition(deps, driverId, tripId, 'POST /v1/driver/trips/:id/arrived', idempotencyKey, { tripId }, async (trip, client) => {
    if (trip.status !== 'driver_en_route') return 'invalid_transition';
    // Só vale no local do passageiro (decisão do dono, 01/01/2027). Sem posição conhecida também não: não há o que conferir.
    const position = await findDriverPresence(client, driverId);
    if (!position || !isAtPickup(haversineMeters(position, trip.origin), position.accuracyM, PICKUP_SERVER_SLACK_METERS)) {
      return { status: 409, body: { kind: 'too_far_from_pickup' } };
    }
    const updated = await applyTripTransition(client, { tripId: trip.id, from: ['driver_en_route'], to: 'driver_arrived', set: { arrived_at: new Date().toISOString() } });
    if (!updated) return 'invalid_transition';
    await insertTripEvent(client, { tripId: trip.id, fromStatus: 'driver_en_route', toStatus: 'driver_arrived', actorType: 'driver', actorId: driverId, idempotencyKey });
    freshPassengerId = trip.passengerId;
    return { status: 200, body: { kind: 'ok' } };
  });
  if (freshPassengerId && result.kind === 'ok') notifyPassengerDriverArrived(freshPassengerId, tripId, deps.log);
  return result;
}

export type StartOutcome =
  | { readonly kind: 'ok'; readonly snapshot: DriverTripSnapshotDto }
  | { readonly kind: 'validation'; readonly fields: Readonly<Record<string, string>> }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'invalid_transition' }
  | { readonly kind: 'rate_limited' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'unavailable' };

/**
 * Ordem das checagens (contrato `DriverTripPort.start`, R3): (1) formato do PIN — fora de tudo, nem toca
 * o banco; (2) atribuição (A3); (3) fase; (4) teto de tentativas; (5) PIN errado (conta tentativa).
 */
export async function startTrip(deps: DriverTripServiceDeps, driverId: string, tripId: string, pickupCode: unknown, idempotencyKey: string): Promise<StartOutcome> {
  if (!isPickupCodeFormat(pickupCode)) {
    return { kind: 'validation', fields: { pickupCode: 'Informe o código de 4 dígitos que o passageiro disse.' } };
  }

  const result = await runDriverTransition(deps, driverId, tripId, 'POST /v1/driver/trips/:id/start', idempotencyKey, { tripId, pickupCode }, async (trip, client) => {
    if (trip.status !== 'driver_arrived') return 'invalid_transition';
    const attempts = await countPickupAttempts(client, trip.id, driverId);
    if (attempts >= PICKUP_ATTEMPT_LIMIT) return { status: 429, body: { kind: 'rate_limited' } };

    const code = await findPickupCode(client, trip.id);
    if (code === null || code !== pickupCode) {
      await insertPickupAttempt(client, trip.id, driverId);
      return { status: 400, body: { kind: 'wrong_code' } };
    }

    const updated = await applyTripTransition(client, { tripId: trip.id, from: ['driver_arrived'], to: 'in_progress', set: { started_at: new Date().toISOString() } });
    if (!updated) return 'invalid_transition';
    await insertTripEvent(client, { tripId: trip.id, fromStatus: 'driver_arrived', toStatus: 'in_progress', actorType: 'driver', actorId: driverId, idempotencyKey, metadata: { pickup_code_verified: true } });
    return { status: 200, body: { kind: 'ok' } };
  });

  // `runDriverTransition` só conhece os `kind` genéricos (`ok`/`not_found`/`invalid_transition`/...) — aqui
  // traduz o `wrong_code` interno (acima) para a validação de campo do contrato (conta tentativa, mas não
  // é "a corrida não existe" nem "fase errada").
  if ((result as { kind: string }).kind === 'wrong_code') {
    return { kind: 'validation', fields: { pickupCode: 'Código incorreto.' } };
  }
  return result as StartOutcome;
}

export async function completeTrip(deps: DriverTripServiceDeps, driverId: string, tripId: string, idempotencyKey: string): Promise<SimpleOutcome<DriverTripSnapshotDto>> {
  return runDriverTransition(deps, driverId, tripId, 'POST /v1/driver/trips/:id/complete', idempotencyKey, { tripId }, async (trip, client) => {
    if (trip.status !== 'in_progress') return 'invalid_transition';
    const quote = await findQuoteRouteAndPrice(client, trip.fareQuoteId);
    // `completedAt` é UM relógio só para tudo nesta transição (coluna gravada E cálculo de duração) —
    // dois `Date.now()` separados podiam divergir por milissegundos entre si.
    const completedAt = new Date();
    const startedAt = trip.startedAt ?? completedAt; // defensivo: `in_progress` sempre tem started_at (startTrip o grava).
    const engagedSeconds = Math.max(0, Math.round((completedAt.getTime() - startedAt.getTime()) / 1000));

    // Medição NOSSA (N23/0036): final_distance_m não é mais cópia da Mapbox Directions — é o rastro real
    // (trip_location_points, 0028) entre started_at e completed_at. Sem rastro suficiente, fica NULL e
    // final_distance_source diz por quê (ver distance-measurement.ts).
    const trackRows = await findTripLocationPointsForDistance(client, trip.id, startedAt, completedAt);
    const track: TrackPoint[] = trackRows.map((row) => ({ lat: row.lat, lng: row.lng, at: row.at, accuracyM: row.accuracy_m, mocked: row.mocked }));
    const measured = measureTripDistance(track);

    const updated = await applyTripTransition(client, {
      tripId: trip.id,
      from: ['in_progress'],
      to: 'completed',
      set: {
        completed_at: completedAt.toISOString(),
        // final_price_cents NUNCA muda por conta da medição — o passageiro paga o preço ACORDADO na cotação (D-06).
        final_price_cents: quote?.priceCents ?? 0,
        final_distance_m: measured.distanceM,
        final_distance_source: measured.source,
        // final_duration_s agora é completed_at - started_at (nosso relógio), não o da cotação.
        final_duration_s: engagedSeconds,
        engaged_seconds: engagedSeconds,
      },
    });
    if (!updated) return 'invalid_transition';
    await insertTripEvent(client, { tripId: trip.id, fromStatus: 'in_progress', toStatus: 'completed', actorType: 'driver', actorId: driverId, idempotencyKey });
    return { status: 200, body: { kind: 'ok' } };
  });
}

export type DriverCancelReason = 'passenger_no_show' | 'wrong_pickup' | 'vehicle_issue' | 'other';

export type DriverCancelOutcome =
  | { readonly kind: 'ok'; readonly status: TripStatus }
  | { readonly kind: 'validation'; readonly fields: Readonly<Record<string, string>> }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'invalid_transition' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'unavailable' };

export async function cancelDriverTrip(deps: DriverTripServiceDeps, driverId: string, tripId: string, reason: DriverCancelReason | undefined, idempotencyKey: string): Promise<DriverCancelOutcome> {
  // `passenger_no_show` cedo: 400 FORA do cache de idempotência (a MESMA chave volta a valer quando o
  // prazo passar — doc de `DriverTripPort.cancel`). Por isso esta checagem lê o banco ANTES de abrir a
  // transação idempotente, e não grava nada na tentativa cedo.
  if (reason === 'passenger_no_show') {
    const trip = await getTripById(deps.pool, tripId);
    if (trip && trip.driverId === driverId && trip.status === 'driver_arrived' && trip.arrivedAt) {
      const elapsedMs = Date.now() - trip.arrivedAt.getTime();
      if (elapsedMs < PASSENGER_NO_SHOW_WAIT_SECONDS * 1000) {
        return { kind: 'validation', fields: { reason: 'too_early' } };
      }
    }
  }

  const client = await deps.pool.connect();
  // M5 C13 (push remoto): só fica preenchido quando o CORPO rodou de verdade (não num replay idempotente).
  let freshCancelledPassengerId: string | undefined;
  try {
    await client.query('BEGIN');
    const outcome = await withIdempotency<{ kind: string; status?: TripStatus }>(
      client,
      { accountId: driverId, route: 'POST /v1/driver/trips/:id/cancel', idempotencyKey, requestBody: { tripId, reason } },
      async () => {
        const trip = await lockTripById(client, tripId);
        if (!trip || trip.driverId !== driverId) return { status: 404, body: { kind: 'not_found' } };

        const decision = decideCancel(trip.status, 'driver');
        if (!decision.ok) return { status: 409, body: { kind: 'invalid_transition' } };

        if (decision.state === 'cancelled') {
          const updated = await applyTripTransition(client, {
            tripId: trip.id,
            from: [trip.status],
            to: 'cancelled',
            set: { cancelled_at: new Date().toISOString(), cancelled_by: 'driver', cancellation_reason: reason ?? null },
          });
          if (!updated) return { status: 409, body: { kind: 'invalid_transition' } };
          await insertTripEvent(client, { tripId: trip.id, fromStatus: trip.status, toStatus: 'cancelled', actorType: 'driver', actorId: driverId, reason: reason ?? null, idempotencyKey });
          freshCancelledPassengerId = trip.passengerId;
          await pauseDriverOnCancelLimit(client, driverId, await findOfferPolicy(client, GEO_CITY_CODE));
          return { status: 200, body: { kind: 'ok', status: 'cancelled' as TripStatus } };
        }

        // Volta para a busca (§7): o passageiro não perde o pedido. Limpa a atribuição, reabre uma
        // janela de busca de 3 min e exclui ESTE motorista desta corrida (§3.2 passo 1).
        const updated = await applyTripTransition(client, {
          tripId: trip.id,
          from: [trip.status],
          to: 'searching_driver',
          set: { driver_id: null, vehicle_id: null, current_offer_id: null, matched_via: null, search_started_at: new Date().toISOString() },
        });
        if (!updated) return { status: 409, body: { kind: 'invalid_transition' } };
        await insertDispatchExclusion(client, trip.id, driverId, 'returned');
        await insertTripEvent(client, { tripId: trip.id, fromStatus: trip.status, toStatus: 'searching_driver', actorType: 'driver', actorId: driverId, reason: reason ?? null, idempotencyKey });
        await pauseDriverOnCancelLimit(client, driverId, await findOfferPolicy(client, GEO_CITY_CODE));
        await enqueueJob(client, { kind: 'dispatch', tripId: trip.id });
        const searchTimeoutSeconds = await searchTimeoutSecondsForCity(client, GEO_CITY_CODE);
        await enqueueJob(client, { kind: 'search_timeout', tripId: trip.id, runAt: new Date(Date.now() + searchTimeoutSeconds * 1000) });
        return { status: 200, body: { kind: 'ok', status: 'searching_driver' as TripStatus } };
      },
    );
    await client.query('COMMIT');
    if (freshCancelledPassengerId) notifyPassengerRideEnded(freshCancelledPassengerId, tripId, 'cancelled', deps.log);
    return outcome.body as DriverCancelOutcome;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof IdempotencyKeyReusedError) return { kind: 'idempotency_key_reused' };
    deps.log.error({ event: 'driver_trip_cancel_failed_internal', message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}

export interface DriverHistoryInput {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

export type DriverHistoryOutcome =
  | { readonly kind: 'ok'; readonly items: readonly DriverTripHistoryEntryDto[]; readonly nextCursor?: string }
  | { readonly kind: 'validation'; readonly fields: Readonly<Record<string, string>> };

const MAX_HISTORY_LIMIT = 50;
const DEFAULT_HISTORY_LIMIT = 20;

export async function getDriverTripHistory(pool: Pool, driverId: string, input: DriverHistoryInput): Promise<DriverHistoryOutcome> {
  const limit = Math.min(input.limit && input.limit > 0 ? input.limit : DEFAULT_HISTORY_LIMIT, MAX_HISTORY_LIMIT);
  const from = input.from ? new Date(input.from) : undefined;
  const to = input.to ? new Date(input.to) : undefined;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) return { kind: 'validation', fields: { from: 'Data inválida.' } };
  if (from && to && from.getTime() > to.getTime()) return { kind: 'validation', fields: { from: '"from" não pode ser depois de "to".' } };
  const cursor = input.cursor ? decodeCursor(input.cursor) : null;
  if (input.cursor && !cursor) return { kind: 'validation', fields: { cursor: 'Cursor inválido.' } };

  const page = await historyForDriver(pool, driverId, { cursor, limit, from, to });
  const items = await Promise.all(
    page.rows.map(async (row) => {
      const trip = (await getTripById(pool, row.id))!;
      const quote = await findQuoteRouteAndPrice(pool, trip.fareQuoteId);
      return toDriverHistoryEntry(trip, { distanceM: quote?.distanceM ?? 0, durationS: quote?.durationS ?? 0 }, quote?.priceCents ?? 0);
    }),
  );
  return { kind: 'ok', items, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) };
}
