/**
 * Lógica de negócio da OFERTA (M5, fatia C5 — `docs/plano-m5.md` §2.2, §3, §9 `DriverOfferPort`). Camadas:
 * rota (`offer-route.ts`) → este serviço → `repository.ts` (SQL) + `trips/repository.ts` (importado, nunca
 * editado — a única porta de escrita de `trips.status`, I5).
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { toApproximatePlace, toTripRange } from '@vuumbora/domain';
import { applyTripTransition, findQuoteRouteAndPrice, getTripById, insertDispatchExclusion, insertTripEvent, lockTripById } from '../trips/repository.js';
import { findActiveVehicle } from '../repositories/driver-repository.js';
import { IdempotencyKeyReusedError, withIdempotency } from '../trips/idempotency.js';
import { enqueueJob } from '../jobs/index.js';
import { notifyPassengerRideAccepted } from '../services/push-notification-service.js';
import { haversineEstimate } from './matrix.js';
import {
  findDriverPresence,
  findOfferById,
  findPendingOfferForDriver,
  hasPendingOfferForTrip,
  lockOfferById,
  markOfferAccepted,
  markOfferDeclined,
  resetMissedOffers,
} from './repository.js';
import type { TripOfferRow } from './types.js';

export interface OfferServiceDeps {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

/** `RideOffer` (`@vuumbora/domain/driver`) montado na mão — este pacote não importa `@vuumbora/api-client` (mesma regra de `trips/types.ts`). */
export interface RideOfferDto {
  readonly offerId: string;
  readonly tripId: string;
  readonly expiresAt: string;
  readonly estimatedPayout: { readonly amountCents: number; readonly currency: 'BRL' };
  readonly pickup: ReturnType<typeof toApproximatePlace>;
  readonly pickupDistanceM: number;
  readonly pickupEtaS: number;
  readonly destination: ReturnType<typeof toApproximatePlace>;
  readonly categoryId: string;
  readonly tripDistanceM: ReturnType<typeof toTripRange>['distanceM'];
  readonly tripDurationS: ReturnType<typeof toTripRange>['durationS'];
}

const PICKUP_DISTANCE_ROUND_M = 100;
const PICKUP_ETA_ROUND_S = 60;
const round = (value: number, step: number) => Math.round(value / step) * step;

/** `null` = a corrida (ou a cotação) já não existe — `current()`/`accept` tratam como oferta que não vale mais. */
async function buildRideOfferDto(pool: Pool, offer: TripOfferRow): Promise<RideOfferDto | null> {
  const trip = await getTripById(pool, offer.tripId);
  if (!trip) return null;
  const quote = await findQuoteRouteAndPrice(pool, trip.fareQuoteId);
  const presence = await findDriverPresence(pool, offer.driverId);
  // Distância/ETA de EXIBIÇÃO (não a usada para escolher o motorista no despacho): haversine é suficiente e
  // não gasta orçamento da Matrix a cada vez que o app pede `current()` de novo.
  const pickupEstimate = presence ? haversineEstimate(presence, { lat: trip.origin.lat, lng: trip.origin.lng }) : { distanceM: 0, durationS: 0 };
  const range = toTripRange(quote?.distanceM ?? 0, quote?.durationS ?? 0);
  return {
    offerId: offer.id,
    tripId: trip.id,
    expiresAt: offer.expiresAt.toISOString(),
    estimatedPayout: { amountCents: quote?.priceCents ?? 0, currency: 'BRL' },
    pickup: toApproximatePlace({ label: trip.origin.label, address: trip.origin.address, point: { latitude: trip.origin.lat, longitude: trip.origin.lng }, ...(trip.origin.neighborhood ? { neighborhood: trip.origin.neighborhood } : {}) }),
    pickupDistanceM: round(pickupEstimate.distanceM, PICKUP_DISTANCE_ROUND_M),
    pickupEtaS: round(pickupEstimate.durationS, PICKUP_ETA_ROUND_S),
    destination: toApproximatePlace({ label: trip.destination.label, address: trip.destination.address, point: { latitude: trip.destination.lat, longitude: trip.destination.lng }, ...(trip.destination.neighborhood ? { neighborhood: trip.destination.neighborhood } : {}) }),
    categoryId: trip.categorySlug,
    tripDistanceM: range.distanceM,
    tripDurationS: range.durationS,
  };
}

export async function getCurrentOffer(pool: Pool, driverId: string): Promise<RideOfferDto | null> {
  const offer = await findPendingOfferForDriver(pool, driverId);
  if (!offer) return null;
  return buildRideOfferDto(pool, offer);
}

export type OfferResult = 'pending' | 'accepted' | 'declined' | 'expired' | 'taken' | 'cancelled';

/** Como terminou uma oferta DESTE motorista (o app pergunta quando ela some): sem isto "outro aceitou" parecia "expirou". */
export async function getOfferResult(pool: Pool, driverId: string, offerId: string): Promise<OfferResult | null> {
  const offer = await findOfferById(pool, offerId);
  return offer?.driverId === driverId ? offerResult(offer) : null;
}

export function offerResult(offer: Pick<TripOfferRow, 'status' | 'revokedReason'>): OfferResult {
  return offer.status === 'revoked' ? (offer.revokedReason ?? 'cancelled') : offer.status;
}

export type AcceptOutcome =
  | { readonly kind: 'ok'; readonly tripId: string }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'offer_expired' }
  | { readonly kind: 'offer_taken' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'unavailable' };

/**
 * I5 (§3.1): dois `UPDATE` condicionais na mesma transação, NA ORDEM do próprio plano — primeiro a oferta
 * (`trip_offers`), só então a corrida (`trips`). O gatilho `trip_offers_guard` nunca deixa um `status`
 * terminal voltar a mudar. Desde a 0064 vários motoristas disputam a mesma corrida: a trava na corrida, pega
 * ANTES da oferta, é quem garante um vencedor só, e sair da busca encerra as demais (`applyTripTransition`).
 * O `UPDATE` de `trips` depois da oferta é defensivo: se falhar, devolve `offer_expired`, nunca uma atribuição
 * incorreta.
 *
 * `driver_assigned` -> `driver_en_route` (§2.1) é a SEGUNDA transição, do `system`, NA MESMA transação
 * do aceite — nunca uma ação separada do motorista. Bug real (encontrado pelo Atlas, 03/12/2026): esta
 * função parava em `driver_assigned`; como `trip_status_transitions` não tem a aresta
 * `searching_driver -> driver_en_route` (só o par `driver_assigned -> driver_en_route`, seed da 0027),
 * NENHUM cliente (nem o app oficial) conseguia chegar a `arrived()`/`start()`/`complete()` depois de
 * aceitar — todos caíam em `invalid_transition`. Os testes de despacho fabricavam `driver_en_route`
 * direto por SQL, então `acceptOffer` -> `arrived()` pela porta da frente nunca foi exercitado.
 */
export async function acceptOffer(deps: OfferServiceDeps, driverId: string, offerId: string, idempotencyKey: string): Promise<AcceptOutcome> {
  const client = await deps.pool.connect();
  // M5 C13 (push remoto): só fica preenchido quando o CORPO rodou de verdade (não num replay idempotente) —
  // mesmo padrão de `freshAlertId` em `trips/relation-service.ts` (evita avisar o passageiro duas vezes).
  let freshPassenger: { readonly tripId: string; readonly passengerId: string } | undefined;
  try {
    await client.query('BEGIN');
    const outcome = await withIdempotency<{ kind: string; tripId?: string }>(
      client,
      { accountId: driverId, route: 'POST /v1/driver/offers/:id/accept', idempotencyKey, requestBody: { offerId } },
      async () => {
        // Trava a CORRIDA antes da oferta, como todos os caminhos que mexem nas duas: na rodada, vários aceitam no mesmo
        // segundo; aqui viram fila, o primeiro leva e os outros já leem a própria oferta como 'taken'.
        const target = await findOfferById(client, offerId);
        const trip = target ? await lockTripById(client, target.tripId) : null;
        const offer = await lockOfferById(client, offerId);
        if (!offer || offer.driverId !== driverId) return { status: 404, body: { kind: 'not_found' } };
        if (offer.status === 'accepted') return { status: 409, body: { kind: 'offer_taken' } };
        if (offer.status === 'revoked' && offer.revokedReason === 'taken') return { status: 409, body: { kind: 'offer_taken' } };
        if (offer.status !== 'pending') return { status: 409, body: { kind: 'offer_expired' } };

        // Antes de marcar: sem veículo a oferta segue pendente e vence sozinha, e a busca continua.
        const vehicle = await findActiveVehicle(client, driverId);
        if (!vehicle) {
          deps.log.warn({ event: 'offer_accept_no_active_vehicle', offerId });
          return { status: 409, body: { kind: 'offer_expired' } };
        }

        const accepted = await markOfferAccepted(client, offer.id, driverId);
        if (!accepted) return { status: 409, body: { kind: 'offer_expired' } }; // venceu o prazo entre o lock e aqui (clock_timestamp)

        const updatedTrip = trip
          ? await applyTripTransition(client, {
              tripId: trip.id,
              from: ['searching_driver'],
              to: 'driver_assigned',
              set: { driver_id: driverId, vehicle_id: vehicle.id, matched_at: new Date().toISOString(), matched_via: offer.isFavorite ? 'favorite' : 'dispatch', current_offer_id: null },
            })
          : null;
        if (!updatedTrip) {
          // Gap conhecido (ver comentário da função): a corrida não estava mais em `searching_driver`. A
          // OFERTA já ficou `accepted` (não dá para desfazer, gatilho) — dado órfão documentado, não atribuição errada.
          deps.log.warn({ event: 'offer_accept_trip_not_searching', offerId, tripId: offer.tripId });
          return { status: 409, body: { kind: 'offer_expired' } };
        }
        await insertTripEvent(client, { tripId: trip!.id, fromStatus: 'searching_driver', toStatus: 'driver_assigned', actorType: 'driver', actorId: driverId, idempotencyKey });

        // §2.1: a saída para buscar o passageiro é automática, do `system`, na MESMA transação do aceite —
        // nunca uma ação separada do motorista. Segunda UPDATE (gatilho incrementa `state_seq` de novo) e
        // segundo evento, porque o grafo (0027) só tem a aresta `driver_assigned -> driver_en_route`.
        const enRoute = await applyTripTransition(client, { tripId: trip!.id, from: ['driver_assigned'], to: 'driver_en_route', set: {} });
        if (!enRoute) {
          deps.log.error({ event: 'offer_accept_en_route_transition_failed', offerId, tripId: trip!.id });
          throw new Error('trips: driver_assigned -> driver_en_route falhou logo depois do aceite');
        }
        await insertTripEvent(client, { tripId: trip!.id, fromStatus: 'driver_assigned', toStatus: 'driver_en_route', actorType: 'system', actorId: null, idempotencyKey });

        await resetMissedOffers(client, driverId);
        freshPassenger = { tripId: trip!.id, passengerId: trip!.passengerId };
        return { status: 200, body: { kind: 'ok', tripId: trip!.id } };
      },
    );
    await client.query('COMMIT');
    if (freshPassenger && outcome.body.kind === 'ok') {
      notifyPassengerRideAccepted(freshPassenger.passengerId, freshPassenger.tripId, deps.log);
    }
    return outcome.body as AcceptOutcome;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof IdempotencyKeyReusedError) return { kind: 'idempotency_key_reused' };
    deps.log.error({ event: 'offer_accept_failed_internal', message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}

export type DeclineReason = 'too_far' | 'low_payout' | 'wrong_direction' | 'other';

export type DeclineOutcome = { readonly kind: 'ok' } | { readonly kind: 'unavailable' };

/**
 * Idempotente por contrato (`DriverOfferPort.decline`): recusar de novo, ou uma oferta que já não vale mais
 * (outro caminho resolveu primeiro), nunca falha nem conta como erro — por isso NÃO passa por
 * `withIdempotency` (não há "replay com corpo diferente" que faça sentido recusar aqui).
 */
export async function declineOffer(deps: OfferServiceDeps, driverId: string, offerId: string, reason: DeclineReason | undefined): Promise<DeclineOutcome> {
  const client = await deps.pool.connect();
  try {
    await client.query('BEGIN');
    const target = await findOfferById(client, offerId);
    if (target) await lockTripById(client, target.tripId); // mesma ordem do aceite
    const declined = await markOfferDeclined(client, offerId, driverId, reason ?? null);
    if (declined) {
      const offer = await findOfferById(client, offerId);
      if (offer) {
        await insertDispatchExclusion(client, offer.tripId, driverId, 'declined');
        // N21: recusa de oferta de FAVORITO não conta na taxa de aceitação — o dado (`is_favorite`) já está
        // gravado na linha para quem for calcular essa métrica depois (não implementada nesta fatia).
        await resetMissedOffers(client, driverId); // respondeu a tempo: zera a sequência de "perdidas" (N20)
        // A próxima rodada só sai quando o último desta recusar; enquanto isso os outros ainda podem aceitar.
        if (!(await hasPendingOfferForTrip(client, offer.tripId))) await enqueueJob(client, { kind: 'dispatch', tripId: offer.tripId });
      }
    }
    await client.query('COMMIT');
    return { kind: 'ok' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    deps.log.error({ event: 'offer_decline_failed_internal', message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}
