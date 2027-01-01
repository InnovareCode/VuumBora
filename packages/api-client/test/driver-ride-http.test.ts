/**
 * Adaptadores `http` de corrida do MOTORISTA (M5, C7): `DriverTripPort`, `DriverOfferPort`,
 * `DriverTripHistoryPort`, `DriverLocationPort` — com `fetch` FALSO, mesmo padrão de
 * `driver-onboarding-http.test.ts`.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TripId } from '@vuumbora/domain';
import type { RideOffer } from '@vuumbora/domain/driver';
import { createDriverLocationHttpAdapter } from '../src/driver/location-http-adapter';
import { createDriverOfferHttpAdapter, createDriverSummaryHttpAdapter, createDriverTripHistoryHttpAdapter, createDriverTripHttpAdapter } from '../src/driver/ride-http-adapter';
import { catalogError } from '../src/server-error';
import { DISPATCH_OFFER_ERRORS, DRIVER_ROUTE_NAVIGATION_ERRORS, DRIVER_TRIP_ERRORS } from '../src/trip/trip-errors';
import type { RealtimeConnection, RealtimeServerEvent } from '../src/trip/types';

interface Seen { readonly url: string; readonly method: string; readonly headers: Record<string, string>; readonly body: unknown }

function fakeFetch(respond: (seen: Seen) => { status: number; body?: unknown }) {
  const calls: Seen[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const seen: Seen = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: { ...((init?.headers as Record<string, string>) ?? {}) },
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
    };
    calls.push(seen);
    const { status, body } = respond(seen);
    return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { impl, calls };
}

const session = { run: <T>(call: (token: string) => Promise<T>) => call('token-de-teste') } as never;
const noopConnection = {
  getState: () => 'closed' as const,
  onStateChange: () => () => undefined,
  onEvent: () => () => undefined,
  connect: () => undefined,
  subscribeTrip: () => undefined,
  unsubscribeTrip: () => undefined,
  close: () => undefined,
} as RealtimeConnection<never>;
const options = (impl: typeof fetch) => ({ baseUrl: 'https://api.teste.vuumbora.dev/', appVersion: '1.2.3', session, fetch: impl, connection: noopConnection });

const OFFER: RideOffer = {
  offerId: 'offer-1',
  tripId: 'trip-1' as TripId,
  expiresAt: '2026-12-01T10:00:15-03:00' as RideOffer['expiresAt'],
  estimatedPayout: { amountCents: 1500, currency: 'BRL' },
  pickup: { neighborhood: 'Tirol', approximatePoint: { latitude: -5.79, longitude: -35.21 } },
  pickupDistanceM: 500,
  pickupEtaS: 180,
  destination: { neighborhood: 'Lagoa Nova', approximatePoint: { latitude: -5.8, longitude: -35.2 } },
  categoryId: 'vuumbora',
  tripDistanceM: { min: 5000, max: 5400 },
  tripDurationS: { min: 800, max: 1000 },
};

describe('createDriverTripHttpAdapter: erros e fio', () => {
  test('cada código de DRIVER_TRIP_ERRORS vira o MESMO ApiError do mock', async () => {
    for (const [code, entry] of Object.entries(DRIVER_TRIP_ERRORS)) {
      const { impl } = fakeFetch(() => ({ status: entry.status, body: { ok: false, error: { code, message: entry.message } } }));
      const result = await createDriverTripHttpAdapter(options(impl)).status('t1' as TripId);
      assert.deepEqual(!result.ok && result.error, catalogError(DRIVER_TRIP_ERRORS, code as keyof typeof DRIVER_TRIP_ERRORS), code);
    }
  });

  test('arrived/start/complete/cancel mandam Idempotency-Key e o corpo certo', async () => {
    const snapshot = {
      tripId: 'trip-1',
      status: 'driver_arrived',
      seq: 3,
      pickup: { label: 'Casa', address: 'Rua A, 1', point: { latitude: -5.8, longitude: -35.2 } },
      destination: { label: 'Trabalho', address: 'Rua B, 2', point: { latitude: -5.81, longitude: -35.21 } },
      categoryId: 'vuumbora',
      estimatedPayout: { amountCents: 1500, currency: 'BRL' },
    };
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: snapshot } }));
    const port = createDriverTripHttpAdapter(options(impl));

    await port.arrived('trip-1' as TripId, 'k1');
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/driver/trips/trip-1/arrived');
    assert.equal(calls[0]!.headers['Idempotency-Key'], 'k1');

    await port.start('trip-1' as TripId, { pickupCode: '0482' }, 'k2');
    assert.equal(calls[1]!.url, 'https://api.teste.vuumbora.dev/v1/driver/trips/trip-1/start');
    assert.deepEqual(calls[1]!.body, { pickupCode: '0482' });
    assert.equal(calls[1]!.headers['Idempotency-Key'], 'k2');

    await port.complete('trip-1' as TripId, {}, 'k3');
    assert.deepEqual(calls[2]!.body, {});

    await port.cancel('trip-1' as TripId, { reason: 'passenger_no_show' }, 'k4');
    assert.deepEqual(calls[3]!.body, { reason: 'passenger_no_show' });
    assert.equal(calls[3]!.headers['Idempotency-Key'], 'k4');
  });

  test('current(): `data: null` (sem corrida atribuída) é sucesso', async () => {
    const { impl } = fakeFetch(() => ({ status: 200, body: { ok: true, data: null } }));
    const result = await createDriverTripHttpAdapter(options(impl)).current();
    assert.deepEqual(result, { ok: true, data: null, origin: 'real' });
  });

  test('route() — F1: cada código de DRIVER_ROUTE_NAVIGATION_ERRORS vira o MESMO ApiError do mock', async () => {
    for (const [code, entry] of Object.entries(DRIVER_ROUTE_NAVIGATION_ERRORS)) {
      const { impl } = fakeFetch(() => ({ status: entry.status, body: { ok: false, error: { code, message: entry.message } } }));
      const result = await createDriverTripHttpAdapter(options(impl)).route('trip-1' as TripId, { position: { lat: -5.81, lng: -35.2 }, reason: 'initial' });
      assert.deepEqual(!result.ok && result.error, catalogError(DRIVER_ROUTE_NAVIGATION_ERRORS, code as keyof typeof DRIVER_ROUTE_NAVIGATION_ERRORS), code);
    }
  });

  test('route() — F1: POST com o corpo certo (bearing só quando presente) e a rota inteira (maneuver/banner/voz/geometryRange)', async () => {
    const route = {
      leg: 'pickup',
      distanceM: 1200,
      durationS: 180,
      polyline: '_p~iF~ps|U_ulLnnqC',
      issuedAt: '2026-12-30T10:00:00-03:00',
      steps: [
        {
          maneuver: { type: 'depart', location: { lat: -5.81, lng: -35.2 }, bearingAfter: 90 },
          street: 'Avenida Prudente de Morais',
          distanceM: 600,
          durationS: 90,
          geometryRange: [0, 1],
          banner: { primary: 'Siga em frente' },
          voice: [{ atDistanceM: 600, text: 'Siga em frente na Avenida Prudente de Morais' }],
        },
        {
          maneuver: { type: 'turn', modifier: 'right', location: { lat: -5.805, lng: -35.205 }, bearingAfter: 180 },
          street: null,
          distanceM: 600,
          durationS: 90,
          geometryRange: [1, 2],
          banner: { primary: 'Vire à direita', secondary: 'em 200 m' },
          voice: [{ atDistanceM: 200, text: 'Vire à direita em 200 metros' }],
        },
      ],
    };
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: route } }));
    const result = await createDriverTripHttpAdapter(options(impl)).route('trip-1' as TripId, {
      position: { lat: -5.81, lng: -35.2 },
      bearing: 90,
      reason: 'reroute',
    });
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/driver/trips/trip-1/route');
    assert.equal(calls[0]!.method, 'POST');
    assert.deepEqual(calls[0]!.body, { position: { lat: -5.81, lng: -35.2 }, bearing: 90, reason: 'reroute' });
    assert.deepEqual(result, { ok: true, data: route, origin: 'real' });
  });

  test('route(): rumo do GPS vira inteiro de 0 a 359; sem rumo confiável, vai sem ele', async () => {
    for (const [bearing, sent] of [[91.37, 91], [359.8, 0], [360, 0], [0, 0], [-1, undefined], [Number.NaN, undefined]] as const) {
      const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: null } }));
      await createDriverTripHttpAdapter(options(impl)).route('trip-1' as TripId, { position: { lat: -5.81, lng: -35.2 }, bearing, reason: 'initial' });
      assert.equal((calls[0]!.body as { bearing?: number }).bearing, sent, String(bearing));
    }
  });

  test('route() — F1: sem bearing no corpo quando omitido; `data: null` (ex.: driver_arrived) é sucesso', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: null } }));
    const result = await createDriverTripHttpAdapter(options(impl)).route('trip-1' as TripId, { position: { lat: -5.81, lng: -35.2 }, reason: 'resume' });
    assert.deepEqual(calls[0]!.body, { position: { lat: -5.81, lng: -35.2 }, reason: 'resume' });
    assert.deepEqual(result, { ok: true, data: null, origin: 'real' });
  });
});

describe('createDriverTripHistoryHttpAdapter', () => {
  test('querystring e página (ApproximatePlace nos dois lados, payout só quando presente)', async () => {
    const entry = {
      tripId: 'trip-1',
      status: 'completed',
      assignedAt: '2026-12-01T09:50:00-03:00',
      endedAt: '2026-12-01T10:10:00-03:00',
      pickup: { neighborhood: 'Tirol', approximatePoint: { latitude: -5.79, longitude: -35.21 } },
      destination: { neighborhood: 'Lagoa Nova', approximatePoint: { latitude: -5.8, longitude: -35.2 } },
      categoryId: 'vuumbora',
      distanceM: 5200,
      durationS: 900,
      payout: { amountCents: 1500, currency: 'BRL' },
    };
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: { items: [entry], nextCursor: 'c2' } } }));
    const result = await createDriverTripHistoryHttpAdapter(options(impl)).history({ limit: 20, from: '2026-11-01T00:00:00-03:00' });
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/driver/trips?limit=20&from=2026-11-01T00%3A00%3A00-03%3A00');
    assert.ok(result.ok);
    assert.deepEqual(result.data.items[0], entry);
    assert.equal(result.data.nextCursor, 'c2');
  });
});

describe('createDriverSummaryHttpAdapter', () => {
  test('GET /v1/driver/summary/today sem corpo; rating null passa como null (nunca vira {average:0,count:0})', async () => {
    const summary = {
      date: '2026-12-30',
      earningsCents: 0,
      completedTrips: 0,
      rating: null,
      onlineSeconds: 0,
      onlineSince: null,
      asOf: '2026-12-30T12:00:00.000Z',
    };
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: summary } }));
    const result = await createDriverSummaryHttpAdapter(options(impl)).today();
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/driver/summary/today');
    assert.equal(calls[0]!.method, 'GET');
    assert.deepEqual(result, { ok: true, data: summary, origin: 'real' });
  });

  test('onlineSince presente (motorista online agora) e rating com nota recebida', async () => {
    const summary = {
      date: '2026-12-30',
      earningsCents: 1500,
      completedTrips: 1,
      rating: { average: 5, count: 1 },
      onlineSeconds: 420,
      onlineSince: '2026-12-30T11:00:00.000Z',
      asOf: '2026-12-30T12:00:00.000Z',
    };
    const { impl } = fakeFetch(() => ({ status: 200, body: { ok: true, data: summary } }));
    const result = await createDriverSummaryHttpAdapter(options(impl)).today();
    assert.deepEqual(result, { ok: true, data: summary, origin: 'real' });
  });

  test('cada código de DRIVER_TRIP_ERRORS vira o MESMO ApiError do mock', async () => {
    for (const [code, entry] of Object.entries(DRIVER_TRIP_ERRORS)) {
      const { impl } = fakeFetch(() => ({ status: entry.status, body: { ok: false, error: { code, message: entry.message } } }));
      const result = await createDriverSummaryHttpAdapter(options(impl)).today();
      assert.deepEqual(!result.ok && result.error, catalogError(DRIVER_TRIP_ERRORS, code as keyof typeof DRIVER_TRIP_ERRORS), code);
    }
  });
});

describe('createDriverOfferHttpAdapter', () => {
  test('cada código de DISPATCH_OFFER_ERRORS vira o MESMO ApiError do mock', async () => {
    for (const [code, entry] of Object.entries(DISPATCH_OFFER_ERRORS)) {
      const { impl } = fakeFetch(() => ({ status: entry.status, body: { ok: false, error: { code, message: entry.message } } }));
      const result = await createDriverOfferHttpAdapter(options(impl)).current();
      assert.deepEqual(!result.ok && result.error, catalogError(DISPATCH_OFFER_ERRORS, code as keyof typeof DISPATCH_OFFER_ERRORS), code);
    }
  });

  test('current(): oferta completa (RideOffer, ApproximatePlace, NumericRange) passa inteira', async () => {
    const { impl } = fakeFetch(() => ({ status: 200, body: { ok: true, data: OFFER } }));
    const result = await createDriverOfferHttpAdapter(options(impl)).current();
    assert.deepEqual(result, { ok: true, data: OFFER, origin: 'real' });
  });

  test('current(): `data: null` (sem oferta pendente) é sucesso', async () => {
    const { impl } = fakeFetch(() => ({ status: 200, body: { ok: true, data: null } }));
    const result = await createDriverOfferHttpAdapter(options(impl)).current();
    assert.deepEqual(result, { ok: true, data: null, origin: 'real' });
  });

  test('accept(): POST .../accept com Idempotency-Key; decline(): reason só quando presente, nunca com Idempotency-Key', async () => {
    const { impl, calls } = fakeFetch((seen) => ({ status: 200, body: { ok: true, data: seen.url.endsWith('/accept') ? { tripId: 'trip-1' } : undefined } }));
    const port = createDriverOfferHttpAdapter(options(impl));
    const accepted = await port.accept(OFFER, 'idem-1');
    assert.ok(accepted.ok && accepted.data.tripId === 'trip-1');
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/driver/offers/offer-1/accept');
    assert.equal(calls[0]!.headers['Idempotency-Key'], 'idem-1');

    await port.decline(OFFER, { reason: 'too_far' });
    assert.equal(calls[1]!.url, 'https://api.teste.vuumbora.dev/v1/driver/offers/offer-1/decline');
    assert.deepEqual(calls[1]!.body, { reason: 'too_far' });
    assert.equal(calls[1]!.headers['Idempotency-Key'], undefined);

    await port.decline(OFFER);
    assert.deepEqual(calls[2]!.body, {});
  });

  test('subscribeOffers(): sintetiza offer.created/offer.revoked a partir do polling de current()', async () => {
    let state: 'none' | 'offer' | 'gone' = 'none';
    const { impl } = fakeFetch(() => ({ status: 200, body: { ok: true, data: state === 'offer' ? OFFER : null } }));
    const port = createDriverOfferHttpAdapter({ ...options(impl), pollIntervalMs: 10 });
    const events: Array<{ type: string }> = [];
    const unsubscribe = port.subscribeOffers((e) => events.push(e));

    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(events.length, 0, 'sem oferta ainda — nada emitido');

    state = 'offer';
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(events.some((e) => e.type === 'offer.created'));

    state = 'gone';
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(events.some((e) => e.type === 'offer.revoked'));
    unsubscribe();
  });

  test('subscribeOffers(): com tempo real, a oferta chega e acaba pelo aviso, sem esperar a consulta nem perguntar o motivo', async () => {
    let pending = false;
    let late: (() => void) | undefined;
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: pending ? OFFER : null } }));
    const slow = (async (...args: Parameters<typeof fetch>) => {
      const reply = await impl(...args);
      if (late === undefined) return reply;
      await new Promise<void>((resolve) => { late = resolve; });
      return reply;
    }) as typeof fetch;
    let notify!: (event: RealtimeServerEvent) => void;
    const connection = { onEvent: (listener: typeof notify) => { notify = listener; return () => undefined; } };
    const port = createDriverOfferHttpAdapter({ ...options(slow), pollIntervalMs: 60_000, connection });
    const events: Array<{ type: string }> = [];
    const unsubscribe = port.subscribeOffers((e) => events.push(e));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 15));
    await settle();

    pending = true;
    notify({ type: 'offer.changed', offerId: OFFER.offerId, result: 'pending' });
    await settle();
    assert.deepEqual(events.map((e) => e.type), ['offer.created']);

    // Uma consulta que saiu antes do fim responde depois dele: não pode reabrir a oferta.
    late = () => undefined;
    notify({ type: 'offer.changed', offerId: 'outra', result: 'taken' });
    await settle();
    const release = late;
    late = undefined;
    pending = false;
    notify({ type: 'offer.changed', offerId: OFFER.offerId, result: 'taken' });
    assert.deepEqual(events[1], { type: 'offer.revoked', offerId: OFFER.offerId, reason: 'taken' }, 'na hora, sem ida ao servidor');
    release();
    await settle();
    assert.equal(events.length, 2);
    assert.ok(calls.every((call) => call.url.endsWith('/offers/current')));
    unsubscribe();
  });

  test('subscribeOffers(): a oferta que sumiu diz COMO acabou; sem resposta, "expirou"', async () => {
    for (const [answer, expected] of [
      [{ status: 200, body: { ok: true, data: { result: 'taken' } } }, 'taken'],
      [{ status: 200, body: { ok: true, data: { result: 'cancelled' } } }, 'cancelled'],
      [{ status: 200, body: { ok: true, data: { result: 'expired' } } }, 'expired'],
      [{ status: 404, body: { ok: false, error: { code: 'not_found', message: 'x' } } }, 'expired'],
    ] as const) {
      let gone = false;
      const { impl } = fakeFetch((seen) => (seen.url.endsWith('/offers/current') ? { status: 200, body: { ok: true, data: gone ? null : OFFER } } : answer));
      const port = createDriverOfferHttpAdapter({ ...options(impl), pollIntervalMs: 10 });
      const revoked = new Promise((resolve) => {
        const stop = port.subscribeOffers((e) => {
          if (e.type === 'offer.created') gone = true;
          else (stop(), resolve(e));
        });
      });
      assert.deepEqual(await revoked, { type: 'offer.revoked', offerId: OFFER.offerId, reason: expected });
    }
  });
});

describe('createDriverLocationHttpAdapter', () => {
  test('POST /v1/driver/locations com os fixes campo a campo (heading/speedMps só quando presentes)', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true } }));
    const port = createDriverLocationHttpAdapter(options(impl));
    const result = await port.sendLocations([
      { point: { latitude: -5.8, longitude: -35.2 }, heading: 90, speedMps: 5, at: '2026-12-01T10:00:00-03:00', mocked: false },
      { point: { latitude: -5.81, longitude: -35.21 }, at: '2026-12-01T10:00:10-03:00', mocked: false },
    ]);
    assert.ok(result.ok);
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/driver/locations');
    assert.deepEqual(calls[0]!.body, {
      fixes: [
        { point: { latitude: -5.8, longitude: -35.2 }, heading: 90, speedMps: 5, at: '2026-12-01T10:00:00-03:00', mocked: false },
        { point: { latitude: -5.81, longitude: -35.21 }, at: '2026-12-01T10:00:10-03:00', mocked: false },
      ],
    });
  });

  test('429 vira rate_limited', async () => {
    const { impl } = fakeFetch(() => ({ status: 429, body: { ok: false, error: { code: 'rate_limited', message: 'Muitas requisições. Aguarde um pouco.' } } }));
    const result = await createDriverLocationHttpAdapter(options(impl)).sendLocations([{ point: { latitude: -5.8, longitude: -35.2 }, at: '2026-12-01T10:00:00-03:00', mocked: false }]);
    assert.equal(!result.ok && result.error.kind, 'rate_limited');
  });
});
