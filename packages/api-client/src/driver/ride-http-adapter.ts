/**
 * Adaptadores `http` de corrida do MOTORISTA (M5, fatia C7): `DriverTripPort` (depois do aceite,
 * `apps/api/src/trips/driver-trip-route.ts`), `DriverOfferPort` (despacho, `apps/api/src/dispatch/
 * offer-route.ts`) e `DriverTripHistoryPort`. Mesmos erros do mock (`createMockDriverRidePort`) via
 * `apiErrorFromServerReply` + `../trip/trip-errors.ts`.
 *
 * **`DriverOfferPort.subscribeOffers`** ouve `offer.changed` no socket (`connection`), que diz na hora qual oferta
 * chegou ou acabou, sem o conteúdo dela. Por isso, e para quando a conexão cai, também
 * pergunta `GET /v1/driver/offers/current` em intervalo curto (a oferta vive só 15 s, §5.4: um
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
import { DISPATCH_OFFER_ERRORS, DRIVER_ROUTE_NAVIGATION_ERRORS, DRIVER_TRIP_ERRORS } from '../trip/trip-errors';
import type {
  DriverManeuver,
  DriverManeuverModifier,
  DriverManeuverType,
  DriverOfferPort,
  DriverRoute,
  DriverRouteInput,
  DriverRouteStep,
  DriverRouteVoiceInstruction,
  DriverStartTripInput,
  DriverSummaryPort,
  DriverTodaySummary,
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
const ROUTE_NAV_FIELDS = fieldsOfCatalog(DRIVER_ROUTE_NAVIGATION_ERRORS);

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
  const { arrivedAt, startedAt, tripDurationS } = value;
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
    ...(isText(startedAt) ? { startedAt } : {}),
    ...(isFiniteNumber(tripDurationS) ? { tripDurationS } : {}),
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

/** O GPS do aparelho dá o rumo com casas decimais (e -1 quando não sabe); o servidor só aceita inteiro de 0 a 359 e recusava o pedido inteiro. */
function wholeBearing(bearing: number | undefined): { readonly bearing?: number } {
  return bearing !== undefined && Number.isFinite(bearing) && bearing >= 0 ? { bearing: Math.round(bearing) % 360 } : {};
}

function parseManeuver(value: unknown): DriverManeuver | null {
  if (!isRecord(value) || !isText(value['type']) || !isFiniteNumber(value['bearingAfter'])) return null;
  const location = value['location'];
  if (!isRecord(location) || !isFiniteNumber(location['lat']) || !isFiniteNumber(location['lng'])) return null;
  const modifier = value['modifier'];
  const exit = value['exit'];
  return {
    type: value['type'] as DriverManeuverType,
    ...(isText(modifier) ? { modifier: modifier as DriverManeuverModifier } : {}),
    ...(isFiniteNumber(exit) ? { exit } : {}),
    location: { lat: location['lat'], lng: location['lng'] },
    bearingAfter: value['bearingAfter'],
  };
}

function parseBanner(value: unknown): { readonly primary: string; readonly secondary?: string } | null {
  if (!isRecord(value) || !isText(value['primary'])) return null;
  const secondary = value['secondary'];
  return { primary: value['primary'], ...(isText(secondary) ? { secondary } : {}) };
}

function parseVoiceInstructions(value: unknown): DriverRouteVoiceInstruction[] | null {
  if (!Array.isArray(value)) return null;
  const out: DriverRouteVoiceInstruction[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || !isFiniteNumber(raw['atDistanceM']) || !isText(raw['text'])) return null;
    out.push({ atDistanceM: raw['atDistanceM'], text: raw['text'] });
  }
  return out;
}

function parseDriverRouteStep(value: unknown): DriverRouteStep | null {
  if (!isRecord(value) || !isFiniteNumber(value['distanceM']) || !isFiniteNumber(value['durationS'])) return null;
  const street = value['street'];
  if (street !== null && !isText(street)) return null;
  const maneuver = parseManeuver(value['maneuver']);
  const banner = parseBanner(value['banner']);
  const voice = parseVoiceInstructions(value['voice']);
  const range = value['geometryRange'];
  if (!maneuver || !banner || !voice || !Array.isArray(range) || range.length !== 2 || !isFiniteNumber(range[0]) || !isFiniteNumber(range[1])) return null;
  return { maneuver, street, distanceM: value['distanceM'], durationS: value['durationS'], geometryRange: [range[0], range[1]], banner, voice };
}

function parseDriverRoute(value: unknown): DriverRoute | null {
  if (!isRecord(value) || (value['leg'] !== 'pickup' && value['leg'] !== 'destination')) return null;
  if (!isFiniteNumber(value['distanceM']) || !isFiniteNumber(value['durationS']) || !isText(value['polyline']) || !isText(value['issuedAt'])) return null;
  const rawSteps = value['steps'];
  if (!Array.isArray(rawSteps)) return null;
  const steps: DriverRouteStep[] = [];
  for (const rawStep of rawSteps) {
    const step = parseDriverRouteStep(rawStep);
    if (!step) return null;
    steps.push(step);
  }
  return { leg: value['leg'], distanceM: value['distanceM'], durationS: value['durationS'], polyline: value['polyline'], steps, issuedAt: value['issuedAt'] };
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
    route: (tripId: TripId, input: DriverRouteInput) =>
      request<DriverRoute | null>({
        method: 'POST',
        path: `/v1/driver/trips/${encodeURIComponent(tripId)}/route`,
        body: { position: input.position, ...wholeBearing(input.bearing), reason: input.reason },
        fields: ROUTE_NAV_FIELDS,
        parse: parseDriverRoute,
        nullable: true,
      }),
  };
}

function parseDriverTodaySummary(value: unknown): DriverTodaySummary | null {
  if (
    !isRecord(value) ||
    !isText(value['date']) ||
    !isFiniteNumber(value['earningsCents']) ||
    !isFiniteNumber(value['completedTrips']) ||
    !isFiniteNumber(value['onlineSeconds']) ||
    !isText(value['asOf'])
  ) {
    return null;
  }
  const rawRating = value['rating'];
  let rating: DriverTodaySummary['rating'] = null;
  if (rawRating !== null) {
    if (!isRecord(rawRating) || !isFiniteNumber(rawRating['average']) || !isFiniteNumber(rawRating['count'])) return null;
    rating = { average: rawRating['average'], count: rawRating['count'] };
  }
  const rawOnlineSince = value['onlineSince'];
  if (rawOnlineSince !== null && !isText(rawOnlineSince)) return null;
  return {
    date: value['date'],
    earningsCents: value['earningsCents'],
    completedTrips: value['completedTrips'],
    rating,
    onlineSeconds: value['onlineSeconds'],
    onlineSince: rawOnlineSince,
    asOf: value['asOf'],
  };
}

export type DriverSummaryHttpOptions = AuthedHttpOptions;

/** C7 (acréscimo, resumo do dia — 0061): `DriverSummaryPort` contra `GET /v1/driver/summary/today`. */
export function createDriverSummaryHttpAdapter(options: DriverSummaryHttpOptions): DriverSummaryPort {
  const request = createAuthedRequester(options, 'createDriverSummaryHttpAdapter');
  return {
    today: () => request({ method: 'GET', path: '/v1/driver/summary/today', fields: TRIP_FIELDS, parse: parseDriverTodaySummary }),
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
  /** Tempo real: com ela, oferta nova ou encerrada chega na hora. A consulta periódica continua, para quando a conexão cai. */
  readonly connection?: Pick<RealtimeConnection<never>, 'onEvent'>;
}

const DEFAULT_OFFER_POLL_INTERVAL_MS = 2_000;

export function createDriverOfferHttpAdapter(options: DispatchOfferHttpOptions): DriverOfferPort {
  const request = createAuthedRequester(options, 'createDriverOfferHttpAdapter');
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_OFFER_POLL_INTERVAL_MS;

  const current = (): Promise<Result<RideOffer | null>> =>
    request<RideOffer | null>({ method: 'GET', path: '/v1/driver/offers/current', fields: OFFER_FIELDS, parse: parseRideOffer, nullable: true });

  /** Como a oferta acabou: a leitura de `current()` só mostra que ela sumiu. Sem resposta, "expirou" é o palpite seguro. */
  async function endReason(offerId: string): Promise<'expired' | 'taken' | 'cancelled'> {
    const result = await request({
      method: 'GET',
      path: `/v1/driver/offers/${encodeURIComponent(offerId)}`,
      fields: OFFER_FIELDS,
      parse: (data) => (isRecord(data) && isText(data['result']) ? { result: data['result'] } : null),
    });
    return result.ok && (result.data.result === 'taken' || result.data.result === 'cancelled') ? result.data.result : 'expired';
  }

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
      let sent = 0;
      let applied = 0;
      async function poll(): Promise<void> {
        const turn = (sent += 1);
        const result = await current();
        // Resposta mais velha que a já aplicada (rede lenta) não conta: reabriria uma oferta que já acabou.
        if (stopped || !result.ok || turn < applied) return;
        applied = turn;
        const next = result.data;
        if (next && (!previous || previous.offerId !== next.offerId)) {
          if (previous) onEvent({ type: 'offer.revoked', offerId: previous.offerId, reason: 'expired' }); // trocou sem passar por null: a anterior já acabou
          onEvent({ type: 'offer.created', offer: next });
        } else if (!next && previous) {
          const { offerId } = previous;
          void endReason(offerId).then((reason) => {
            if (!stopped) onEvent({ type: 'offer.revoked', offerId, reason });
          });
        }
        previous = next;
      }
      const stopListening = options.connection?.onEvent((event) => {
        if (event.type !== 'offer.changed') return;
        const { offerId, result } = event;
        if (previous?.offerId === offerId && (result === 'taken' || result === 'cancelled' || result === 'expired')) {
          previous = null;
          applied = sent + 1; // consulta que saiu antes do aviso ainda traria a oferta encerrada
          onEvent({ type: 'offer.revoked', offerId, reason: result });
        }
        void poll();
      });
      const timer = setInterval(() => void poll(), pollIntervalMs);
      void poll();
      return () => {
        stopped = true;
        stopListening?.();
        clearInterval(timer);
      };
    },
  };
}
