/**
 * Adaptadores `http` de corrida do MOTORISTA (M5, fatia C7): `DriverTripPort` (depois do aceite,
 * `apps/api/src/trips/driver-trip-route.ts`), `DriverOfferPort` (despacho, `apps/api/src/dispatch/
 * offer-route.ts`) e `DriverTripHistoryPort`. Mesmos erros do mock (`createMockDriverRidePort`) via
 * `apiErrorFromServerReply` + `../trip/trip-errors.ts`.
 *
 * **`DriverOfferPort.subscribeOffers` é só POLLING, de propósito — não um gap meu.** O protocolo real do
 * socket (`apps/api/src/realtime/types.ts::ServerFrame`, lido em 02/12/2026) não tem `offer.created`/
 * `offer.revoked`: só `auth.ok`/`trip.status`/`trip.location`/`resync`/`ping`. A fatia que levaria a oferta
 * ao socket (C5/C6 juntos) não chegou a existir ainda — ver PENDÊNCIAS do handoff. Enquanto isso, esta
 * porta pergunta `GET /v1/driver/offers/current` em intervalo curto (a oferta vive só 15 s, §5.4: um
 * polling lento perderia a maior parte da janela) e sintetiza `offer.created`/`offer.revoked` comparando
 * com a leitura anterior — mesma fronteira de responsabilidade de `../trip/realtime-subscription.ts`
 * (REST é a verdade; aqui ele é TAMBÉM o canal, não só o catch-up).
 */
import type { ApproximatePlace, NumericRange, Place, TripId } from '@vuumbora/domain';
import type { RideOffer } from '@vuumbora/domain/driver';
import { createAuthedRequester, type AuthedHttpOptions } from '../http/authed-requester';
import type { Result } from '../index';
import { fieldsOfCatalog } from '../server-error';
import { createTripRealtimeSubscriber } from '../trip/realtime-subscription';
import type { RealtimeConnection, TripHistoryPage } from '../trip/types';
import { DISPATCH_OFFER_ERRORS, DRIVER_TRIP_ERRORS } from '../trip/trip-errors';
import type {
  DriverOfferPort,
  DriverStartTripInput,
  DriverTripHistoryEntry,
  DriverTripHistoryInput,
  DriverTripHistoryPort,
  DriverTripPort,
  DriverTripSnapshot,
  OfferEvent,
} from './types';

export interface DriverTripHttpOptions extends AuthedHttpOptions {
  /** A ÚNICA conexão de tempo real do app (ver `../trip/realtime-http.ts`) — nunca criada aqui. */
  readonly connection: RealtimeConnection<never>;
}

const TRIP_FIELDS = fieldsOfCatalog(DRIVER_TRIP_ERRORS);
const OFFER_FIELDS = fieldsOfCatalog(DISPATCH_OFFER_ERRORS);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isText(value: unknown): value is string {
  return typeof value === 'string';
}
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parsePlace(value: unknown): Place | null {
  if (!isRecord(value) || !isText(value['label']) || !isText(value['address']) || !isRecord(value['point'])) return null;
  const point = value['point'];
  if (!isFiniteNumber(point['latitude']) || !isFiniteNumber(point['longitude'])) return null;
  const neighborhood = value['neighborhood'];
  return { label: value['label'], address: value['address'], point: { latitude: point['latitude'], longitude: point['longitude'] }, ...(isText(neighborhood) ? { neighborhood } : {}) };
}

function parseApproximatePlace(value: unknown): ApproximatePlace | null {
  if (!isRecord(value) || !isText(value['neighborhood']) || !isRecord(value['approximatePoint'])) return null;
  const point = value['approximatePoint'];
  if (!isFiniteNumber(point['latitude']) || !isFiniteNumber(point['longitude'])) return null;
  return { neighborhood: value['neighborhood'], approximatePoint: { latitude: point['latitude'], longitude: point['longitude'] } };
}

function parseMoney(value: unknown): { readonly amountCents: number; readonly currency: 'BRL' } | null {
  if (!isRecord(value) || !isFiniteNumber(value['amountCents']) || value['currency'] !== 'BRL') return null;
  return { amountCents: value['amountCents'], currency: 'BRL' };
}

function parseNumericRange(value: unknown): NumericRange | null {
  if (!isRecord(value) || !isFiniteNumber(value['min']) || !isFiniteNumber(value['max'])) return null;
  return { min: value['min'], max: value['max'] };
}

function parseDriverTripSnapshot(value: unknown): DriverTripSnapshot | null {
  if (!isRecord(value) || !isText(value['tripId']) || !isFiniteNumber(value['seq']) || !isText(value['status'])) return null;
  const pickup = parsePlace(value['pickup']);
  const destination = parsePlace(value['destination']);
  const payout = parseMoney(value['estimatedPayout']);
  if (!pickup || !destination || !payout || !isText(value['categoryId'])) return null;
  const passenger = value['passenger'];
  const passengerSummary = isRecord(passenger) && isText(passenger['firstName']) ? { firstName: passenger['firstName'] } : undefined;
  const arrivedAt = value['arrivedAt'];
  return {
    tripId: value['tripId'] as TripId,
    status: value['status'] as DriverTripSnapshot['status'],
    seq: value['seq'],
    pickup,
    destination,
    categoryId: value['categoryId'],
    estimatedPayout: payout,
    ...(passengerSummary ? { passenger: passengerSummary } : {}),
    ...(isText(arrivedAt) ? { arrivedAt } : {}),
  };
}

function parseCancelOutcome(value: unknown): { readonly status: DriverTripSnapshot['status'] } | null {
  if (!isRecord(value) || !isText(value['status'])) return null;
  return { status: value['status'] as DriverTripSnapshot['status'] };
}

function parseDriverHistoryEntry(value: unknown): DriverTripHistoryEntry | null {
  if (!isRecord(value) || !isText(value['tripId']) || !isText(value['status']) || !isText(value['assignedAt']) || !isText(value['endedAt']) || !isText(value['categoryId'])) return null;
  const pickup = parseApproximatePlace(value['pickup']);
  const destination = parseApproximatePlace(value['destination']);
  if (!pickup || !destination || !isFiniteNumber(value['distanceM']) || !isFiniteNumber(value['durationS'])) return null;
  const payout = value['payout'] !== undefined ? parseMoney(value['payout']) : undefined;
  if (value['payout'] !== undefined && !payout) return null;
  return {
    tripId: value['tripId'] as TripId,
    status: value['status'] as DriverTripHistoryEntry['status'],
    assignedAt: value['assignedAt'],
    endedAt: value['endedAt'],
    pickup,
    destination,
    categoryId: value['categoryId'],
    distanceM: value['distanceM'],
    durationS: value['durationS'],
    ...(payout ? { payout } : {}),
  };
}

function parseDriverHistoryPage(value: unknown): TripHistoryPage<DriverTripHistoryEntry> | null {
  if (!isRecord(value) || !Array.isArray(value['items'])) return null;
  const items: DriverTripHistoryEntry[] = [];
  for (const raw of value['items']) {
    const entry = parseDriverHistoryEntry(raw);
    if (!entry) return null;
    items.push(entry);
  }
  const nextCursor = value['nextCursor'];
  return { items, ...(isText(nextCursor) ? { nextCursor } : {}) };
}

function parseRideOffer(value: unknown): RideOffer | null {
  if (!isRecord(value) || !isText(value['offerId']) || !isText(value['tripId']) || !isText(value['expiresAt']) || !isText(value['categoryId'])) return null;
  const payout = parseMoney(value['estimatedPayout']);
  const pickup = parseApproximatePlace(value['pickup']);
  const destination = parseApproximatePlace(value['destination']);
  const tripDistanceM = parseNumericRange(value['tripDistanceM']);
  const tripDurationS = parseNumericRange(value['tripDurationS']);
  if (!payout || !pickup || !destination || !tripDistanceM || !tripDurationS || !isFiniteNumber(value['pickupDistanceM']) || !isFiniteNumber(value['pickupEtaS'])) return null;
  return {
    offerId: value['offerId'],
    tripId: value['tripId'] as TripId,
    expiresAt: value['expiresAt'] as RideOffer['expiresAt'],
    estimatedPayout: payout,
    pickup,
    pickupDistanceM: value['pickupDistanceM'],
    pickupEtaS: value['pickupEtaS'],
    destination,
    categoryId: value['categoryId'],
    tripDistanceM,
    tripDurationS,
  };
}

export function createDriverTripHttpAdapter(options: DriverTripHttpOptions): DriverTripPort {
  const request = createAuthedRequester(options, 'createDriverTripHttpAdapter');

  async function status(tripId: TripId): Promise<Result<DriverTripSnapshot>> {
    return request({ method: 'GET', path: `/v1/driver/trips/${encodeURIComponent(tripId)}`, fields: TRIP_FIELDS, parse: parseDriverTripSnapshot });
  }

  const subscriber = createTripRealtimeSubscriber({
    connection: options.connection,
    fetchStatus: async (tripId) => {
      const result = await status(tripId);
      return result.ok ? { ok: true, data: { status: result.data.status, seq: result.data.seq }, origin: result.origin } : result;
    },
  });

  return {
    status,
    current: () => request<DriverTripSnapshot | null>({ method: 'GET', path: '/v1/driver/trips/current', fields: TRIP_FIELDS, parse: parseDriverTripSnapshot, nullable: true }),
    arrived: (tripId, idempotencyKey) =>
      request({ method: 'POST', path: `/v1/driver/trips/${encodeURIComponent(tripId)}/arrived`, body: {}, fields: TRIP_FIELDS, parse: parseDriverTripSnapshot, headers: { 'Idempotency-Key': idempotencyKey } }),
    start: (tripId, input: DriverStartTripInput, idempotencyKey) =>
      request({ method: 'POST', path: `/v1/driver/trips/${encodeURIComponent(tripId)}/start`, body: { pickupCode: input.pickupCode }, fields: TRIP_FIELDS, parse: parseDriverTripSnapshot, headers: { 'Idempotency-Key': idempotencyKey } }),
    complete: (tripId, input, idempotencyKey) =>
      request({
        method: 'POST',
        path: `/v1/driver/trips/${encodeURIComponent(tripId)}/complete`,
        body: input.deliveryCode !== undefined ? { deliveryCode: input.deliveryCode } : {},
        fields: TRIP_FIELDS,
        parse: parseDriverTripSnapshot,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    cancel: (tripId, input, idempotencyKey) =>
      request({
        method: 'POST',
        path: `/v1/driver/trips/${encodeURIComponent(tripId)}/cancel`,
        body: input.reason !== undefined ? { reason: input.reason } : {},
        fields: TRIP_FIELDS,
        parse: parseCancelOutcome,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    subscribe: subscriber.subscribe,
  };
}

export function createDriverTripHistoryHttpAdapter(options: AuthedHttpOptions): DriverTripHistoryPort {
  const request = createAuthedRequester(options, 'createDriverTripHistoryHttpAdapter');
  return {
    history(input: DriverTripHistoryInput) {
      const params = new URLSearchParams();
      if (input.cursor !== undefined) params.set('cursor', input.cursor);
      if (input.limit !== undefined) params.set('limit', String(input.limit));
      if (input.from !== undefined) params.set('from', input.from);
      if (input.to !== undefined) params.set('to', input.to);
      const qs = params.toString();
      return request({ method: 'GET', path: `/v1/driver/trips${qs ? `?${qs}` : ''}`, fields: TRIP_FIELDS, parse: parseDriverHistoryPage });
    },
  };
}

export interface DispatchOfferHttpOptions extends AuthedHttpOptions {
  /** Cadência do polling de `GET /v1/driver/offers/current` (padrão 2 s — a oferta vive só 15 s, §5.4). */
  readonly pollIntervalMs?: number;
}

const DEFAULT_OFFER_POLL_INTERVAL_MS = 2_000;

export function createDriverOfferHttpAdapter(options: DispatchOfferHttpOptions): DriverOfferPort {
  const request = createAuthedRequester(options, 'createDriverOfferHttpAdapter');
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_OFFER_POLL_INTERVAL_MS;

  const current = (): Promise<Result<RideOffer | null>> =>
    request<RideOffer | null>({ method: 'GET', path: '/v1/driver/offers/current', fields: OFFER_FIELDS, parse: parseRideOffer, nullable: true });

  return {
    current,
    accept: (offer, idempotencyKey) =>
      request({
        method: 'POST',
        path: `/v1/driver/offers/${encodeURIComponent(offer.offerId)}/accept`,
        body: {},
        fields: OFFER_FIELDS,
        parse: (data) => (isRecord(data) && isText(data['tripId']) ? { tripId: data['tripId'] as TripId } : null),
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    async decline(offer, input): Promise<Result<void>> {
      const result = await request({
        method: 'POST',
        path: `/v1/driver/offers/${encodeURIComponent(offer.offerId)}/decline`,
        body: input?.reason !== undefined ? { reason: input.reason } : {},
        fields: OFFER_FIELDS,
        parse: () => true,
      });
      return result.ok ? { ok: true, data: undefined, origin: result.origin } : result;
    },
    subscribeOffers(onEvent: (event: OfferEvent) => void): () => void {
      let stopped = false;
      let previous: RideOffer | null = null;
      async function poll(): Promise<void> {
        const result = await current();
        if (stopped || !result.ok) return;
        const next = result.data;
        if (next && (!previous || previous.offerId !== next.offerId)) {
          if (previous) onEvent({ type: 'offer.revoked', offerId: previous.offerId, reason: 'taken' }); // trocou sem passar por null: a anterior não é mais desta leitura
          onEvent({ type: 'offer.created', offer: next });
        } else if (!next && previous) {
          onEvent({ type: 'offer.revoked', offerId: previous.offerId, reason: 'expired' }); // polling não distingue expirada de tomada por outro — ver nota de classe no handoff
        }
        previous = next;
      }
      const timer = setInterval(() => void poll(), pollIntervalMs);
      void poll();
      return () => {
        stopped = true;
        clearInterval(timer);
      };
    },
  };
}
