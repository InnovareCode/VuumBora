/**
 * Contrato novo do M5 (`docs/plano-m5.md` §9), fatia C0: `current()` do passageiro/motorista,
 * `DriverOfferPort.current()`, as portas novas (preferências, favorito, segurança/SOS, conexão de
 * tempo real), `failureReason` e N17 (`trips_not_available` fora da homologação). N18 (domínio) é
 * coberto em `packages/domain/test/trip-lifecycle.test.ts`.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PASSENGER_NO_SHOW_WAIT_SECONDS } from '@vuumbora/domain';
import type { TripId } from '@vuumbora/domain';
import { createMockDriverRidePort } from '../src/driver/mock-adapter';
import { createMockPassengerRidePort } from '../src/passenger/mock-adapter';
import { createTripStore } from '../src/trip/mock-store';
import { createMockRealtimeConnection } from '../src/trip/realtime-mock';
import type { Quote } from '../src/passenger/types';
import type { TripStore } from '../src/trip/mock-store';
import type { RealtimeServerEvent } from '../src/trip/types';

function createRealtimeConnectionForTest(store: TripStore, accountType: 'passenger' | 'driver', isTokenValid?: () => boolean) {
  return createMockRealtimeConnection({ store, accountType, ...(isTokenValid ? { isTokenValid } : {}) });
}

const ORIGIN = { label: 'Casa', address: 'Rua A, 1', point: { latitude: -5.791234, longitude: -35.211234 }, neighborhood: 'Tirol' };
const DESTINATION = { label: 'Trabalho', address: 'Rua B, 2', point: { latitude: -5.800987, longitude: -35.200654 }, neighborhood: 'Lagoa Nova' };
const PAYOUT = { amountCents: 1500, currency: 'BRL' as const };

function freshPassenger(now = 0, extra: Parameters<typeof createMockPassengerRidePort>[0] = {}) {
  let clockMs = now;
  return {
    advanceClock: (deltaMs: number) => {
      clockMs += deltaMs;
    },
    ...createMockPassengerRidePort({ clock: () => clockMs, ...extra }),
  };
}

function firstCategory(quote: Quote) {
  const category = quote.categories[0];
  assert.ok(category, 'cotação de apoio deveria ter ao menos uma categoria');
  return category;
}

async function quotedAndRequested(mock: ReturnType<typeof freshPassenger>, key = 'key-setup') {
  const quoteResult = await mock.port.quote({ origin: ORIGIN, destination: DESTINATION });
  assert.ok(quoteResult.ok, 'cotação de apoio deveria passar');
  const category = firstCategory(quoteResult.data);
  const requestResult = await mock.port.request({ quoteId: category.quoteId, paymentMethodId: 'test' }, key);
  assert.ok(requestResult.ok, 'pedido de apoio deveria passar');
  return requestResult.data.tripId;
}

describe('PassengerRidePort.current() — M5 §9', () => {
  test('sem nenhum pedido ainda: null', async () => {
    const mock = freshPassenger();
    const result = await mock.port.current();
    assert.ok(result.ok);
    assert.equal(result.data, null);
  });

  test('corrida não terminal: devolve o snapshot de status() mais o trajeto pedido', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    mock.control.advance(tripId, 'searching_driver');

    const current = await mock.port.current();
    const status = await mock.port.status(tripId);
    assert.ok(current.ok && status.ok);
    assert.deepEqual(current.data, { ...status.data, origin: ORIGIN, destination: DESTINATION });
    assert.ok(!('origin' in status.data), 'status() é lida em laço e não carrega endereço');
  });

  test('corrida terminal (completed/cancelled/failed): volta a null — não é mais "a atual"', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    mock.control.cancel(tripId, 'passenger');

    const result = await mock.port.current();
    assert.ok(result.ok);
    assert.equal(result.data, null);
  });

  test('um segundo pedido substitui o primeiro como "atual" — DEPOIS do primeiro terminar (I4 libera)', async () => {
    const mock = freshPassenger();
    const first = await quotedAndRequested(mock, 'key-1');
    mock.control.cancel(first, 'passenger'); // termina o 1º — só por isso o 2º pedido é aceito (I4)

    const second = await quotedAndRequested(mock, 'key-2');
    const result = await mock.port.current();
    assert.ok(result.ok);
    assert.equal(result.data?.tripId, second);
  });
});

describe('I4 — um passageiro tem no máximo uma corrida NÃO terminal (achado da Nova no C0)', () => {
  test('segunda corrida enquanto a primeira ainda está ativa: 409 active_trip_exists', async () => {
    const mock = freshPassenger();
    const first = await quotedAndRequested(mock, 'key-1');
    mock.control.advance(first, 'searching_driver'); // ainda ativa, não terminal

    const quoteResult = await mock.port.quote({ origin: ORIGIN, destination: DESTINATION });
    assert.ok(quoteResult.ok);
    const category = firstCategory(quoteResult.data);
    const second = await mock.port.request({ quoteId: category.quoteId, paymentMethodId: 'test' }, 'key-2');

    assert.equal(second.ok, false);
    if (!second.ok) assert.deepEqual(second.error, { kind: 'conflict', reason: 'active_trip_exists' });
  });

  test('current() continua devolvendo a PRIMEIRA corrida depois da recusa (o ponteiro não se move em silêncio)', async () => {
    const mock = freshPassenger();
    const first = await quotedAndRequested(mock, 'key-1');
    mock.control.advance(first, 'searching_driver');

    const quoteResult = await mock.port.quote({ origin: ORIGIN, destination: DESTINATION });
    assert.ok(quoteResult.ok);
    const category = firstCategory(quoteResult.data);
    await mock.port.request({ quoteId: category.quoteId, paymentMethodId: 'test' }, 'key-2'); // recusado (409)

    const current = await mock.port.current();
    assert.ok(current.ok);
    assert.equal(current.data?.tripId, first);
  });

  test('o bloqueio some quando a primeira termina (completed), não só quando é cancelada', async () => {
    const mock = freshPassenger();
    const first = await quotedAndRequested(mock, 'key-1');
    mock.control.advance(first, 'searching_driver');
    mock.control.advance(first, 'driver_assigned', 'driver-1');
    mock.control.advance(first, 'driver_en_route');
    mock.control.advance(first, 'driver_arrived');
    mock.control.advance(first, 'in_progress');
    mock.control.advance(first, 'completed');

    const second = await quotedAndRequested(mock, 'key-2');
    assert.ok(second);
  });
});

describe('N17 — trips_not_available fora da homologação', () => {
  test('allowUnbilledTrips padrão (true): request() funciona sem nada especial', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    assert.ok(tripId);
  });

  test('allowUnbilledTrips: false → 503 trips_not_available, ANTES de tocar a cotação/idempotência', async () => {
    const mock = freshPassenger(0, { allowUnbilledTrips: false });
    const quoteResult = await mock.port.quote({ origin: ORIGIN, destination: DESTINATION });
    assert.ok(quoteResult.ok);
    const category = firstCategory(quoteResult.data);

    const result = await mock.port.request({ quoteId: category.quoteId, paymentMethodId: 'test' }, 'key-1');
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error.kind, 'unavailable');
    assert.equal(result.error.code, 'trips_not_available');

    // Repetir com a MESMA chave continua 503 — nunca "aprende" um pedido que nunca aconteceu.
    const again = await mock.port.request({ quoteId: category.quoteId, paymentMethodId: 'test' }, 'key-1');
    assert.equal(again.ok, false);
  });
});

describe('failureReason — M5 §9/N14', () => {
  test('control.fail move para failed e o snapshot leva o motivo', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    mock.control.advance(tripId, 'searching_driver');

    const outcome = mock.control.fail(tripId, 'no_driver_found');
    assert.equal(outcome.ok, true);

    const result = await mock.port.status(tripId);
    assert.ok(result.ok);
    assert.equal(result.data.status, 'failed');
    assert.equal(result.data.failureReason, 'no_driver_found');
  });

  test('fora de failed, failureReason nem existe como chave no objeto', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    const result = await mock.port.status(tripId);
    assert.ok(result.ok);
    assert.ok(!('failureReason' in result.data));
  });

  test('control.fail recusa transição fora do grafo (ex.: completed -> failed)', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    mock.control.advance(tripId, 'searching_driver');
    mock.control.advance(tripId, 'driver_assigned', 'driver-1');
    mock.control.advance(tripId, 'driver_en_route');
    mock.control.advance(tripId, 'driver_arrived');
    mock.control.advance(tripId, 'in_progress');
    mock.control.advance(tripId, 'completed');

    const outcome = mock.control.fail(tripId, 'no_driver_found');
    assert.equal(outcome.ok, false);
  });
});

describe('FavoriteDriverPort — M5 §9 (nunca leva disponibilidade, N22)', () => {
  test('sem favorito: null, nunca 404', async () => {
    const mock = freshPassenger();
    const result = await mock.favoritePort.get();
    assert.ok(result.ok);
    assert.equal(result.data, null);
  });

  test('tentar favoritar sem corrida CONCLUÍDA com ele: 409 no_completed_trip_with_driver', async () => {
    const mock = freshPassenger();
    const result = await mock.favoritePort.set({ driverId: 'driver-nunca-andei' });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.deepEqual(result.error, { kind: 'conflict', reason: 'no_completed_trip_with_driver' });
  });

  test('depois de uma corrida CONCLUÍDA com o motorista, favoritar funciona e nunca traz disponibilidade', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    mock.control.advance(tripId, 'searching_driver');
    mock.control.advance(tripId, 'driver_assigned', 'driver-9');
    mock.control.setDriverSummary(tripId, { driverId: 'driver-9', firstName: 'Ana', plate: 'ABC1234' });
    mock.control.advance(tripId, 'driver_en_route');
    mock.control.advance(tripId, 'driver_arrived');
    mock.control.advance(tripId, 'in_progress');
    mock.control.advance(tripId, 'completed');

    const set = await mock.favoritePort.set({ driverId: 'driver-9' });
    assert.ok(set.ok);
    assert.deepEqual(set.data, { driverId: 'driver-9', firstName: 'Ana' });
    assert.ok(!('availability' in set.data) && !('online' in set.data), 'FavoriteDriver nunca leva disponibilidade (N22)');

    const got = await mock.favoritePort.get();
    assert.ok(got.ok);
    assert.deepEqual(got.data, { driverId: 'driver-9', firstName: 'Ana' });
  });

  test('clear é idempotente — sem favorito também é sucesso', async () => {
    const mock = freshPassenger();
    const result = await mock.favoritePort.clear();
    assert.ok(result.ok);
    const again = await mock.favoritePort.clear();
    assert.ok(again.ok);
  });

  test('corrida apenas CANCELADA com o motorista não conta — ainda é 409', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    mock.control.advance(tripId, 'searching_driver');
    mock.control.advance(tripId, 'driver_assigned', 'driver-9');
    mock.control.setDriverSummary(tripId, { driverId: 'driver-9', firstName: 'Ana', plate: 'ABC1234' });
    mock.control.cancel(tripId, 'passenger');

    const result = await mock.favoritePort.set({ driverId: 'driver-9' });
    assert.equal(result.ok, false);
  });
});

async function completedTripWithDriver(mock: ReturnType<typeof freshPassenger>, driverId = 'driver-9'): Promise<TripId> {
  const tripId = await quotedAndRequested(mock, `key-${driverId}`);
  mock.control.advance(tripId, 'searching_driver');
  mock.control.advance(tripId, 'driver_assigned', driverId);
  mock.control.setDriverSummary(tripId, { driverId, firstName: 'Ana', plate: 'ABC1234' });
  mock.control.advance(tripId, 'driver_en_route');
  mock.control.advance(tripId, 'driver_arrived');
  mock.control.advance(tripId, 'in_progress');
  mock.control.advance(tripId, 'completed');
  return tripId;
}

describe('PassengerRidePort.rate() — M5 §9', () => {
  test('stars fora de 1..5 (ou não inteiro): 400 validation, ANTES de tocar a corrida', async () => {
    const mock = freshPassenger();
    const tripId = await completedTripWithDriver(mock);

    const tooLow = await mock.port.rate(tripId, { stars: 0 }, 'rate-1');
    assert.equal(tooLow.ok, false);
    if (!tooLow.ok) assert.deepEqual(tooLow.error, { kind: 'validation', fields: { stars: 'stars precisa ser um inteiro de 1 a 5.' } });

    const tooHigh = await mock.port.rate(tripId, { stars: 6 }, 'rate-2');
    assert.equal(tooHigh.ok, false);

    const notInteger = await mock.port.rate(tripId, { stars: 3.5 }, 'rate-3');
    assert.equal(notInteger.ok, false);
  });

  test('corrida inexistente: 404', async () => {
    const mock = freshPassenger();
    const result = await mock.port.rate('nao-existe' as TripId, { stars: 5 }, 'rate-1');
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'not_found' });
  });

  test('corrida ainda ativa (não completed): 409 not_completed', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    mock.control.advance(tripId, 'searching_driver');

    const result = await mock.port.rate(tripId, { stars: 5 }, 'rate-1');
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'conflict', reason: 'not_completed' });
  });

  test('corrida cancelada (terminal, mas não completed): 409 not_completed', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    mock.control.cancel(tripId, 'passenger');

    const result = await mock.port.rate(tripId, { stars: 5 }, 'rate-1');
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'conflict', reason: 'not_completed' });
  });

  test('caminho feliz: avalia uma vez; avaliar de novo é 409 already_rated', async () => {
    const mock = freshPassenger();
    const tripId = await completedTripWithDriver(mock);

    const first = await mock.port.rate(tripId, { stars: 5 }, 'rate-1');
    assert.ok(first.ok);

    const second = await mock.port.rate(tripId, { stars: 1 }, 'rate-2'); // chave NOVA — não é retry, é segunda tentativa de avaliar
    assert.equal(second.ok, false);
    if (!second.ok) assert.deepEqual(second.error, { kind: 'conflict', reason: 'already_rated' });
  });

  test('favorite: true favorita o motorista da corrida no mesmo golpe', async () => {
    const mock = freshPassenger();
    const tripId = await completedTripWithDriver(mock, 'driver-fav');

    const result = await mock.port.rate(tripId, { stars: 5, favorite: true }, 'rate-1');
    assert.ok(result.ok);

    const favorite = await mock.favoritePort.get();
    assert.ok(favorite.ok);
    assert.deepEqual(favorite.data, { driverId: 'driver-fav', firstName: 'Ana' });
  });

  test('janela de 7 dias: dentro passa, depois é 409 rating_window_closed', async () => {
    let clockMs = 0;
    const mock = createMockPassengerRidePort({ clock: () => clockMs });
    const tripId = await (async () => {
      const quoteResult = await mock.port.quote({ origin: ORIGIN, destination: DESTINATION });
      assert.ok(quoteResult.ok);
      const category = firstCategory(quoteResult.data);
      const requested = await mock.port.request({ quoteId: category.quoteId, paymentMethodId: 'test' }, 'key-1');
      assert.ok(requested.ok);
      if (!requested.ok) throw new Error('setup');
      return requested.data.tripId;
    })();
    mock.control.advance(tripId, 'searching_driver');
    mock.control.advance(tripId, 'driver_assigned', 'driver-1');
    mock.control.advance(tripId, 'driver_en_route');
    mock.control.advance(tripId, 'driver_arrived');
    mock.control.advance(tripId, 'in_progress');
    mock.control.advance(tripId, 'completed'); // endedAt = instante 0

    clockMs = 6 * 24 * 60 * 60 * 1000; // 6 dias depois: ainda dentro da janela
    const withinWindow = await mock.port.rate(tripId, { stars: 4 }, 'rate-within');
    assert.ok(withinWindow.ok);

    const tripId2 = await (async () => {
      const quoteResult = await mock.port.quote({ origin: ORIGIN, destination: DESTINATION });
      assert.ok(quoteResult.ok);
      const category = firstCategory(quoteResult.data);
      const requested = await mock.port.request({ quoteId: category.quoteId, paymentMethodId: 'test' }, 'key-2');
      assert.ok(requested.ok);
      if (!requested.ok) throw new Error('setup');
      return requested.data.tripId;
    })();
    mock.control.advance(tripId2, 'searching_driver');
    mock.control.advance(tripId2, 'driver_assigned', 'driver-1');
    mock.control.advance(tripId2, 'driver_en_route');
    mock.control.advance(tripId2, 'driver_arrived');
    mock.control.advance(tripId2, 'in_progress');
    mock.control.advance(tripId2, 'completed'); // endedAt = instante de 6 dias

    clockMs += 8 * 24 * 60 * 60 * 1000; // + 8 dias depois do fim da 2ª corrida: fora da janela
    const outsideWindow = await mock.port.rate(tripId2, { stars: 4 }, 'rate-outside');
    assert.equal(outsideWindow.ok, false);
    if (!outsideWindow.ok) assert.deepEqual(outsideWindow.error, { kind: 'conflict', reason: 'rating_window_closed' });
  });
});

describe('SafetyPort (SOS) — M5 §8', () => {
  test('passageiro: corrida existente aceita o alerta; idempotência por chave (A4)', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);

    const first = await mock.safetyPort.raiseAlert(tripId, {}, 'sos-key-1');
    assert.ok(first.ok);
    const alertId = first.ok ? first.data.alertId : undefined;

    const repeat = await mock.safetyPort.raiseAlert(tripId, {}, 'sos-key-1');
    assert.ok(repeat.ok);
    assert.equal(repeat.ok ? repeat.data.alertId : undefined, alertId, 'repetir com a mesma chave não duplica o alerta');
  });

  test('mesma chave, corpo diferente: 409 conflict idempotency_key_reused (A4)', async () => {
    const mock = freshPassenger();
    const tripId = await quotedAndRequested(mock);
    const first = await mock.safetyPort.raiseAlert(tripId, {}, 'sos-key-2');
    assert.ok(first.ok);

    const differentBody = await mock.safetyPort.raiseAlert(tripId, { point: { latitude: -5.8, longitude: -35.2 } }, 'sos-key-2');
    assert.equal(differentBody.ok, false);
    if (differentBody.ok) return;
    assert.deepEqual(differentBody.error, { kind: 'conflict', reason: 'idempotency_key_reused' });
  });

  test('corrida inexistente: 404, nunca 403', async () => {
    const mock = freshPassenger();
    const result = await mock.safetyPort.raiseAlert('nao-existe' as TripId, {}, 'sos-key-3');
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.deepEqual(result.error, { kind: 'not_found' });
  });

  test('motorista: só o ATRIBUÍDO (A3) pode alertar — quem nunca foi atribuído, não', async () => {
    const store = createTripStore();
    const driverA = createMockDriverRidePort({ driverId: 'driver-A', store });
    const driverB = createMockDriverRidePort({ driverId: 'driver-B', store }); // MESMA store: a corrida existe pros dois, só não é atribuída a B
    const offer = driverA.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });

    const accepted = await driverA.offerPort.accept(offer, 'accept-1');
    assert.ok(accepted.ok);

    const fromAssigned = await driverA.safetyPort.raiseAlert(offer.tripId, {}, 'sos-driver-1');
    assert.ok(fromAssigned.ok, 'motorista atribuído pode alertar');

    const fromStranger = await driverB.safetyPort.raiseAlert(offer.tripId, {}, 'sos-driver-2');
    assert.equal(fromStranger.ok, false, 'motorista que nunca foi atribuído a esta corrida: 404, nunca vê o alerta');
  });
});

describe('DriverPreferencesPort — M5 §9', () => {
  test('set valida booleanos e devolve o que gravou', async () => {
    const mock = createMockDriverRidePort();
    const result = await mock.preferencesPort.set({ acceptsPets: true, acceptsFavorite: false });
    assert.ok(result.ok);
    assert.deepEqual(result.data, { acceptsPets: true, acceptsFavorite: false });
  });

  test('entrada não booleana: 400 validation, campo por campo', async () => {
    const mock = createMockDriverRidePort();
    const badPets = await mock.preferencesPort.set({ acceptsPets: 'sim' as unknown as boolean, acceptsFavorite: true });
    assert.equal(badPets.ok, false);
    if (!badPets.ok) {
      assert.equal(badPets.error.kind, 'validation');
      if (badPets.error.kind === 'validation') assert.ok('acceptsPets' in badPets.error.fields);
    }

    const badFavorite = await mock.preferencesPort.set({ acceptsPets: true, acceptsFavorite: 1 as unknown as boolean });
    assert.equal(badFavorite.ok, false);
    if (!badFavorite.ok) {
      assert.equal(badFavorite.error.kind, 'validation');
      if (badFavorite.error.kind === 'validation') assert.ok('acceptsFavorite' in badFavorite.error.fields);
    }
  });
});

describe('DriverOfferPort.current() / DriverTripPort.current() — M5 §9', () => {
  test('sem oferta nenhuma: null', async () => {
    const mock = createMockDriverRidePort();
    const result = await mock.offerPort.current();
    assert.ok(result.ok);
    assert.equal(result.data, null);
  });

  test('oferta criada e ainda pendente: current() devolve ela', async () => {
    const mock = createMockDriverRidePort();
    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    const result = await mock.offerPort.current();
    assert.ok(result.ok);
    assert.deepEqual(result.data, offer);
  });

  test('oferta aceita: deixa de ser "pendente" (current() volta a null) e vira a corrida ATUAL', async () => {
    const mock = createMockDriverRidePort();
    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'accept-1');

    const offerCurrent = await mock.offerPort.current();
    assert.ok(offerCurrent.ok);
    assert.equal(offerCurrent.data, null);

    const tripCurrent = await mock.tripPort.current();
    assert.ok(tripCurrent.ok);
    assert.equal(tripCurrent.data?.tripId, offer.tripId);
  });

  test('oferta expirada: current() some (current() nunca devolve lixo)', async () => {
    const mock = createMockDriverRidePort();
    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    mock.control.expireOffer(offer.offerId);
    const result = await mock.offerPort.current();
    assert.ok(result.ok);
    assert.equal(result.data, null);
  });

  test('corrida concluída: tripPort.current() volta a null (terminal não é "atual")', async () => {
    const mock = createMockDriverRidePort({ nextPickupCode: () => '1234' });
    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'accept-1');
    await mock.tripPort.arrived(offer.tripId, 'arrived-1');
    await mock.tripPort.start(offer.tripId, { pickupCode: '1234' }, 'start-1');
    await mock.tripPort.complete(offer.tripId, {}, 'complete-1');

    const result = await mock.tripPort.current();
    assert.ok(result.ok);
    assert.equal(result.data, null);
  });
});

function freshDriver(now = 0) {
  let clockMs = now;
  return {
    advanceClock: (deltaMs: number) => {
      clockMs += deltaMs;
    },
    ...createMockDriverRidePort({ clock: () => clockMs, nextPickupCode: () => '1234' }),
  };
}

describe('DriverTripPort.cancel — passenger_no_show tem janela de 5 min (M5 §7)', () => {
  test('arrived() grava arrivedAt; antes disso o campo nem existe no snapshot', async () => {
    const mock = freshDriver();
    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'accept-1');

    const beforeArrival = mock.control.snapshot(offer.tripId);
    assert.ok(beforeArrival && !('arrivedAt' in beforeArrival), 'driver_en_route ainda não tem arrivedAt');

    const arrived = await mock.tripPort.arrived(offer.tripId, 'arrived-1');
    assert.ok(arrived.ok);
    assert.equal(arrived.ok ? arrived.data.arrivedAt : undefined, new Date(0).toISOString());
  });

  test('passenger_no_show ANTES da janela: 400 validation (fields.reason: too_early), corrida continua driver_arrived', async () => {
    const mock = freshDriver();
    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'accept-1');
    await mock.tripPort.arrived(offer.tripId, 'arrived-1');

    mock.advanceClock(PASSENGER_NO_SHOW_WAIT_SECONDS * 1000 - 1); // 1 ms antes do fim da janela
    const result = await mock.tripPort.cancel(offer.tripId, { reason: 'passenger_no_show' }, 'cancel-1');
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'validation', fields: { reason: 'too_early' } });

    const status = await mock.tripPort.status(offer.tripId);
    assert.ok(status.ok);
    assert.equal(status.data.status, 'driver_arrived', 'não foi tocada pela tentativa cedo demais');
  });

  test('passenger_no_show DEPOIS da janela: aceito (cancelled)', async () => {
    const mock = freshDriver();
    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'accept-1');
    await mock.tripPort.arrived(offer.tripId, 'arrived-1');

    mock.advanceClock(PASSENGER_NO_SHOW_WAIT_SECONDS * 1000); // exatamente no fim da janela
    const result = await mock.tripPort.cancel(offer.tripId, { reason: 'passenger_no_show' }, 'cancel-1');
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.data.status, 'cancelled');
  });

  test('a MESMA idempotencyKey repetida depois da janela não fica presa no "too_early" de antes (validação fica FORA do cache)', async () => {
    const mock = freshDriver();
    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'accept-1');
    await mock.tripPort.arrived(offer.tripId, 'arrived-1');

    const early = await mock.tripPort.cancel(offer.tripId, { reason: 'passenger_no_show' }, 'mesma-chave');
    assert.equal(early.ok, false);

    mock.advanceClock(PASSENGER_NO_SHOW_WAIT_SECONDS * 1000);
    const late = await mock.tripPort.cancel(offer.tripId, { reason: 'passenger_no_show' }, 'mesma-chave');
    assert.ok(late.ok, 'a mesma chave, depois da janela, segue valendo — a recusa cedo não "gastou" a chave');
  });

  test('outro motivo (ex.: wrong_pickup) não tem janela nenhuma — cancela na hora', async () => {
    const mock = freshDriver();
    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'accept-1');
    await mock.tripPort.arrived(offer.tripId, 'arrived-1');

    const result = await mock.tripPort.cancel(offer.tripId, { reason: 'wrong_pickup' }, 'cancel-1');
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.data.status, 'cancelled');
  });
});

describe('RealtimeConnection (mock) — M5 §4.2', () => {
  test('connect(): abre e emite auth.ok com o accountType certo', () => {
    const store = createTripStore();
    const events: RealtimeServerEvent[] = [];
    const rt = createRealtimeConnectionForTest(store, 'passenger');
    rt.connection.onEvent((event) => events.push(event));
    rt.connection.connect();

    assert.equal(rt.connection.getState(), 'open');
    assert.equal(events.length, 1);
    const first = events[0];
    assert.ok(first && first.type === 'auth.ok');
    if (first?.type === 'auth.ok') assert.equal(first.accountType, 'passenger');
  });

  test('token inválido ao conectar: fecha com auth_invalid (4401), sem auth.ok', () => {
    const store = createTripStore();
    const rt = createRealtimeConnectionForTest(store, 'driver', () => false);
    const states: Array<{ state: string; reason: string | undefined }> = [];
    rt.connection.onStateChange((state, reason) => states.push({ state, reason }));
    rt.connection.connect();

    assert.equal(rt.connection.getState(), 'closed');
    assert.deepEqual(states.at(-1), { state: 'closed', reason: 'auth_invalid' });
  });

  test('subscribeTrip: entrega IMEDIATAMENTE um trip.status (B5) e depois acompanha mudanças', () => {
    const store = createTripStore();
    store.create('trip-1' as TripId, 'requested');
    const rt = createRealtimeConnectionForTest(store, 'passenger');
    rt.connection.connect(); // emite auth.ok antes de qualquer assinatura
    const events: RealtimeServerEvent[] = [];
    rt.connection.onEvent((event) => events.push(event));
    rt.connection.subscribeTrip('trip-1' as TripId);

    assert.equal(events.length, 1, 'só o trip.status imediato da assinatura (B5) — auth.ok já passou antes deste listener existir');
    const immediate = events[0];
    assert.ok(immediate && immediate.type === 'trip.status');
    if (immediate?.type === 'trip.status') {
      assert.equal(immediate.tripId, 'trip-1');
      assert.equal(immediate.seq, 0);
      assert.equal(immediate.status, 'requested');
    }

    store.setStatus('trip-1' as TripId, 'searching_driver');
    assert.equal(events.length, 2);
    const second = events[1];
    assert.ok(second && second.type === 'trip.status');
    if (second?.type === 'trip.status') assert.equal(second.status, 'searching_driver');
  });

  test('unsubscribeTrip: para de receber eventos desta corrida', () => {
    const store = createTripStore();
    store.create('trip-2' as TripId, 'requested');
    const rt = createRealtimeConnectionForTest(store, 'passenger');
    rt.connection.connect();
    const events: RealtimeServerEvent[] = [];
    rt.connection.onEvent((event) => events.push(event));
    rt.connection.subscribeTrip('trip-2' as TripId);
    rt.connection.unsubscribeTrip('trip-2' as TripId);
    store.setStatus('trip-2' as TripId, 'searching_driver');

    assert.equal(events.length, 1, 'só o trip.status imediato da assinatura — nada depois do unsubscribe');
  });

  test('control.forceClose simula fechamento do servidor (ex.: 4409 replaced)', () => {
    const store = createTripStore();
    const rt = createRealtimeConnectionForTest(store, 'driver');
    rt.connection.connect();
    rt.control.forceClose('replaced');
    assert.equal(rt.connection.getState(), 'closed');
  });

  test('close() é definitivo e cancela as assinaturas', () => {
    const store = createTripStore();
    store.create('trip-3' as TripId, 'requested');
    const rt = createRealtimeConnectionForTest(store, 'passenger');
    const events: RealtimeServerEvent[] = [];
    rt.connection.onEvent((event) => events.push(event));
    rt.connection.connect();
    rt.connection.subscribeTrip('trip-3' as TripId);
    const countBeforeClose = events.length;
    rt.connection.close();
    store.setStatus('trip-3' as TripId, 'searching_driver');

    assert.equal(events.length, countBeforeClose, 'nada chega depois do close()');
    assert.equal(rt.connection.getState(), 'closed');
  });
});

describe('RealtimeConnection do MOTORISTA — offer.created/offer.revoked chegam pela conexão (§4.2)', () => {
  test('control.offer()/accept() aparecem como offer.created/offer.revoked na realtimeConnection', async () => {
    const mock = createMockDriverRidePort();
    const events: Array<{ readonly type: string }> = [];
    mock.realtimeConnection.onEvent((event) => events.push(event));
    mock.realtimeConnection.connect();

    const offer = mock.control.offer({ pickup: ORIGIN, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    assert.ok(events.some((e) => e.type === 'offer.created'));

    mock.control.expireOffer(offer.offerId);
    assert.ok(events.some((e) => e.type === 'offer.revoked'));
  });
});
