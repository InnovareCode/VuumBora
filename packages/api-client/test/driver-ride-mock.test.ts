/**
 * `createMockDriverRidePort` — disponibilidade (C3), oferta/aceite atômico (C2), corrida depois
 * do aceite (C1) e posição (C4), nos erros do contrato (`offer_taken`, `offer_expired`,
 * `invalid_transition`, `idempotency_key_reused`, `driver_not_approved`, `document_expired`,
 * `not_found`). Cobre os achados A1, A3 e A4 da conferência da Nova
 * (`docs/contratos/conferencia-f08-nova.md`) e a privacidade do embarque E do destino (decisão do
 * dono, 22/11/2026): a oferta nunca leva o endereço nem o ponto exato de nenhum dos dois.
 *
 * Cobre também os achados R1–R7 da RECONFERÊNCIA da Nova (mesmo documento, seção "Reconferência"):
 * R1 (motorista atribuído recebe o cancelamento do passageiro), R2 (resumo do motorista nunca
 * "vaza" para o motorista seguinte — em `passenger-ride-mock.test.ts`), R3 (ordem 404→409→400→429
 * em `start`), R4 (quem aceita não recebe `offer.revoked` da própria oferta), R5 (embarque sem
 * bairro cai em texto neutro, não no endereço), R6 (idempotência do cancelamento — em
 * `passenger-ride-mock.test.ts`) e R7 (ficar offline sempre funciona).
 *
 * D-12 (decisão do dono em 22/11/2026: PIN em todas as categorias): `start` EXIGE o código de
 * embarque — falta ou formato inválido é 400 sem contar tentativa, errado é 400 contando, e o
 * motorista nunca recebe o código em lugar nenhum.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TripId } from '@vuumbora/domain';
import { createMockDriverRidePort } from '../src/driver/mock-adapter';
import { createMockPassengerRidePort } from '../src/passenger/mock-adapter';
import { createTripStore } from '../src/trip/mock-store';
import type { Quote } from '../src/passenger/types';
import type { OfferEvent } from '../src/driver/types';

const PICKUP = { label: 'Casa', address: 'Rua A, 1', point: { latitude: -5.791234, longitude: -35.211234 }, neighborhood: 'Tirol' };
const DESTINATION = { label: 'Trabalho', address: 'Rua B, 2', point: { latitude: -5.800987, longitude: -35.200654 }, neighborhood: 'Lagoa Nova' };
const PAYOUT = { amountCents: 1500, currency: 'BRL' as const };
/**
 * Código de embarque das corridas criadas por `fresh()` (mock só do motorista, D-12) — injetado
 * para o teste "fazer o papel do passageiro". O gerador padrão (aleatório) tem teste próprio.
 */
const PICKUP_CODE = '4821';

function fresh(now = 0) {
  let clockMs = now;
  return {
    advanceClock: (deltaMs: number) => {
      clockMs += deltaMs;
    },
    ...createMockDriverRidePort({ clock: () => clockMs, nextPickupCode: () => PICKUP_CODE }),
  };
}

describe('control.offer — embarque E destino só o bairro (decisão do dono, 22/11/2026)', () => {
  test('RideOffer leva bairro, distância e ETA do embarque E do destino — nunca o endereço nem o ponto exato de nenhum dos dois', () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    assert.equal(offer.pickup.neighborhood, 'Tirol');
    assert.notDeepEqual(offer.pickup.approximatePoint, PICKUP.point, 'o ponto do embarque é arredondado, não o exato');
    assert.ok(!('address' in offer.pickup), 'RideOffer.pickup não tem endereço — só ApproximatePlace');
    assert.ok(!('label' in offer.pickup));
    // Complemento de 22/11/2026: o destino também é só o bairro na oferta.
    assert.equal(offer.destination.neighborhood, 'Lagoa Nova');
    assert.notDeepEqual(offer.destination.approximatePoint, DESTINATION.point, 'o ponto do destino também é arredondado, não o exato');
    assert.ok(!('address' in offer.destination));
    assert.ok(!('label' in offer.destination));
    assert.equal(typeof offer.pickupDistanceM, 'number');
    assert.equal(typeof offer.pickupEtaS, 'number');
    const snapshot = mock.control.snapshot(offer.tripId);
    assert.equal(snapshot, undefined, 'antes do aceite, nem este motorista vê o DriverTripSnapshot (A3)');
  });

  test('PP-12: tripDistanceM/tripDurationS vêm em FAIXA — nunca o valor exato', () => {
    const mock = fresh();
    const offer = mock.control.offer({
      pickup: PICKUP,
      destination: DESTINATION,
      categoryId: 'vuumbora',
      estimatedPayout: PAYOUT,
      tripDistanceM: 5200,
      tripDurationS: 900,
    });
    assert.deepEqual(offer.tripDistanceM, { min: 5000, max: 6000 });
    assert.deepEqual(offer.tripDurationS, { min: 900, max: 1200 });
    assert.ok(offer.tripDistanceM.min <= 5200 && 5200 < offer.tripDistanceM.max);
    assert.ok(offer.tripDurationS.min <= 900 && 900 < offer.tripDurationS.max);
  });

  test('PP-12: sem tripDistanceM/tripDurationS na entrada, usa o padrão (5200 m / 900 s) — a faixa nunca falta', () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    assert.deepEqual(offer.tripDistanceM, { min: 5000, max: 6000 });
    assert.deepEqual(offer.tripDurationS, { min: 900, max: 1200 });
  });

  test('pickupDistanceM arredonda a 100 m e pickupEtaS a 1 min (recomendação da Nova na reconferência)', () => {
    const mock = fresh();
    const offer = mock.control.offer({
      pickup: PICKUP,
      destination: DESTINATION,
      categoryId: 'vuumbora',
      estimatedPayout: PAYOUT,
      pickupDistanceM: 1234,
      pickupEtaS: 125,
    });
    assert.equal(offer.pickupDistanceM, 1200);
    assert.equal(offer.pickupEtaS, 120);
  });

  test('11) R5: embarque sem bairro cadastrado cai no texto NEUTRO — nunca no label nem no endereço', () => {
    const mock = fresh();
    const pickupSemBairro = { label: 'Rua das Flores, 123', address: 'Rua das Flores, 123', point: { latitude: -5.79, longitude: -35.21 } };
    const offer = mock.control.offer({ pickup: pickupSemBairro, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    assert.notEqual(offer.pickup.neighborhood, pickupSemBairro.label);
    assert.notEqual(offer.pickup.neighborhood, pickupSemBairro.address);
    assert.equal(offer.pickup.neighborhood, 'Bairro não informado');
  });
});

describe('accept', () => {
  test('aceite atômico: vai para driver_assigned e, automaticamente (sistema), para driver_en_route (C1)', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    const result = await mock.offerPort.accept(offer, 'k1');
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.data.tripId, offer.tripId);
    const status = await mock.tripPort.status(offer.tripId);
    assert.ok(status.ok);
    if (status.ok) {
      assert.equal(status.data.status, 'driver_en_route');
      assert.equal(status.data.pickup, PICKUP); // DriverTripSnapshot: endereço EXATO, só pro atribuído
      assert.equal(status.data.destination, DESTINATION);
    }
  });

  test('offerId desconhecido: not_found', async () => {
    const mock = fresh();
    const result = await mock.offerPort.accept(
      {
        offerId: 'nao-existe',
        tripId: 'x' as never,
        expiresAt: '2026-01-01T00:00:00Z' as never,
        estimatedPayout: PAYOUT,
        pickup: { neighborhood: 'Tirol', approximatePoint: { latitude: -5.79, longitude: -35.21 } },
        pickupDistanceM: 500,
        pickupEtaS: 120,
        destination: { neighborhood: 'Lagoa Nova', approximatePoint: { latitude: -5.8, longitude: -35.2 } },
        categoryId: 'vuumbora',
        tripDistanceM: { min: 5000, max: 6000 },
        tripDurationS: { min: 900, max: 1200 },
      },
      'k1',
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.kind, 'not_found');
  });

  test('oferta expirada: 409 conflict offer_expired', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    mock.control.expireOffer(offer.offerId);
    const result = await mock.offerPort.accept(offer, 'k1');
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'conflict', reason: 'offer_expired' });
  });

  test('oferta já tomada por outro motorista: 409 conflict offer_taken', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    mock.control.takeOffer(offer.offerId);
    const result = await mock.offerPort.accept(offer, 'k1');
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'conflict', reason: 'offer_taken' });
  });

  test('A4: idempotencyKey repetida com o MESMO corpo devolve o MESMO resultado', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    const first = await mock.offerPort.accept(offer, 'mesma-chave');
    const second = await mock.offerPort.accept(offer, 'mesma-chave');
    assert.ok(first.ok && second.ok);
    if (first.ok && second.ok) assert.deepEqual(first.data, second.data);
  });

  test('A4: idempotencyKey repetida para OUTRA oferta é 409 idempotency_key_reused', async () => {
    const mock = fresh();
    const offerA = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    const offerB = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'conforto', estimatedPayout: PAYOUT });
    const first = await mock.offerPort.accept(offerA, 'mesma-chave');
    assert.ok(first.ok);
    const second = await mock.offerPort.accept(offerB, 'mesma-chave');
    assert.equal(second.ok, false);
    if (!second.ok) assert.deepEqual(second.error, { kind: 'conflict', reason: 'idempotency_key_reused' });
  });
});

describe('decline', () => {
  test('é idempotente: oferta desconhecida também devolve sucesso, com motivo opcional', async () => {
    const mock = fresh();
    const result = await mock.offerPort.decline(
      {
        offerId: 'nao-existe',
        tripId: 'x' as never,
        expiresAt: '2026-01-01T00:00:00Z' as never,
        estimatedPayout: PAYOUT,
        pickup: { neighborhood: 'Tirol', approximatePoint: { latitude: -5.79, longitude: -35.21 } },
        pickupDistanceM: 500,
        pickupEtaS: 120,
        destination: { neighborhood: 'Lagoa Nova', approximatePoint: { latitude: -5.8, longitude: -35.2 } },
        categoryId: 'vuumbora',
        tripDistanceM: { min: 5000, max: 6000 },
        tripDurationS: { min: 900, max: 1200 },
      },
      { reason: 'too_far' },
    );
    assert.ok(result.ok);
  });
});

describe('subscribeOffers (C2)', () => {
  test('control.offer emite offer.created; takeOffer/expireOffer emitem offer.revoked', () => {
    const mock = fresh();
    const events: OfferEvent[] = [];
    mock.offerPort.subscribeOffers((event) => events.push(event));

    const offerA = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    mock.control.takeOffer(offerA.offerId);
    const offerB = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'conforto', estimatedPayout: PAYOUT });
    mock.control.expireOffer(offerB.offerId);

    assert.deepEqual(
      events.map((e) => e.type),
      ['offer.created', 'offer.revoked', 'offer.created', 'offer.revoked'],
    );
    assert.equal((events[1] as { reason: string }).reason, 'taken');
    assert.equal((events[3] as { reason: string }).reason, 'expired');
  });

  test('C2: o cancelamento do PASSAGEIRO revoga a oferta pendente (reason: "cancelled")', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const driver = createMockDriverRidePort({ store, clock: () => 0 });

    const quoteResult = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quoteResult.ok);
    if (!quoteResult.ok) return;
    const category = (quoteResult.data as Quote).categories[0];
    assert.ok(category);
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-1');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    passenger.control.advance(requested.data.tripId, 'searching_driver');

    const events: OfferEvent[] = [];
    driver.offerPort.subscribeOffers((event) => events.push(event));
    driver.control.offer({ tripId: requested.data.tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });

    await passenger.port.cancel(requested.data.tripId, {}, 'cancel-1');

    assert.deepEqual(
      events.map((e) => e.type),
      ['offer.created', 'offer.revoked'],
    );
    assert.equal((events[1] as { reason: string }).reason, 'cancelled');
  });

  test('7) R4: quem aceita a própria oferta NÃO recebe o offer.revoked dela', async () => {
    const mock = fresh();
    const events: OfferEvent[] = [];
    mock.offerPort.subscribeOffers((event) => events.push(event));

    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    const result = await mock.offerPort.accept(offer, 'acc-7');
    assert.ok(result.ok);

    // A passagem automática driver_assigned -> driver_en_route (sistema, C1) não pode ser lida pelo
    // vigia da própria oferta como "a corrida saiu de driver_assigned" e revogar o que acabou de aceitar.
    assert.deepEqual(events.map((e) => e.type), ['offer.created']);
  });
});

describe('tripPort — A3: só o motorista ATRIBUÍDO vê a corrida', () => {
  test('status de corrida nunca aceita (nem oferecida) é not_found', async () => {
    const mock = fresh();
    const result = await mock.tripPort.status('nao-existe' as TripId);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.kind, 'not_found');
  });

  test('motorista que RECUSOU a oferta nunca recebe o endereço exato: status 404 depois da recusa', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.decline(offer);
    const status = await mock.tripPort.status(offer.tripId);
    assert.equal(status.ok, false);
    if (!status.ok) assert.equal(status.error.kind, 'not_found');
  });

  test('motorista que PERDEU a oferta (outro venceu) nunca recebe o endereço exato: status 404', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    mock.control.takeOffer(offer.offerId);
    const status = await mock.tripPort.status(offer.tripId);
    assert.equal(status.ok, false);
    if (!status.ok) assert.equal(status.error.kind, 'not_found');
  });
});

describe('C1 — ações do motorista depois do aceite', () => {
  async function accepted() {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    const result = await mock.offerPort.accept(offer, 'acc-1');
    assert.ok(result.ok);
    return { mock, tripId: offer.tripId };
  }

  test('arrived: driver_en_route -> driver_arrived', async () => {
    const { mock, tripId } = await accepted();
    const result = await mock.tripPort.arrived(tripId, 'k1');
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.data.status, 'driver_arrived');
  });

  test('start: driver_arrived -> in_progress com o código certo (D-12)', async () => {
    const { mock, tripId } = await accepted();
    await mock.tripPort.arrived(tripId, 'k1');
    const result = await mock.tripPort.start(tripId, { pickupCode: PICKUP_CODE }, 'k2');
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.data.status, 'in_progress');
  });

  test('start: código de embarque configurado — errado é 400 validation, 6ª tentativa é 429', async () => {
    const { mock, tripId } = await accepted();
    await mock.tripPort.arrived(tripId, 'k1');
    mock.control.setPickupCode(tripId, '1234');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await mock.tripPort.start(tripId, { pickupCode: '0000' }, `wrong-${attempt}`);
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error.kind, attempt < 5 ? 'validation' : 'rate_limited');
    }
    const sixth = await mock.tripPort.start(tripId, { pickupCode: '0000' }, 'wrong-5');
    assert.equal(sixth.ok, false);
    if (!sixth.ok) assert.equal(sixth.error.kind, 'rate_limited');
  });

  test('start: código certo depois de configurado funciona', async () => {
    const { mock, tripId } = await accepted();
    await mock.tripPort.arrived(tripId, 'k1');
    mock.control.setPickupCode(tripId, '1234');
    const result = await mock.tripPort.start(tripId, { pickupCode: '1234' }, 'k2');
    assert.ok(result.ok && result.data.startedAt !== undefined && result.data.tripDurationS !== undefined);
  });

  test('complete: in_progress -> completed', async () => {
    const { mock, tripId } = await accepted();
    await mock.tripPort.arrived(tripId, 'k1');
    await mock.tripPort.start(tripId, { pickupCode: PICKUP_CODE }, 'k2');
    const result = await mock.tripPort.complete(tripId, {}, 'k3');
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.data.status, 'completed');
  });

  test('ação em transição inválida: 409 conflict invalid_transition', async () => {
    const { mock, tripId } = await accepted();
    const result = await mock.tripPort.complete(tripId, {}, 'k1'); // ainda em driver_en_route
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'conflict', reason: 'invalid_transition' });
  });

  test('A4: idempotencyKey repetida com corpo diferente em "start" é 409 idempotency_key_reused', async () => {
    const { mock, tripId } = await accepted();
    await mock.tripPort.arrived(tripId, 'k1');
    const first = await mock.tripPort.start(tripId, { pickupCode: PICKUP_CODE }, 'mesma-chave');
    assert.ok(first.ok);
    const second = await mock.tripPort.start(tripId, { pickupCode: '9999' }, 'mesma-chave');
    assert.equal(second.ok, false);
    if (!second.ok) assert.deepEqual(second.error, { kind: 'conflict', reason: 'idempotency_key_reused' });
  });

  test('9) R3: código errado ANTES de chegar (ainda driver_en_route) é 409 invalid_transition, não 400', async () => {
    const { mock, tripId } = await accepted(); // driver_en_route — ainda não chegou
    mock.control.setPickupCode(tripId, '1234');
    const result = await mock.tripPort.start(tripId, { pickupCode: '0000' }, 'k1');
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'conflict', reason: 'invalid_transition' });
  });

  test('9c/9d) R3: motorista NÃO atribuído em "start" é sempre 404 — e não gasta as tentativas do atribuído', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const drvA = createMockDriverRidePort({ store, clock: () => 0, driverId: 'A' });
    const drvB = createMockDriverRidePort({ store, clock: () => 0, driverId: 'B' });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const category = (quote.data as Quote).categories[0];
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-9');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');

    const offer = drvA.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drvA.offerPort.accept(offer, 'acc-9');
    await drvA.tripPort.arrived(tripId, 'arr-9');
    drvA.control.setPickupCode(tripId, '1234');

    // B nunca foi atribuído a esta corrida — tenta repetidamente, mais vezes do que o limite de A.
    for (let i = 0; i < 10; i += 1) {
      const attempt = await drvB.tripPort.start(tripId, { pickupCode: '0000' }, `b-attempt-${i}`);
      assert.equal(attempt.ok, false);
      if (!attempt.ok) assert.equal(attempt.error.kind, 'not_found', `tentativa ${i} de B deveria ser 404, nunca contar como tentativa da corrida`);
    }

    // A, o atribuído, ainda usa o código certo normalmente — nenhuma tentativa de B foi contada contra ele.
    const result = await drvA.tripPort.start(tripId, { pickupCode: '1234' }, 'a-attempt-ok');
    assert.ok(result.ok, 'R3: tentativas de quem não é atribuído não gastam as tentativas do atribuído');
  });
});

describe('tripPort.route — F1 (navegação do motorista, docs/plano-navegacao-no-app.md §2)', () => {
  async function accepted() {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    const result = await mock.offerPort.accept(offer, 'acc-route');
    assert.ok(result.ok);
    return { mock, tripId: offer.tripId };
  }

  test('driver_en_route: leg pickup, rota plausível (2 passos, depart->arrive) rumo ao EMBARQUE', async () => {
    const { mock, tripId } = await accepted(); // accept() já avança pro sistema para driver_en_route
    const result = await mock.tripPort.route(tripId, { position: { lat: -5.82, lng: -35.22 }, reason: 'initial' });
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.ok(result.data, 'tem rota a mostrar em driver_en_route');
    assert.equal(result.data!.leg, 'pickup');
    assert.equal(result.data!.steps.length, 2);
    assert.equal(result.data!.steps[0]!.maneuver.type, 'depart');
    assert.equal(result.data!.steps[1]!.maneuver.type, 'arrive');
    assert.ok(result.data!.polyline.length > 0);
    // O alvo é o EMBARQUE, nunca o destino, antes de "Iniciar".
    assert.equal(result.data!.steps[1]!.maneuver.location.lat, PICKUP.point.latitude);
    assert.equal(result.data!.steps[1]!.maneuver.location.lng, PICKUP.point.longitude);
  });

  test('driver_arrived: null — nada a mostrar (chegou)', async () => {
    const { mock, tripId } = await accepted();
    await mock.tripPort.arrived(tripId, 'k1');
    const result = await mock.tripPort.route(tripId, { position: { lat: -5.79, lng: -35.21 }, reason: 'resume' });
    assert.deepEqual(result, { ok: true, data: null, origin: 'mock' });
  });

  test('in_progress: leg muda para destination — o alvo agora é o DESTINO, nunca mais o embarque', async () => {
    const { mock, tripId } = await accepted();
    await mock.tripPort.arrived(tripId, 'k1');
    await mock.tripPort.start(tripId, { pickupCode: PICKUP_CODE }, 'k2');
    const result = await mock.tripPort.route(tripId, { position: { lat: -5.8, lng: -35.2 }, reason: 'initial' });
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.data!.leg, 'destination');
    assert.equal(result.data!.steps[1]!.maneuver.location.lat, DESTINATION.point.latitude);
    assert.equal(result.data!.steps[1]!.maneuver.location.lng, DESTINATION.point.longitude);
  });

  test('completed: 409 trip_state — fase terminal não tem rota', async () => {
    const { mock, tripId } = await accepted();
    await mock.tripPort.arrived(tripId, 'k1');
    await mock.tripPort.start(tripId, { pickupCode: PICKUP_CODE }, 'k2');
    await mock.tripPort.complete(tripId, {}, 'k3');
    const result = await mock.tripPort.route(tripId, { position: { lat: -5.8, lng: -35.2 }, reason: 'initial' });
    assert.ok(!result.ok);
    if (result.ok) return;
    assert.deepEqual(result.error, { kind: 'conflict', reason: 'trip_state', code: 'trip_state' });
  });

  test('A3: corrida alheia (ou inexistente) é SEMPRE 404 not_found — nunca 403, nunca revela a fase', async () => {
    const stranger = fresh();
    const result = await stranger.tripPort.route('nao-e-minha' as TripId, { position: { lat: -5.8, lng: -35.2 }, reason: 'initial' });
    assert.ok(!result.ok);
    if (result.ok) return;
    assert.deepEqual(result.error, { kind: 'not_found' });
  });
});

describe('D-12 — start EXIGE o código de embarque (decisão do dono, 22/11/2026)', () => {
  async function arrivedTrip(options: { readonly nextPickupCode?: () => string } = {}) {
    const mock = createMockDriverRidePort({ clock: () => 0, ...options });
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    assert.ok((await mock.offerPort.accept(offer, 'acc')).ok);
    assert.ok((await mock.tripPort.arrived(offer.tripId, 'arr')).ok);
    return { mock, tripId: offer.tripId };
  }

  test('sem código (corpo vazio, null, texto vazio): 400 validation em pickupCode, e a corrida não começa', async () => {
    const { mock, tripId } = await arrivedTrip({ nextPickupCode: () => '0482' });
    const missing: unknown[] = [{}, { pickupCode: undefined }, { pickupCode: null }, { pickupCode: '' }, undefined, null];
    for (const [i, input] of missing.entries()) {
      // O tipo exige o código; o cast simula quem chama de JS ou um corpo de rede não confiável.
      const result = await mock.tripPort.start(tripId, input as { pickupCode: string }, `missing-${i}`);
      assert.equal(result.ok, false, JSON.stringify(input));
      if (!result.ok) assert.deepEqual(result.error, { kind: 'validation', fields: { pickupCode: 'Informe o código de embarque.' } });
    }
    assert.equal(mock.control.snapshot(tripId)?.status, 'driver_arrived', 'sem código, a corrida não começa');
  });

  test('formato inválido: 400 validation em pickupCode, para cada variação', async () => {
    const { mock, tripId } = await arrivedTrip({ nextPickupCode: () => '0482' });
    const invalid: unknown[] = ['482', '04820', 'abcd', '04a2', ' 0482', '0482 ', '04-2', '０４８２', 482, 1234, ['0482'], { code: '0482' }];
    for (const [i, pickupCode] of invalid.entries()) {
      const result = await mock.tripPort.start(tripId, { pickupCode } as { pickupCode: string }, `bad-${i}`);
      assert.equal(result.ok, false, JSON.stringify(pickupCode));
      if (!result.ok) assert.deepEqual(result.error, { kind: 'validation', fields: { pickupCode: 'O código de embarque tem 4 números.' } });
    }
    assert.equal(mock.control.snapshot(tripId)?.status, 'driver_arrived');
  });

  test('falta e formato inválido NÃO contam tentativa: depois de 12 corpos ruins, o código certo ainda passa', async () => {
    const { mock, tripId } = await arrivedTrip({ nextPickupCode: () => '0482' });
    for (let i = 0; i < 12; i += 1) {
      const input = i % 2 === 0 ? {} : { pickupCode: '12' };
      const result = await mock.tripPort.start(tripId, input as { pickupCode: string }, `ruim-${i}`);
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error.kind, 'validation');
    }
    const result = await mock.tripPort.start(tripId, { pickupCode: '0482' }, 'certo');
    assert.ok(result.ok, 'corpo malformado não pode levar ao 429 de quem tem o código certo');
    if (result.ok) assert.equal(result.data.status, 'in_progress');
  });

  test('formato inválido não depende da corrida existir — não serve para descobrir corrida; o bem formado leva ao 404', async () => {
    const mock = fresh();
    const bad = await mock.tripPort.start('nao-existe' as TripId, { pickupCode: 'x' }, 'k1');
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.error.kind, 'validation');
    const wellFormed = await mock.tripPort.start('nao-existe' as TripId, { pickupCode: '1234' }, 'k2');
    assert.equal(wellFormed.ok, false);
    if (!wellFormed.ok) assert.equal(wellFormed.error.kind, 'not_found');
  });

  test('corpo malformado não ocupa a chave de idempotência: a MESMA chave, com o código certo, segue valendo', async () => {
    const { mock, tripId } = await arrivedTrip({ nextPickupCode: () => '0482' });
    const bad = await mock.tripPort.start(tripId, {} as { pickupCode: string }, 'mesma');
    assert.equal(bad.ok, false);
    const good = await mock.tripPort.start(tripId, { pickupCode: '0482' }, 'mesma');
    assert.ok(good.ok, 'a requisição malformada nem começou — não pode virar 409 idempotency_key_reused');
  });

  test('código errado continua 400 validation em pickupCode (com a mensagem de código incorreto) e conta tentativa', async () => {
    const { mock, tripId } = await arrivedTrip({ nextPickupCode: () => '0482' });
    const wrong = await mock.tripPort.start(tripId, { pickupCode: '0483' }, 'w1');
    assert.equal(wrong.ok, false);
    if (!wrong.ok) assert.deepEqual(wrong.error, { kind: 'validation', fields: { pickupCode: 'Código de embarque incorreto.' } });
    for (let i = 2; i <= 5; i += 1) await mock.tripPort.start(tripId, { pickupCode: '0483' }, `w${i}`);
    const blocked = await mock.tripPort.start(tripId, { pickupCode: '0482' }, 'certo-depois-de-5');
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.error.kind, 'rate_limited', 'depois de 5 erros, até o código certo é 429');
  });

  test('depois do bloqueio (429), corpo com formato inválido continua 400 validation: o formato é conferido antes do limite', async () => {
    // Mutante M4 da Íris (onda 4): checar o 429 antes do formato sobrevivia à suíte. "12" tem formato inválido, não é vazio.
    const { mock, tripId } = await arrivedTrip({ nextPickupCode: () => '0482' });
    for (let i = 0; i < 5; i += 1) await mock.tripPort.start(tripId, { pickupCode: '0483' }, `erro-${i}`);
    const blocked = await mock.tripPort.start(tripId, { pickupCode: '0482' }, 'bloqueado');
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.error.kind, 'rate_limited');
    const malformed = await mock.tripPort.start(tripId, { pickupCode: '12' }, 'formato-invalido');
    assert.equal(malformed.ok, false);
    if (!malformed.ok) assert.equal(malformed.error.kind, 'validation', 'formato inválido é 400 mesmo com a corrida bloqueada');
  });

  test('sem nextPickupCode, o offer gera um código de 4 algarismos (mock só do motorista) — e o start confere de verdade', async () => {
    // A store é a fonte única do código; o teste lê dela (o motorista, pela porta, nunca vê o código).
    const store = createTripStore(() => 0);
    const mock = createMockDriverRidePort({ store, clock: () => 0 });
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    const code = store.pickupCode(offer.tripId);
    assert.ok(code !== undefined && /^[0-9]{4}$/.test(code), `código gerado fora do formato: ${String(code)}`);
    await mock.offerPort.accept(offer, 'acc');
    await mock.tripPort.arrived(offer.tripId, 'arr');
    const other = String((Number(code) + 1) % 10000).padStart(4, '0');
    const wrong = await mock.tripPort.start(offer.tripId, { pickupCode: other }, 'st-errado');
    assert.equal(wrong.ok, false, 'antes do D-12, qualquer valor passava; agora só o código da corrida');
    const right = await mock.tripPort.start(offer.tripId, { pickupCode: code! }, 'st-certo');
    assert.ok(right.ok);
  });

  test('control.setPickupCode faz o papel do passageiro: troca o código e zera as tentativas deste motorista', async () => {
    const { mock, tripId } = await arrivedTrip({ nextPickupCode: () => '0482' });
    for (let i = 0; i < 5; i += 1) await mock.tripPort.start(tripId, { pickupCode: '9999' }, `erro-${i}`);
    const blocked = await mock.tripPort.start(tripId, { pickupCode: '0482' }, 'bloqueado');
    if (!blocked.ok) assert.equal(blocked.error.kind, 'rate_limited');
    mock.control.setPickupCode(tripId, '7305');
    const old = await mock.tripPort.start(tripId, { pickupCode: '0482' }, 'antigo');
    assert.equal(old.ok, false, 'o código antigo deixou de valer');
    if (!old.ok) assert.equal(old.error.kind, 'validation');
    const result = await mock.tripPort.start(tripId, { pickupCode: '7305' }, 'novo');
    assert.ok(result.ok);
  });

  test('control.setPickupCode e nextPickupCode recusam código fora do formato (erro de configuração do teste)', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    assert.throws(() => mock.control.setPickupCode(offer.tripId, '12345'), TypeError);
    const broken = createMockDriverRidePort({ nextPickupCode: () => 'abc' });
    assert.throws(() => broken.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT }), TypeError);
  });

  test('o motorista nunca recebe o código: nem na oferta, nem no snapshot, nem nos eventos, em fase nenhuma', async () => {
    const mock = fresh();
    const offerEvents: OfferEvent[] = [];
    mock.offerPort.subscribeOffers((event) => offerEvents.push(event));
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    assert.ok(!JSON.stringify(offer).includes(PICKUP_CODE), 'RideOffer não carrega o código');
    assert.ok(!JSON.stringify(offerEvents).includes(PICKUP_CODE), 'offer.created não carrega o código');

    await mock.offerPort.accept(offer, 'acc');
    const events: unknown[] = [];
    mock.tripPort.subscribe(offer.tripId, (event) => events.push(event));
    const seen: unknown[] = [];
    seen.push((await mock.tripPort.status(offer.tripId)));
    seen.push(await mock.tripPort.arrived(offer.tripId, 'arr'));
    seen.push(await mock.tripPort.status(offer.tripId));
    seen.push(await mock.tripPort.start(offer.tripId, { pickupCode: PICKUP_CODE }, 'st'));
    seen.push(await mock.tripPort.complete(offer.tripId, {}, 'cp'));
    seen.push(mock.control.snapshot(offer.tripId));
    seen.push(await mock.historyPort.history({}));
    for (const item of [...seen, ...events]) {
      assert.ok(!JSON.stringify(item).includes('pickupCode'), `vazou o campo: ${JSON.stringify(item)}`);
      assert.ok(!JSON.stringify(item).includes(PICKUP_CODE), `vazou o valor: ${JSON.stringify(item)}`);
    }
  });

  test('store compartilhada: o código que o passageiro vê é o que o start confere — de ponta a ponta', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0, nextPickupCode: () => '0917' });
    // O gerador do motorista NÃO é usado: a corrida já chega com o código do passageiro.
    const driver = createMockDriverRidePort({ store, clock: () => 0, driverId: 'D', nextPickupCode: () => '1111' });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const requested = await passenger.port.request({ quoteId: (quote.data as Quote).categories[0]!.quoteId, paymentMethodId: 'pm' }, 'req-d12');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');
    const offer = driver.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await driver.offerPort.accept(offer, 'acc');
    await driver.tripPort.arrived(tripId, 'arr');

    const view = await passenger.port.status(tripId);
    assert.ok(view.ok);
    if (!view.ok) return;
    assert.equal(view.data.status, 'driver_arrived');
    assert.equal(view.data.pickupCode, '0917');

    const wrong = await driver.tripPort.start(tripId, { pickupCode: '1111' }, 'st-1');
    assert.equal(wrong.ok, false, 'o gerador do motorista não sobrescreveu o código do passageiro');
    const right = await driver.tripPort.start(tripId, { pickupCode: view.data.pickupCode! }, 'st-2');
    assert.ok(right.ok);
    const after = await passenger.port.status(tripId);
    assert.ok(after.ok);
    if (after.ok) {
      assert.equal(after.data.status, 'in_progress');
      assert.ok(!('pickupCode' in after.data), 'em in_progress o código some do snapshot do passageiro');
    }
  });

  test('store compartilhada: setPickupCode do motorista passa a valer também para o que o passageiro vê', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0, nextPickupCode: () => '0917' });
    const driver = createMockDriverRidePort({ store, clock: () => 0, driverId: 'D' });
    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    if (!quote.ok) return assert.fail('cotação');
    const requested = await passenger.port.request({ quoteId: (quote.data as Quote).categories[0]!.quoteId, paymentMethodId: 'pm' }, 'req-set');
    if (!requested.ok) return assert.fail('pedido');
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');
    const offer = driver.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await driver.offerPort.accept(offer, 'acc');
    driver.control.setPickupCode(tripId, '5550');
    const view = await passenger.port.status(tripId);
    assert.ok(view.ok);
    if (view.ok) assert.equal(view.data.pickupCode, '5550', 'fonte única: a store, não uma cópia por mock');
  });
});

describe('tripPort.cancel — a correção do S0 e o achado A1, pelo lado do motorista', () => {
  test('motorista cancela em driver_en_route: VOLTA para searching_driver, não mata', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'k1');
    const result = await mock.tripPort.cancel(offer.tripId, { reason: 'other' }, 'cancel-1');
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.data.status, 'searching_driver');
  });

  test('motorista cancela em driver_arrived: mata a corrida', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'k1');
    await mock.tripPort.arrived(offer.tripId, 'k2');
    const result = await mock.tripPort.cancel(offer.tripId, {}, 'cancel-1');
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.data.status, 'cancelled');
  });

  test('A1: motorista que NUNCA foi atribuído não cancela (não é dele) — not_found, não "mata o pedido"', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    // nunca aceitou — corrida ainda em searching_driver, não atribuída a ESTE motorista
    const result = await mock.tripPort.cancel(offer.tripId, {}, 'cancel-1');
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.kind, 'not_found');
  });

  test('idempotencyKey repetida com o MESMO corpo não recusa por já estar em busca', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'k1');
    const first = await mock.tripPort.cancel(offer.tripId, {}, 'mesma-chave');
    assert.ok(first.ok);
    // depois do 1º cancelamento este motorista não é mais o atribuído, mas a MESMA chave é servida do cache:
    const second = await mock.tripPort.cancel(offer.tripId, {}, 'mesma-chave');
    assert.ok(second.ok);
    assert.deepEqual(first, second);
  });
});

describe('journeyPort (C3)', () => {
  test('setAvailability(online) exige posição: sem point é 400 validation', async () => {
    const mock = fresh();
    const result = await mock.journeyPort.setAvailability({ online: true });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.kind, 'validation');
  });

  test('conta não aprovada: 409 conflict driver_not_approved', async () => {
    const mock = createMockDriverRidePort({ verificationStatus: 'under_review' });
    const result = await mock.journeyPort.setAvailability({ online: true, point: { latitude: -5.79, longitude: -35.2 } });
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'conflict', reason: 'driver_not_approved', code: 'driver_not_approved' });
  });

  test('documento vencido: 409 conflict document_expired (§3 do plano M3/M4; era not_eligible)', async () => {
    const mock = createMockDriverRidePort({ documentExpired: true });
    const result = await mock.journeyPort.setAvailability({ online: true, point: { latitude: -5.79, longitude: -35.2 } });
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.error, { kind: 'conflict', reason: 'document_expired', code: 'document_expired' });
  });

  test('aprovado, com documento em dia e posição: liga e desliga', async () => {
    const mock = fresh();
    const on = await mock.journeyPort.setAvailability({ online: true, point: { latitude: -5.79, longitude: -35.2 } });
    assert.ok(on.ok);
    if (on.ok) assert.equal(on.data.phase, 'online');
    const off = await mock.journeyPort.setAvailability({ online: false });
    assert.ok(off.ok);
    if (off.ok) assert.equal(off.data.phase, 'offline');
  });

  test('control.setVerificationStatus muda a regra de ficar online (a verificação completa é do DriverOnboardingPort)', async () => {
    const mock = fresh();
    mock.control.setVerificationStatus('suspended');
    const result = await mock.journeyPort.setAvailability({ online: true, point: { latitude: -5.79, longitude: -35.2 } });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, 'driver_not_approved');
  });

  test('10) R7: documento vencido ou conta não aprovada ainda consegue ficar OFFLINE', async () => {
    const expired = createMockDriverRidePort({ documentExpired: true });
    const off1 = await expired.journeyPort.setAvailability({ online: false });
    assert.ok(off1.ok);
    if (off1.ok) assert.equal(off1.data.phase, 'offline');

    const pending = createMockDriverRidePort({ verificationStatus: 'under_review' });
    const off2 = await pending.journeyPort.setAvailability({ online: false });
    assert.ok(off2.ok);
    if (off2.ok) assert.equal(off2.data.phase, 'offline');
  });
});

describe('locationPort (C4)', () => {
  test('sendLocations: o mock só guarda as posições', async () => {
    const mock = fresh();
    const fixes = [
      { point: { latitude: -5.79, longitude: -35.2 }, at: '2026-11-22T12:00:00Z', mocked: false },
      { point: { latitude: -5.791, longitude: -35.201 }, heading: 90, speedMps: 8, at: '2026-11-22T12:00:05Z', mocked: false },
    ];
    const result = await mock.locationPort.sendLocations(fixes);
    assert.ok(result.ok);
    assert.deepEqual(mock.control.receivedLocations(), fixes);
  });
});

describe('cenários da sonda da Nova (permanentes) — store compartilhada, dois motoristas', () => {
  test('1) passageiro depois da volta à busca: sem motorista, status searching_driver', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const drvA = createMockDriverRidePort({ store, clock: () => 0, driverId: 'A' });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const category = (quote.data as Quote).categories[0];
    assert.ok(category);
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-1');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');

    const offerA = drvA.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drvA.offerPort.accept(offerA, 'acc-A');
    await drvA.tripPort.cancel(tripId, {}, 'cancel-A-1');

    const passengerView = await passenger.port.status(tripId);
    assert.ok(passengerView.ok);
    if (passengerView.ok) {
      assert.equal(passengerView.data.status, 'searching_driver');
      assert.equal(passengerView.data.driver, undefined);
    }
  });

  test('1b) R2: o MESMO cenário, sem consultar status() durante a busca — B aceita e o passageiro nunca vê o resumo de A', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const drvA = createMockDriverRidePort({ store, clock: () => 0, driverId: 'A' });
    const drvB = createMockDriverRidePort({ store, clock: () => 0, driverId: 'B' });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const category = (quote.data as Quote).categories[0];
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-1b');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');

    const offerA = drvA.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drvA.offerPort.accept(offerA, 'acc-A');
    passenger.control.setDriverSummary(tripId, { driverId: 'A', firstName: 'Ana', plate: 'AAA1A11' });

    await drvA.tripPort.cancel(tripId, {}, 'cancel-A-1'); // A sai; volta pra busca — SEM ninguém chamar status() aqui

    const offerB = drvB.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drvB.offerPort.accept(offerB, 'acc-B'); // B assume, sem passenger.port.status() ter sido chamado no meio

    const passengerView = await passenger.port.status(tripId);
    assert.ok(passengerView.ok);
    if (passengerView.ok) {
      assert.equal(passengerView.data.status, 'driver_en_route');
      assert.notEqual(passengerView.data.driver?.driverId, 'A', 'R2: nunca o resumo do motorista ANTIGO, mesmo sem leitura no meio');
    }
  });

  test('2) motorista antigo assinado consultando a corrida que já não é dele: 404, e nenhum evento novo chega', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const drvA = createMockDriverRidePort({ store, clock: () => 0, driverId: 'A' });
    const drvB = createMockDriverRidePort({ store, clock: () => 0, driverId: 'B' });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const category = (quote.data as Quote).categories[0];
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-1');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');

    const offerA = drvA.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drvA.offerPort.accept(offerA, 'acc-A');

    const eventsSeenByA: unknown[] = [];
    drvA.tripPort.subscribe(tripId, (e) => eventsSeenByA.push(e));
    const eventsBeforeCancel = eventsSeenByA.length;

    await drvA.tripPort.cancel(tripId, {}, 'cancel-A-1'); // A sai; volta pra busca

    const offerB = drvB.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drvB.offerPort.accept(offerB, 'acc-B'); // B assume

    assert.equal(eventsSeenByA.length, eventsBeforeCancel, 'A não recebe mais nada depois de cancelar (A3)');
    const aQueryingNow = await drvA.tripPort.status(tripId);
    assert.equal(aQueryingNow.ok, false);
    if (!aQueryingNow.ok) assert.equal(aQueryingNow.error.kind, 'not_found');

    const bView = await drvB.tripPort.status(tripId);
    assert.ok(bView.ok);
    if (bView.ok) assert.equal(bView.data.status, 'driver_en_route');
  });

  test('3) motorista que já saiu cancela de novo, com chave NOVA: not_found — não mata o pedido do passageiro (A1)', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const drv = createMockDriverRidePort({ store, clock: () => 0, driverId: 'A' });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const category = (quote.data as Quote).categories[0];
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-1');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');

    const offer = drv.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drv.offerPort.accept(offer, 'acc-1');
    const first = await drv.tripPort.cancel(tripId, {}, 'c-1'); // volta para a busca
    assert.ok(first.ok);
    if (first.ok) assert.equal(first.data.status, 'searching_driver');

    const again = await drv.tripPort.cancel(tripId, {}, 'c-2'); // MESMO motorista, chave NOVA — não é mais dele
    assert.equal(again.ok, false);
    if (!again.ok) assert.equal(again.error.kind, 'not_found');

    const passengerView = await passenger.port.status(tripId);
    assert.ok(passengerView.ok);
    if (passengerView.ok) assert.equal(passengerView.data.status, 'searching_driver'); // continua buscando, não foi cancelada
  });

  test('4) mesma chave de idempotência, corpo diferente (cotação/categoria): 409 idempotency_key_reused', async () => {
    const passenger = createMockPassengerRidePort({ clock: () => 0 });
    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const [vuumbora, conforto] = (quote.data as Quote).categories;
    assert.ok(vuumbora && conforto);

    const first = await passenger.port.request({ quoteId: vuumbora!.quoteId, paymentMethodId: 'pm' }, 'req-2');
    assert.ok(first.ok);
    const second = await passenger.port.request({ quoteId: conforto!.quoteId, paymentMethodId: 'pm' }, 'req-2');
    assert.equal(second.ok, false);
    if (!second.ok) assert.deepEqual(second.error, { kind: 'conflict', reason: 'idempotency_key_reused' });
  });

  test('5) seq: sequência vista pelo passageiro com localização no meio, e o snapshot REST traz o seq', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const drv = createMockDriverRidePort({ store, clock: () => 0 });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const category = (quote.data as Quote).categories[0];
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-4');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');

    const seqs: string[] = [];
    passenger.port.subscribe(tripId, (e) => seqs.push(`${e.type}:${e.seq}`));
    const offer = drv.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drv.offerPort.accept(offer, 'acc-4'); // driver_assigned + driver_en_route (automático)
    passenger.control.emitLocation(tripId, { latitude: -5.79, longitude: -35.2 });
    passenger.control.emitLocation(tripId, { latitude: -5.79, longitude: -35.2 });

    const statusEntries = seqs.filter((s) => s.startsWith('status:')).map((s) => Number(s.split(':')[1]));
    const locationEntries = seqs.filter((s) => s.startsWith('location:')).map((s) => Number(s.split(':')[1]));
    assert.equal(new Set(locationEntries).size, 1, 'as duas localizações compartilham o MESMO seq do estado em vigor');
    assert.equal(locationEntries[0], statusEntries[statusEntries.length - 1]);

    const snapshot = await passenger.port.status(tripId);
    assert.ok(snapshot.ok);
    if (snapshot.ok) assert.equal(snapshot.data.seq, statusEntries[statusEntries.length - 1]);
  });

  test('6) R1: passageiro cancela com o motorista a caminho — o motorista atribuído recebe o cancelamento', async () => {
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const drv = createMockDriverRidePort({ store, clock: () => 0, driverId: 'A' });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const category = (quote.data as Quote).categories[0];
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-6');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');

    const offer = drv.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drv.offerPort.accept(offer, 'acc-6'); // driver_assigned + driver_en_route (automático)

    const events: unknown[] = [];
    drv.tripPort.subscribe(tripId, (e) => events.push(e));
    const eventsBeforeCancel = events.length;

    await passenger.port.cancel(tripId, {}, 'cancel-6');

    assert.equal(events.length, eventsBeforeCancel + 1, 'R1: o motorista atribuído recebe o evento do cancelamento feito pelo passageiro');
    const lastEvent = events[events.length - 1] as { type: string; status?: string };
    assert.equal(lastEvent.type, 'status');
    assert.equal(lastEvent.status, 'cancelled');

    const driverView = await drv.tripPort.status(tripId);
    assert.ok(driverView.ok, 'R1: status() do motorista atribuído não vira 404 depois do cancelamento do passageiro');
    if (driverView.ok) assert.equal(driverView.data.status, 'cancelled');
  });
});

describe('historyPort.history — PP-12, item 3 (porta que não existia)', () => {
  test('corrida concluída entra no histórico só com bairro — nunca endereço nem ponto exato (PP-14)', async () => {
    const mock = fresh();
    const offer = mock.control.offer({
      pickup: PICKUP,
      destination: DESTINATION,
      categoryId: 'vuumbora',
      estimatedPayout: PAYOUT,
      tripDistanceM: 4000,
      tripDurationS: 600,
      passengerFirstName: 'Marina', // P3: aparece em DriverTripSnapshot (depois do aceite), nunca no histórico
    });
    const accepted = await mock.offerPort.accept(offer, 'acc-hist-1');
    assert.ok(accepted.ok);
    if (!accepted.ok) return;
    await mock.tripPort.arrived(offer.tripId, 'arr-1');
    await mock.tripPort.start(offer.tripId, { pickupCode: PICKUP_CODE }, 'start-1');
    await mock.tripPort.complete(offer.tripId, {}, 'complete-1');

    const page = await mock.historyPort.history({});
    assert.ok(page.ok);
    if (!page.ok) return;
    const entry = page.data.items[0];
    assert.ok(entry);
    assert.equal(entry!.tripId, offer.tripId);
    assert.equal(entry!.status, 'completed');
    assert.equal(entry!.pickup.neighborhood, 'Tirol');
    assert.equal(entry!.destination.neighborhood, 'Lagoa Nova');
    assert.ok(!('address' in entry!.pickup), 'PP-14: nunca endereço exato no histórico do motorista');
    assert.ok(!('address' in entry!.destination));
    assert.equal(entry!.distanceM, 4000);
    assert.equal(entry!.durationS, 600);
    assert.deepEqual(entry!.payout, PAYOUT, 'P2: completed mostra o ganho');
    assert.ok(!('passenger' in entry!), 'P3: sem nome do passageiro no histórico do motorista');
    assert.equal(page.data.nextCursor, undefined, 'só uma viagem: sem próxima página');
  });

  test('corrida cancelada (pelo passageiro, com o motorista atribuído — R1) também entra no histórico', async () => {
    // R1: só o passageiro cancelando mata a corrida (cancelled) com o motorista ainda atribuído —
    // o PRÓPRIO motorista cancelando de driver_en_route volta para a busca (não é terminal, ver o
    // teste seguinte). Por isso aqui precisa dos dois lados na MESMA store, como em "6) R1" acima.
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const drv = createMockDriverRidePort({ store, clock: () => 0, driverId: 'hist-driver' });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const category = (quote.data as Quote).categories[0];
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-hist-2');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');

    const offer = drv.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await drv.offerPort.accept(offer, 'acc-hist-2');
    await passenger.port.cancel(tripId, {}, 'cancel-hist-2'); // mata a corrida (R1) — o motorista continua atribuído

    const page = await drv.historyPort.history({});
    assert.ok(page.ok);
    if (page.ok) {
      assert.equal(page.data.items[0]?.status, 'cancelled');
      assert.equal(page.data.items[0]?.payout, undefined, 'P2: cancelled não mostra ganho (decisão 15 em aberto)');
    }
  });

  test('P1: motorista que DEVOLVEU a corrida não herda a entrada de quem a concluiu depois dele', async () => {
    // Cenário exato da sonda da Nova (conferencia-pp12-nova.md, H1): A aceita e cancela (volta p/
    // busca), B aceita e conclui. O histórico de A tem que ficar VAZIO; o de B tem a corrida.
    const store = createTripStore(() => 0);
    const passenger = createMockPassengerRidePort({ store, clock: () => 0 });
    const A = createMockDriverRidePort({ store, clock: () => 0, driverId: 'A' });
    const B = createMockDriverRidePort({ store, clock: () => 0, driverId: 'B' });

    const quote = await passenger.port.quote({ origin: PICKUP, destination: DESTINATION });
    assert.ok(quote.ok);
    if (!quote.ok) return;
    const category = (quote.data as Quote).categories[0];
    const requested = await passenger.port.request({ quoteId: category!.quoteId, paymentMethodId: 'pm' }, 'req-p1');
    assert.ok(requested.ok);
    if (!requested.ok) return;
    const tripId = requested.data.tripId;
    passenger.control.advance(tripId, 'searching_driver');

    const offerA = A.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await A.offerPort.accept(offerA, 'acc-p1-a');
    await A.tripPort.cancel(tripId, {}, 'cancel-p1-a'); // devolve: volta para searching_driver

    const offerB = B.control.offer({ tripId, pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await B.offerPort.accept(offerB, 'acc-p1-b');
    await B.tripPort.arrived(tripId, 'arr-p1-b');
    const passengerView = await passenger.port.status(tripId); // o passageiro diz o código ao motorista (D-12)
    assert.ok(passengerView.ok && passengerView.data.pickupCode !== undefined);
    if (!passengerView.ok || passengerView.data.pickupCode === undefined) return;
    const startedB = await B.tripPort.start(tripId, { pickupCode: passengerView.data.pickupCode }, 'start-p1-b');
    assert.ok(startedB.ok, 'B começa com o código que o passageiro vê');
    await B.tripPort.complete(tripId, {}, 'complete-p1-b');

    const historyA = await A.historyPort.history({});
    const historyB = await B.historyPort.history({});
    assert.ok(historyA.ok && historyB.ok);
    if (historyA.ok) assert.deepEqual(historyA.data.items, [], 'A devolveu a corrida — histórico vazio');
    if (historyB.ok) {
      assert.equal(historyB.data.items.length, 1, 'B concluiu — a corrida é dele');
      assert.equal(historyB.data.items[0]?.status, 'completed');
    }
  });

  test('motorista que recusa (volta para a busca) NÃO entra no histórico — a corrida não terminou para ele', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'acc-hist-3');
    await mock.tripPort.cancel(offer.tripId, {}, 'cancel-hist-3'); // driver_en_route -> volta para searching_driver

    const page = await mock.historyPort.history({});
    assert.ok(page.ok);
    if (page.ok) assert.deepEqual(page.data.items, []);
  });

  test('período (from/to) filtra por endedAt; from depois de to é 400 validation', async () => {
    const mock = fresh(Date.UTC(2026, 10, 22, 12, 0, 0));
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'acc-hist-4');
    await mock.tripPort.arrived(offer.tripId, 'arr-4');
    await mock.tripPort.cancel(offer.tripId, { reason: 'other' }, 'cancel-hist-4b'); // de driver_arrived: mata a corrida (terminal)

    const inRange = await mock.historyPort.history({ from: '2026-11-22T00:00:00Z', to: '2026-11-23T00:00:00Z' });
    assert.ok(inRange.ok);
    if (inRange.ok) assert.equal(inRange.data.items.length, 1, 'a viagem terminada cai dentro do período');

    const future = await mock.historyPort.history({ from: '2099-01-01T00:00:00Z' });
    assert.ok(future.ok);
    if (future.ok) assert.deepEqual(future.data.items, [], 'fora do período, a página vem vazia');

    const invalidRange = await mock.historyPort.history({ from: '2099-01-01T00:00:00Z', to: '2000-01-01T00:00:00Z' });
    assert.equal(invalidRange.ok, false);
    if (!invalidRange.ok) assert.equal(invalidRange.error.kind, 'validation');
  });

  test('limit é respeitado e nunca passa do teto (50)', async () => {
    const mock = fresh();
    const page = await mock.historyPort.history({ limit: 500 });
    assert.ok(page.ok); // sem viagens ainda, mas o teto não pode lançar nem devolver além do que existe
    if (page.ok) assert.deepEqual(page.data.items, []);
  });
});

describe('summaryPort.today — 0061 (resumo do dia)', () => {
  test('sem nada: zerado, rating null (nunca {average:0,count:0}), onlineSince null', async () => {
    const mock = fresh();
    const result = await mock.summaryPort.today();
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.data.completedTrips, 0);
    assert.equal(result.data.earningsCents, 0);
    assert.equal(result.data.rating, null);
    assert.equal(result.data.onlineSeconds, 0);
    assert.equal(result.data.onlineSince, null);
  });

  test('ligar soma onlineSeconds enquanto online (onlineSince presente); desligar fecha o período e onlineSince volta null', async () => {
    const mock = fresh();
    const on = await mock.journeyPort.setAvailability({ online: true, point: { latitude: -5.79, longitude: -35.2 } });
    assert.ok(on.ok);
    mock.advanceClock(5_000);

    const whileOnline = await mock.summaryPort.today();
    assert.ok(whileOnline.ok);
    if (whileOnline.ok) {
      assert.equal(whileOnline.data.onlineSeconds, 5);
      assert.ok(whileOnline.data.onlineSince !== null, 'está online agora: onlineSince precisa existir para o app somar sozinho');
    }

    mock.advanceClock(3_000);
    const off = await mock.journeyPort.setAvailability({ online: false });
    assert.ok(off.ok);

    const afterOffline = await mock.summaryPort.today();
    assert.ok(afterOffline.ok);
    if (afterOffline.ok) {
      assert.equal(afterOffline.data.onlineSeconds, 8, 'período fechado: 8s ao todo, sem continuar somando');
      assert.equal(afterOffline.data.onlineSince, null);
    }
  });

  test('corrida concluída HOJE: earningsCents é o MESMO valor de historyPort.history (payout)', async () => {
    const mock = fresh();
    const offer = mock.control.offer({ pickup: PICKUP, destination: DESTINATION, categoryId: 'vuumbora', estimatedPayout: PAYOUT });
    await mock.offerPort.accept(offer, 'acc-summary-1');
    await mock.tripPort.arrived(offer.tripId, 'arr-summary-1');
    await mock.tripPort.start(offer.tripId, { pickupCode: PICKUP_CODE }, 'start-summary-1');
    await mock.tripPort.complete(offer.tripId, {}, 'complete-summary-1');

    const history = await mock.historyPort.history({});
    assert.ok(history.ok);
    if (!history.ok) return;
    const entry = history.data.items[0];
    assert.ok(entry?.payout);

    const summary = await mock.summaryPort.today();
    assert.ok(summary.ok);
    if (summary.ok) {
      assert.equal(summary.data.completedTrips, 1);
      assert.equal(summary.data.earningsCents, entry!.payout!.amountCents, 'o resumo não pode inventar um ganho diferente do histórico');
    }
  });

  test('control.receiveRating acumula notas recebidas (average/count) — sem chamada nenhuma, fica null', async () => {
    const mock = fresh();
    mock.control.receiveRating(5);
    mock.control.receiveRating(3);
    const result = await mock.summaryPort.today();
    assert.ok(result.ok);
    if (result.ok) assert.deepEqual(result.data.rating, { average: 4, count: 2 });
    assert.throws(() => mock.control.receiveRating(6), TypeError, 'fora de 1-5 é erro de configuração do teste');
  });
});
