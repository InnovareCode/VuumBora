/**
 * Adaptador `http` de corrida do PASSAGEIRO (M5, fatia C7): `PassengerRidePort` sobre
 * `apps/api/src/trips/passenger-route.ts`. Mesmos erros do mock (`createMockPassengerRidePort`) via
 * `apiErrorFromServerReply` + `../trip/trip-errors.ts`.
 *
 * **`quote()` — N23 (decisão da Nova, 02/12/2026; fatia C5b em 02/12/2026): `availability`/
 * `pickupEtaRangeS` agora vêm do SERVIDOR** (`POST /v1/quotes`, `estimateSupply`,
 * `apps/api/src/dispatch/estimate-supply.ts`) — repassados campo a campo de `FareQuote`
 * (`geo-types.ts`), nunca recalculados aqui. O servidor já garante a regra de N23 (campo sem fonte de
 * dado — falha, timeout ou categoria de nicho — vira `'unknown'`/`null`, nunca um valor plausível com
 * cara de medido); este adaptador só é o encanamento. A Matrix fica FORA da cotação de propósito (teto
 * de chamadas por minuto é o MESMO do despacho, caminho crítico — ver JSDoc de
 * `CategoryQuote.pickupEtaRangeS`).
 *
 * `rate()` fala com `apps/api/src/trips/relation-route.ts`. `share()` ainda não é usado por nenhuma tela e segue
 * devolvendo `503 unavailable` estruturado: nunca finge sucesso nem inventa dado.
 */
import type { Money, Place, TripId, TripStatus } from '@vuumbora/domain';
import { createAuthedRequester, type AuthedHttpOptions } from '../http/authed-requester';
import type { ApiError, Result } from '../index';
import { fieldsOfCatalog } from '../server-error';
import { createPassengerGeoHttpAdapter, type PassengerGeoHttpOptions } from './geo-http-adapter';
import type { QuoteRoute } from './geo-types';
import { createTripRealtimeSubscriber } from '../trip/realtime-subscription';
import { failWith } from '../trip/result';
import type { RealtimeConnection, TripHistoryPage, TripShareLink } from '../trip/types';
import { PASSENGER_TRIP_ERRORS } from '../trip/trip-errors';
import type {
  CancelReason,
  PassengerRidePort,
  PassengerTripHistoryEntry,
  PassengerTripHistoryInput,
  PassengerTripSnapshot,
  Quote,
  QuoteInput,
  RateTripInput,
  RequestRideInput,
  TripDriverSummary,
} from './types';

export interface PassengerRideHttpOptions extends PassengerGeoHttpOptions {
  /** A ÚNICA conexão de tempo real do app (ver `../trip/realtime-http.ts`) — nunca criada aqui. */
  readonly connection: RealtimeConnection<never>;
}

const FIELDS = fieldsOfCatalog(PASSENGER_TRIP_ERRORS);

/** `503`, nunca fingindo sucesso (só `share()`, ver JSDoc do arquivo). */
function notYetAvailable(): { readonly ok: false; readonly error: ApiError } {
  return failWith({ kind: 'unavailable', retryable: true, code: 'not_implemented_yet' });
}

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

function parseMoney(value: unknown): Money | null {
  if (!isRecord(value) || !isFiniteNumber(value['amountCents']) || value['currency'] !== 'BRL') return null;
  return { amountCents: value['amountCents'], currency: 'BRL' };
}

function parseDriverSummary(value: unknown): TripDriverSummary | null {
  if (!isRecord(value) || !isText(value['driverId']) || !isText(value['firstName']) || !isText(value['plate'])) return null;
  const { vehicleModel, vehicleColor, rating, photoUrl } = value;
  if (vehicleModel !== undefined && !isText(vehicleModel)) return null;
  if (vehicleColor !== undefined && !isText(vehicleColor)) return null;
  if (rating !== undefined && !isFiniteNumber(rating)) return null;
  if (photoUrl !== undefined && !isText(photoUrl)) return null;
  return {
    driverId: value['driverId'],
    firstName: value['firstName'],
    plate: value['plate'],
    ...(isText(vehicleModel) ? { vehicleModel } : {}),
    ...(isText(vehicleColor) ? { vehicleColor } : {}),
    ...(isFiniteNumber(rating) ? { rating } : {}),
    ...(isText(photoUrl) ? { photoUrl } : {}),
  };
}

function parsePassengerSnapshot(value: unknown): PassengerTripSnapshot | null {
  if (!isRecord(value) || !isText(value['tripId']) || !isFiniteNumber(value['seq']) || !isText(value['status'])) return null;
  const driver = value['driver'] !== undefined ? parseDriverSummary(value['driver']) : undefined;
  if (value['driver'] !== undefined && !driver) return null;
  // Só `current()` traz o trajeto. Um lugar ilegível é tratado como ausente: sem mapa é ruim, sem a corrida é pior.
  const origin = parsePlace(value['origin']);
  const destination = parsePlace(value['destination']);
  const pickupCode = value['pickupCode'];
  const { failureReason, startedAt, tripDurationS } = value;
  return {
    tripId: value['tripId'] as TripId,
    status: value['status'] as TripStatus,
    seq: value['seq'],
    ...(driver ? { driver } : {}),
    ...(isText(pickupCode) ? { pickupCode } : {}),
    ...(failureReason === 'no_driver_found' ? { failureReason } : {}),
    ...(isText(startedAt) ? { startedAt } : {}),
    ...(isFiniteNumber(tripDurationS) ? { tripDurationS } : {}),
    ...(origin ? { origin } : {}),
    ...(destination ? { destination } : {}),
  };
}

function parseRoute(value: unknown): QuoteRoute | null {
  if (!isRecord(value) || !isFiniteNumber(value['distanceM']) || !isFiniteNumber(value['durationS']) || !isText(value['polyline'])) return null;
  return { distanceM: value['distanceM'], durationS: value['durationS'], polyline: value['polyline'] };
}

function parseRequestOutcome(value: unknown): { readonly tripId: TripId; readonly status: TripStatus } | null {
  if (!isRecord(value) || !isText(value['tripId']) || !isText(value['status'])) return null;
  return { tripId: value['tripId'] as TripId, status: value['status'] as TripStatus };
}

function parseAlertOutcome(value: unknown): { readonly alertId: string } | null {
  if (!isRecord(value) || !isText(value['alertId'])) return null;
  return { alertId: value['alertId'] };
}

function parseCancelOutcome(value: unknown): { readonly status: TripStatus; readonly cancellationFee?: Money } | null {
  if (!isRecord(value) || !isText(value['status'])) return null;
  const fee = value['cancellationFee'] !== undefined ? parseMoney(value['cancellationFee']) : undefined;
  if (value['cancellationFee'] !== undefined && !fee) return null;
  return { status: value['status'] as TripStatus, ...(fee ? { cancellationFee: fee } : {}) };
}

function parseHistoryEntry(value: unknown): PassengerTripHistoryEntry | null {
  if (!isRecord(value) || !isText(value['tripId']) || !isText(value['status']) || !isText(value['requestedAt']) || !isText(value['endedAt']) || !isText(value['categoryId'])) return null;
  const origin = parsePlace(value['origin']);
  const destination = parsePlace(value['destination']);
  if (!origin || !destination || !isFiniteNumber(value['distanceM']) || !isFiniteNumber(value['durationS'])) return null;
  const fare = value['fare'] !== undefined ? parseMoney(value['fare']) : undefined;
  if (value['fare'] !== undefined && !fare) return null;
  const cancellationFee = value['cancellationFee'] !== undefined ? parseMoney(value['cancellationFee']) : undefined;
  if (value['cancellationFee'] !== undefined && !cancellationFee) return null;
  const driver = value['driver'] !== undefined ? parseDriverSummary(value['driver']) : undefined;
  if (value['driver'] !== undefined && !driver) return null;
  return {
    tripId: value['tripId'] as TripId,
    status: value['status'] as TripStatus,
    requestedAt: value['requestedAt'],
    endedAt: value['endedAt'],
    origin,
    destination,
    categoryId: value['categoryId'],
    distanceM: value['distanceM'],
    durationS: value['durationS'],
    ...(fare ? { fare } : {}),
    ...(cancellationFee ? { cancellationFee } : {}),
    ...(driver ? { driver } : {}),
  };
}

function parseHistoryPage(value: unknown): TripHistoryPage<PassengerTripHistoryEntry> | null {
  if (!isRecord(value) || !Array.isArray(value['items'])) return null;
  const items: PassengerTripHistoryEntry[] = [];
  for (const raw of value['items']) {
    const entry = parseHistoryEntry(raw);
    if (!entry) return null;
    items.push(entry);
  }
  const nextCursor = value['nextCursor'];
  return { items, ...(isText(nextCursor) ? { nextCursor } : {}) };
}

export function createPassengerRideHttpAdapter(options: PassengerRideHttpOptions): PassengerRidePort {
  const request = createAuthedRequester(options, 'createPassengerRideHttpAdapter');
  const { quotePort } = createPassengerGeoHttpAdapter(options);

  async function status(tripId: TripId): Promise<Result<PassengerTripSnapshot>> {
    return request({ method: 'GET', path: `/v1/trips/${encodeURIComponent(tripId)}`, fields: FIELDS, parse: parsePassengerSnapshot });
  }

  const subscriber = createTripRealtimeSubscriber({
    connection: options.connection,
    fetchStatus: async (tripId) => {
      const result = await status(tripId);
      return result.ok ? { ok: true, data: { status: result.data.status, seq: result.data.seq }, origin: result.origin } : result;
    },
  });

  return {
    async quote(input: QuoteInput): Promise<Result<Quote>> {
      if (input.kind === 'delivery') return { ok: true, data: { categories: [] }, origin: 'real' }; // §13.3: Entrega desligada, sem rota real — não vale a chamada
      const toQuotePoint = (place: Place) => ({ lat: place.point.latitude, lng: place.point.longitude, label: place.label, ...(place.neighborhood ? { neighborhood: place.neighborhood } : {}) });
      const result = await quotePort.createQuotes({ origin: toQuotePoint(input.origin), destination: toQuotePoint(input.destination) });
      if (!result.ok) return result;
      const categories: Quote['categories'][number][] = result.data.quotes.map((fareQuote) => ({
        categoryId: fareQuote.categorySlug,
        quoteId: fareQuote.quoteId,
        expiresAt: fareQuote.expiresAt,
        estimate: { kind: 'estimate', total: { amountCents: fareQuote.priceCents, currency: fareQuote.currency } },
        distanceM: result.data.route.distanceM,
        durationS: result.data.route.durationS,
        pickupEtaRangeS: fareQuote.pickupEtaRangeS,
        availability: fareQuote.availability,
      }));
      return { ok: true, data: { categories }, origin: result.origin };
    },

    request: (input: RequestRideInput, idempotencyKey: string) =>
      request({
        method: 'POST',
        path: '/v1/trips',
        body: { quoteId: input.quoteId, paymentMethodId: input.paymentMethodId, ...(input.preferFavorite !== undefined ? { preferFavorite: input.preferFavorite } : {}) },
        fields: FIELDS,
        parse: parseRequestOutcome,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),

    status,

    current: () => request<PassengerTripSnapshot | null>({ method: 'GET', path: '/v1/trips/current', fields: FIELDS, parse: parsePassengerSnapshot, nullable: true }),

    cancel: (tripId: TripId, input: { readonly reason?: CancelReason }, idempotencyKey: string) =>
      request({
        method: 'POST',
        path: `/v1/trips/${encodeURIComponent(tripId)}/cancel`,
        body: input.reason !== undefined ? { reason: input.reason } : {},
        fields: FIELDS,
        parse: parseCancelOutcome,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),

    receipt: (tripId: TripId) =>
      request<PassengerTripHistoryEntry>({ method: 'GET', path: `/v1/trips/${encodeURIComponent(tripId)}/receipt`, fields: FIELDS, parse: parseHistoryEntry }),

    liveRoute: (tripId: TripId) =>
      request<QuoteRoute | null>({ method: 'GET', path: `/v1/trips/${encodeURIComponent(tripId)}/route`, fields: FIELDS, parse: parseRoute, nullable: true }),

    history(input: PassengerTripHistoryInput) {
      const params = new URLSearchParams();
      if (input.cursor !== undefined) params.set('cursor', input.cursor);
      if (input.limit !== undefined) params.set('limit', String(input.limit));
      if (input.from !== undefined) params.set('from', input.from);
      if (input.to !== undefined) params.set('to', input.to);
      const qs = params.toString();
      return request({ method: 'GET', path: `/v1/trips${qs ? `?${qs}` : ''}`, fields: FIELDS, parse: parseHistoryPage });
    },

    async rate(tripId: TripId, input: RateTripInput, idempotencyKey: string): Promise<Result<void>> {
      const result = await request({
        method: 'POST',
        path: `/v1/trips/${encodeURIComponent(tripId)}/rating`,
        body: { stars: input.stars, ...(input.favorite !== undefined ? { favorite: input.favorite } : {}), ...(input.comment ? { comment: input.comment } : {}) },
        fields: FIELDS,
        parse: () => true, // o servidor responde sem `data`
        headers: { 'Idempotency-Key': idempotencyKey },
      });
      return result.ok ? { ok: true, data: undefined, origin: result.origin } : result;
    },
    share: (_tripId: TripId, _idempotencyKey: string): Promise<Result<TripShareLink>> => Promise.resolve(notYetAvailable()),

    reportDriverMismatch: (tripId: TripId, idempotencyKey: string) =>
      request({
        method: 'POST',
        path: `/v1/trips/${encodeURIComponent(tripId)}/driver-mismatch`,
        body: {},
        fields: FIELDS,
        parse: parseAlertOutcome,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),

    subscribe: subscriber.subscribe,
  };
}
