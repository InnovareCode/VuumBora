/**
 * Adaptador `http` de `PassengerRidePort` (M5, C7) com `fetch` FALSO — mesmo padrão de
 * `driver-onboarding-http.test.ts`: o que vai no fio e o mapeamento de erro, campo a campo, IGUAL ao
 * mock. Prova contra a API real está fora deste pacote (ver handoff/memória).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TripId } from '@vuumbora/domain';
import { createPassengerRideHttpAdapter } from '../src/passenger/ride-http-adapter';
import { PASSENGER_TRIP_ERRORS } from '../src/trip/trip-errors';
import { catalogError } from '../src/server-error';
import type { RealtimeConnection } from '../src/trip/types';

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

describe('createPassengerRideHttpAdapter: erros iguais ao catálogo (mesmo do mock)', () => {
  test('cada código de PASSENGER_TRIP_ERRORS vira o MESMO ApiError do mock', async () => {
    for (const [code, entry] of Object.entries(PASSENGER_TRIP_ERRORS)) {
      const { impl } = fakeFetch(() => ({ status: entry.status, body: { ok: false, error: { code, message: entry.message } } }));
      const result = await createPassengerRideHttpAdapter(options(impl)).status('t1' as TripId);
      assert.equal(result.ok, false);
      assert.deepEqual(!result.ok && result.error, catalogError(PASSENGER_TRIP_ERRORS, code as keyof typeof PASSENGER_TRIP_ERRORS), code);
    }
  });

  test('`validation_failed` usa o `error.fields` que o SERVIDOR mandou — não um campo fixo por código', async () => {
    const { impl } = fakeFetch(() => ({ status: 400, body: { ok: false, error: { code: 'validation_failed', message: 'Verifique os campos destacados.', fields: { paymentMethodId: 'No ambiente de testes, só o método de pagamento de teste está disponível.' } } } }));
    const result = await createPassengerRideHttpAdapter(options(impl)).request({ quoteId: 'q1', paymentMethodId: 'pix' }, 'k1');
    assert.ok(!result.ok);
    assert.deepEqual(!result.ok && result.error, {
      kind: 'validation',
      fields: { paymentMethodId: 'No ambiente de testes, só o método de pagamento de teste está disponível.' },
      code: 'validation_failed',
    });
  });
});

describe('createPassengerRideHttpAdapter: fio (método, caminho, Idempotency-Key, corpo)', () => {
  test('request(): POST /v1/trips com Idempotency-Key e o corpo certo', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: { tripId: 'trip-1', status: 'requested' } } }));
    const result = await createPassengerRideHttpAdapter(options(impl)).request({ quoteId: 'q1', paymentMethodId: 'test', preferFavorite: true }, 'idem-1');
    assert.ok(result.ok && result.data.tripId === 'trip-1' && result.origin === 'real');
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/trips');
    assert.equal(calls[0]!.method, 'POST');
    assert.equal(calls[0]!.headers['Idempotency-Key'], 'idem-1');
    assert.equal(calls[0]!.headers['Authorization'], 'Bearer token-de-teste');
    assert.deepEqual(calls[0]!.body, { quoteId: 'q1', paymentMethodId: 'test', preferFavorite: true });
  });

  test('liveRoute(): GET do caminho; null do servidor é resposta válida; forma errada é recusada', async () => {
    const route = { distanceM: 1200, durationS: 240, polyline: 'abc' };
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: route } }));
    const result = await createPassengerRideHttpAdapter(options(impl)).liveRoute('trip-1' as TripId);
    assert.deepEqual(result.ok && result.data, route);
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/trips/trip-1/route');
    const none = await createPassengerRideHttpAdapter(options(fakeFetch(() => ({ status: 200, body: { ok: true, data: null } })).impl)).liveRoute('trip-1' as TripId);
    assert.ok(none.ok && none.data === null);
    const bad = await createPassengerRideHttpAdapter(options(fakeFetch(() => ({ status: 200, body: { ok: true, data: { distanceM: 1 } } })).impl)).liveRoute('trip-1' as TripId);
    assert.equal(bad.ok, false);
  });

  test('cancel(): Idempotency-Key e reason só quando presente', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: { status: 'cancelled' } } }));
    await createPassengerRideHttpAdapter(options(impl)).cancel('trip-1' as TripId, {}, 'idem-2');
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/trips/trip-1/cancel');
    assert.deepEqual(calls[0]!.body, {});
    await createPassengerRideHttpAdapter(options(impl)).cancel('trip-1' as TripId, { reason: 'driver_too_far' }, 'idem-3');
    assert.deepEqual(calls[1]!.body, { reason: 'driver_too_far' });
    assert.equal(calls[1]!.headers['Idempotency-Key'], 'idem-3');
  });

  test('current(): `data: null` é sucesso (sem corrida ativa), nunca erro', async () => {
    const { impl } = fakeFetch(() => ({ status: 200, body: { ok: true, data: null } }));
    const result = await createPassengerRideHttpAdapter(options(impl)).current();
    assert.deepEqual(result, { ok: true, data: null, origin: 'real' });
  });

  test('current(): traz origem e destino; lugar ilegível vira ausente, sem derrubar a corrida', async () => {
    const place = { label: 'Midway Mall', address: 'Midway Mall', point: { latitude: -5.81, longitude: -35.2 }, neighborhood: 'Tirol' };
    const { impl } = fakeFetch(() => ({
      status: 200,
      body: { ok: true, data: { tripId: 'trip-1', status: 'in_progress', seq: 5, origin: place, destination: { label: 'sem ponto' } } },
    }));
    const result = await createPassengerRideHttpAdapter(options(impl)).current();
    assert.ok(result.ok && result.data);
    assert.deepEqual(result.data.origin, place);
    assert.equal(result.data.destination, undefined);
    assert.equal(result.data.status, 'in_progress');
  });

  test('status(): snapshot completo (driver, pickupCode, failureReason) passa inteiro', async () => {
    const { impl } = fakeFetch(() => ({
      status: 200,
      body: {
        ok: true,
        data: { tripId: 'trip-1', status: 'driver_assigned', seq: 2, driver: { driverId: 'd1', firstName: 'Ana', plate: 'ABC1D23', vehicleModel: 'Onix', vehicleColor: 'Branco' }, pickupCode: '0482', startedAt: '2027-01-01T12:00:00.000Z', tripDurationS: 480 },
      },
    }));
    const result = await createPassengerRideHttpAdapter(options(impl)).status('trip-1' as TripId);
    assert.ok(result.ok);
    assert.equal(result.data.pickupCode, '0482');
    assert.equal(result.data.driver?.firstName, 'Ana');
    assert.equal(result.data.startedAt, '2027-01-01T12:00:00.000Z');
    assert.equal(result.data.tripDurationS, 480);
  });

  test('history(): querystring só com o que foi passado', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: { items: [] } } }));
    await createPassengerRideHttpAdapter(options(impl)).history({ cursor: 'c1', limit: 10 });
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/trips?cursor=c1&limit=10');
  });

  test('quote(): mapeia /v1/quotes para Quote.categories (preço real; availability/pickupEtaRangeS repassados do servidor, C5b/N23)', async () => {
    const { impl, calls } = fakeFetch(() => ({
      status: 200,
      body: {
        ok: true,
        data: {
          route: { distanceM: 5200, durationS: 900, polyline: 'xyz' },
          quotes: [{
            quoteId: 'q1', categorySlug: 'vuumbora', priceCents: 1890, currency: 'BRL', fareVersionId: 'fv1', isTestFare: true, expiresAt: '2026-12-01T11:00:00-03:00', signature: 'sig',
            pickupEtaRangeS: { min: 240, max: 420 }, availability: 'high',
          }],
        },
      },
    }));
    const place = { label: 'Casa', address: 'Rua A, 1', point: { latitude: -5.791234, longitude: -35.211234 } };
    const result = await createPassengerRideHttpAdapter(options(impl)).quote({ origin: { ...place, neighborhood: 'Tirol' }, destination: place });
    assert.ok(result.ok);
    assert.deepEqual(result.data.categories[0], {
      categoryId: 'vuumbora',
      quoteId: 'q1',
      expiresAt: '2026-12-01T11:00:00-03:00',
      estimate: { kind: 'estimate', total: { amountCents: 1890, currency: 'BRL' } },
      distanceM: 5200,
      durationS: 900,
      pickupEtaRangeS: { min: 240, max: 420 },
      availability: 'high',
    });
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/quotes');
    const point = { lat: -5.791234, lng: -35.211234, label: 'Casa' };
    assert.deepEqual(calls[0]!.body, { origin: { ...point, neighborhood: 'Tirol' }, destination: point }, 'o bairro vai junto quando se conhece');
  });

  test('quote(): categoria de nicho (sem faixa, servidor manda null/unknown) repassa igual, sem inventar dado', async () => {
    const { impl } = fakeFetch(() => ({
      status: 200,
      body: {
        ok: true,
        data: {
          route: { distanceM: 5200, durationS: 900, polyline: 'xyz' },
          quotes: [{
            quoteId: 'q2', categorySlug: 'pet', priceCents: 2190, currency: 'BRL', fareVersionId: 'fv1', isTestFare: true, expiresAt: '2026-12-01T11:00:00-03:00', signature: 'sig',
            pickupEtaRangeS: null, availability: 'unknown',
          }],
        },
      },
    }));
    const place = { label: 'Casa', address: 'Rua A, 1', point: { latitude: -5.791234, longitude: -35.211234 } };
    const result = await createPassengerRideHttpAdapter(options(impl)).quote({ origin: place, destination: place });
    assert.ok(result.ok);
    assert.equal(result.data.categories[0]?.pickupEtaRangeS, null);
    assert.equal(result.data.categories[0]?.availability, 'unknown');
  });

  test('quote({kind:"delivery"}): nunca chama a rede — Entrega está desligada (§13.3)', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: { route: { distanceM: 0, durationS: 0, polyline: '' }, quotes: [] } } }));
    const place = { label: 'Casa', address: 'Rua A, 1', point: { latitude: -5.8, longitude: -35.2 } };
    const result = await createPassengerRideHttpAdapter(options(impl)).quote({ origin: place, destination: place, kind: 'delivery' });
    assert.deepEqual(result, { ok: true, data: { categories: [] }, origin: 'real' });
    assert.equal(calls.length, 0);
  });
});

describe('createPassengerRideHttpAdapter: rate() e share()', () => {
  test('rate(): POST na rota do servidor, com chave e favorito; resposta sem `data` é sucesso', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true } }));
    const result = await createPassengerRideHttpAdapter(options(impl)).rate('t1' as TripId, { stars: 5, favorite: true }, 'k1');
    assert.deepEqual(result, { ok: true, data: undefined, origin: 'real' });
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/trips/t1/rating');
    assert.equal(calls[0]!.method, 'POST');
    assert.equal(calls[0]!.headers['Idempotency-Key'], 'k1');
    assert.deepEqual(calls[0]!.body, { stars: 5, favorite: true });
  });

  test('rate(): corrida já avaliada chega como conflito com o motivo', async () => {
    const { impl } = fakeFetch(() => ({ status: 409, body: { ok: false, error: { code: 'already_rated', message: 'Esta corrida já foi avaliada.' } } }));
    const result = await createPassengerRideHttpAdapter(options(impl)).rate('t1' as TripId, { stars: 5 }, 'k1');
    assert.ok(!result.ok && result.error.kind === 'conflict' && result.error.code === 'already_rated');
  });

  test('share(): 503 estruturado, sem chamar a rede (nenhuma tela usa)', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: {} } }));
    const shared = await createPassengerRideHttpAdapter(options(impl)).share('t1' as TripId, 'k2');
    assert.deepEqual(!shared.ok && shared.error, { kind: 'unavailable', retryable: true, code: 'not_implemented_yet' });
    assert.equal(calls.length, 0);
  });
});

describe('createPassengerRideHttpAdapter: status() repassa driver.photoUrl e reportDriverMismatch()', () => {
  test('status(): driver.photoUrl passa inteiro quando o servidor manda', async () => {
    const { impl } = fakeFetch(() => ({
      status: 200,
      body: { ok: true, data: { tripId: 'trip-1', status: 'driver_assigned', seq: 1, driver: { driverId: 'd1', firstName: 'Ana', plate: 'ABC1D23', photoUrl: 'https://cdn.teste/foto.jpg' } } },
    }));
    const result = await createPassengerRideHttpAdapter(options(impl)).status('trip-1' as TripId);
    assert.ok(result.ok);
    assert.equal(result.data.driver?.photoUrl, 'https://cdn.teste/foto.jpg');
  });

  test('status(): sem photoUrl no servidor, o campo nem existe no resultado', async () => {
    const { impl } = fakeFetch(() => ({
      status: 200,
      body: { ok: true, data: { tripId: 'trip-1', status: 'driver_assigned', seq: 1, driver: { driverId: 'd1', firstName: 'Ana', plate: 'ABC1D23' } } },
    }));
    const result = await createPassengerRideHttpAdapter(options(impl)).status('trip-1' as TripId);
    assert.ok(result.ok);
    assert.ok(!('photoUrl' in (result.data.driver ?? {})));
  });

  test('reportDriverMismatch(): POST na rota certa, com Idempotency-Key e corpo vazio; devolve { alertId }', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, data: { alertId: 'alert-1' } } }));
    const result = await createPassengerRideHttpAdapter(options(impl)).reportDriverMismatch('trip-1' as TripId, 'idem-mismatch');
    assert.ok(result.ok && result.data.alertId === 'alert-1');
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/trips/trip-1/driver-mismatch');
    assert.equal(calls[0]!.method, 'POST');
    assert.equal(calls[0]!.headers['Idempotency-Key'], 'idem-mismatch');
    assert.deepEqual(calls[0]!.body, {});
  });

  test('reportDriverMismatch(): sem motorista atribuído chega como conflito com o motivo', async () => {
    const { impl } = fakeFetch(() => ({ status: 409, body: { ok: false, error: { code: 'invalid_transition', message: 'Esta corrida não tem motorista a caminho.' } } }));
    const result = await createPassengerRideHttpAdapter(options(impl)).reportDriverMismatch('trip-1' as TripId, 'k1');
    assert.ok(!result.ok && result.error.kind === 'conflict' && result.error.code === 'invalid_transition');
  });
});
