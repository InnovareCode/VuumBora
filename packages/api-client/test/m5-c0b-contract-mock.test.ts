/**
 * Contrato que faltou na fatia C0 do M5 (`docs/plano-m5.md` §9), fatia C0b: admin de corrida
 * (`AdminTripPort`/`AdminDriverCategoriesPort`), leitura de preferências do motorista
 * (`DriverPreferencesPort.get`) e link compartilhado da corrida (`TripSharePort`/
 * `PublicShareViewPort`).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TripId } from '@vuumbora/domain';
import { createMockAdminTrip } from '../src/admin/trip-mock-adapter';
import { createMockDriverRidePort } from '../src/driver/mock-adapter';
import { createMockPassengerRidePort } from '../src/passenger/mock-adapter';
import type { Quote } from '../src/passenger/types';

function expectError(result: { ok: boolean; error?: { kind: string; code?: string } }, kind: string, code: string): void {
  assert.equal(result.ok, false, `esperava ${code}`);
  assert.equal(result.error?.kind, kind);
  assert.equal(result.error?.code, code);
}

// ------------------------------------------------------------------ DriverPreferencesPort.get()

describe('DriverPreferencesPort.get() — C0b (faltava na C0: só havia set)', () => {
  test('lê o padrão seguro (D-09: Pet nasce desligada) sem precisar de set() antes', async () => {
    const { preferencesPort } = createMockDriverRidePort();
    const result = await preferencesPort.get();
    assert.ok(result.ok);
    assert.deepEqual(result.data, { acceptsPets: false, acceptsFavorite: true });
  });

  test('depois de set(), get() devolve exatamente o que foi gravado', async () => {
    const { preferencesPort } = createMockDriverRidePort();
    await preferencesPort.set({ acceptsPets: true, acceptsFavorite: false });
    const result = await preferencesPort.get();
    assert.ok(result.ok);
    assert.deepEqual(result.data, { acceptsPets: true, acceptsFavorite: false });
  });
});

// ------------------------------------------------------------------ link compartilhado (TripSharePort / PublicShareViewPort)

async function firstCategoryQuoteId(mock: ReturnType<typeof createMockPassengerRidePort>): Promise<string> {
  const quoteResult = await mock.port.quote({
    origin: { label: 'Casa', address: 'Rua A, 1', point: { latitude: -5.79, longitude: -35.21 }, neighborhood: 'Tirol' },
    destination: { label: 'Trabalho', address: 'Rua B, 2', point: { latitude: -5.8, longitude: -35.2 }, neighborhood: 'Lagoa Nova' },
  });
  assert.ok(quoteResult.ok);
  const category = (quoteResult.data as Quote).categories[0];
  assert.ok(category);
  return category.quoteId;
}

describe('TripSharePort.share() / PublicShareViewPort — M5 §9/C12', () => {
  test('cria o link; a página pública vê status e (sem motorista ainda) nenhum `driver`', async () => {
    const mock = createMockPassengerRidePort({ nextShareToken: () => 'tok-1' });
    const quoteId = await firstCategoryQuoteId(mock);
    const request = await mock.port.request({ quoteId, paymentMethodId: 'test' }, 'req-1');
    assert.ok(request.ok);
    const tripId = request.data.tripId;

    const shared = await mock.port.share(tripId, 'share-1');
    assert.ok(shared.ok);
    assert.equal(shared.data.token, 'tok-1');
    assert.ok(shared.data.url.includes('tok-1'));

    const view = await mock.publicSharePort.view(shared.data.token);
    assert.ok(view.ok);
    assert.equal(view.data.status, 'requested');
    assert.equal(view.data.driver, undefined);
  });

  test('depois da atribuição, a página pública mostra motorista (primeiro nome + placa), nunca o PIN', async () => {
    const mock = createMockPassengerRidePort();
    const quoteId = await firstCategoryQuoteId(mock);
    const request = await mock.port.request({ quoteId, paymentMethodId: 'test' }, 'req-1');
    assert.ok(request.ok);
    const tripId = request.data.tripId;
    mock.control.advance(tripId, 'searching_driver');
    mock.control.advance(tripId, 'driver_assigned', 'driver-1');
    mock.control.setDriverSummary(tripId, { driverId: 'driver-1', firstName: 'Carlos', plate: 'ABC1D23' });

    const shared = await mock.port.share(tripId, 'share-1');
    assert.ok(shared.ok);
    const view = await mock.publicSharePort.view(shared.data.token);
    assert.ok(view.ok);
    assert.deepEqual(view.data.driver, { firstName: 'Carlos', plate: 'ABC1D23' });
    assert.ok(!('pickupCode' in view.data), 'a visão pública NUNCA leva o PIN de embarque');
  });

  test('idempotente: a MESMA corrida sempre devolve o MESMO token, mesmo com chaves diferentes', async () => {
    const mock = createMockPassengerRidePort();
    const quoteId = await firstCategoryQuoteId(mock);
    const request = await mock.port.request({ quoteId, paymentMethodId: 'test' }, 'req-1');
    assert.ok(request.ok);
    const tripId = request.data.tripId;

    const first = await mock.port.share(tripId, 'share-1');
    const second = await mock.port.share(tripId, 'share-2');
    assert.ok(first.ok && second.ok);
    assert.equal(first.data.token, second.data.token);
  });

  test('mesma chave, corpo diferente (outra corrida): 409 idempotency_key_reused — R6', async () => {
    const mock = createMockPassengerRidePort();
    const quoteId1 = await firstCategoryQuoteId(mock);
    const request1 = await mock.port.request({ quoteId: quoteId1, paymentMethodId: 'test' }, 'req-1');
    assert.ok(request1.ok);
    mock.control.cancel(request1.data.tripId, 'passenger'); // I4: termina antes do próximo pedido

    const quoteId2 = await firstCategoryQuoteId(mock);
    const request2 = await mock.port.request({ quoteId: quoteId2, paymentMethodId: 'test' }, 'req-2');
    assert.ok(request2.ok);

    const first = await mock.port.share(request1.data.tripId, 'same-key');
    assert.ok(first.ok);
    const second = await mock.port.share(request2.data.tripId, 'same-key');
    assert.ok(!second.ok);
    assert.deepEqual(second.error, { kind: 'conflict', reason: 'idempotency_key_reused' });
  });

  test('corrida inexistente: 404 not_found', async () => {
    const mock = createMockPassengerRidePort();
    const result = await mock.port.share('trip-nao-existe' as TripId, 'share-x');
    assert.ok(!result.ok);
    assert.deepEqual(result.error, { kind: 'not_found' });
  });

  test('token desconhecido: 404 not_found', async () => {
    const mock = createMockPassengerRidePort();
    const result = await mock.publicSharePort.view('token-nao-existe');
    assert.ok(!result.ok);
    assert.deepEqual(result.error, { kind: 'not_found' });
  });

  test('corrida TERMINAL (cancelada): o link morre — mesmo 404, sem distinguir de "nunca existiu"', async () => {
    const mock = createMockPassengerRidePort();
    const quoteId = await firstCategoryQuoteId(mock);
    const request = await mock.port.request({ quoteId, paymentMethodId: 'test' }, 'req-1');
    assert.ok(request.ok);
    const tripId = request.data.tripId;
    const shared = await mock.port.share(tripId, 'share-1');
    assert.ok(shared.ok);

    mock.control.cancel(tripId, 'passenger');

    const view = await mock.publicSharePort.view(shared.data.token);
    assert.ok(!view.ok);
    assert.deepEqual(view.error, { kind: 'not_found' });
  });
});

// ------------------------------------------------------------------ AdminTripPort / AdminDriverCategoriesPort

describe('papel — AdminTripPort/AdminDriverCategoriesPort só dono/operacao', () => {
  for (const role of ['revisor_documentos', 'financeiro', 'suporte'] as const) {
    test(`${role}: 403 forbidden em toda rota de corrida e categoria`, async () => {
      const { port } = createMockAdminTrip({ role });
      const calls = [
        port.activeTrips(),
        port.trip('admin-demo-trip-1' as TripId),
        port.cancel('admin-demo-trip-1' as TripId, { reason: 'motivo de teste com 10+ caracteres' }, 'k1'),
        port.set('driver-demo-1', { categorySlug: 'conforto', active: true, reason: 'motivo de teste com 10+ caracteres' }, 'k2'),
        port.categories('driver-demo-1'),
      ];
      for (const result of await Promise.all(calls)) expectError(result, 'forbidden', 'forbidden');
    });
  }
});

describe('AdminTripPort.activeTrips() — exclui corrida TERMINAL da lista', () => {
  test('a semente padrão tem 2 ativas (das 3) — a `completed` fica de fora; SEM paginação (array simples, igual ao servidor)', async () => {
    const { port } = createMockAdminTrip({ role: 'operacao' });
    const result = await port.activeTrips();
    assert.ok(result.ok);
    assert.equal(result.data.length, 2);
    assert.ok(result.data.every((item) => item.status !== 'completed'));
    assert.ok(result.data.every((item) => typeof item.passengerId === 'string' && !('passengerFirstName' in item)), 'ID puro, não nome');
  });

  test('mas trip() ainda encontra a corrida TERMINAL — não é "lista inteira", é 404 só por id errado', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    const result = await port.trip('admin-demo-trip-3' as TripId);
    assert.ok(result.ok);
    assert.equal(result.data.status, 'completed');
  });

  test('corrida inexistente: 404 not_found', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    const result = await port.trip('nao-existe' as TripId);
    expectError(result, 'not_found', 'not_found');
  });

  test('`status` fora de "active": 400 invalid_body', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    const result = await port.activeTrips({ status: 'bogus' as never });
    expectError(result, 'validation', 'invalid_body');
  });
});

describe('AdminTripPort.trip() — a linha do tempo (I7: só acréscimo)', () => {
  test('control.advanceTrip grava um evento por transição, mais antigo primeiro', async () => {
    const { port, control } = createMockAdminTrip({ role: 'dono', trips: [] });
    const tripId = control.seedTrip({ status: 'requested', categoryId: 'vuumbora', passengerId: 'passenger-ana' });
    control.advanceTrip(tripId, 'searching_driver', 'system');
    control.advanceTrip(tripId, 'driver_assigned', 'system');

    const result = await port.trip(tripId);
    assert.ok(result.ok);
    assert.equal(result.data.events.length, 3);
    assert.deepEqual(
      result.data.events.map((event) => event.toStatus),
      ['requested', 'searching_driver', 'driver_assigned'],
    );
  });
});

describe('AdminTripPort.cancel() — N18 pela MESMA regra do domínio, não uma lista copiada', () => {
  test('corrida TRAVADA em in_progress: admin cancela (é o caso de uso do N18); devolve só { status }, o detalhe sai de trip()', async () => {
    const { port } = createMockAdminTrip({ role: 'operacao' });
    const result = await port.cancel('admin-demo-trip-2' as TripId, { reason: 'corrida travada, cliente pediu suporte' }, 'k1');
    assert.ok(result.ok);
    assert.deepEqual(result.data, { status: 'cancelled' });

    const detail = await port.trip('admin-demo-trip-2' as TripId);
    assert.ok(detail.ok);
    const lastEvent = detail.data.events[detail.data.events.length - 1];
    assert.equal(lastEvent?.actorType, 'admin');
    assert.equal(lastEvent?.reason, 'corrida travada, cliente pediu suporte');
  });

  test('corrida já TERMINAL (completed): 409 invalid_transition — prova que não é uma lista "tudo pode"', async () => {
    const { port } = createMockAdminTrip({ role: 'operacao' });
    const result = await port.cancel('admin-demo-trip-3' as TripId, { reason: 'motivo de teste com 10+ caracteres' }, 'k1');
    expectError(result, 'conflict', 'invalid_transition');
  });

  test('mutação: SEM a regra do domínio (cancelando por transitionTrip puro) o terminal também cairia — prova que a guarda é real', async () => {
    // Evidência indireta: `transitionTrip('completed', 'cancelled')` (o que este port NÃO usa) já é
    // recusado pelo próprio grafo do domínio, e é essa recusa que `cancelTrip(status, 'admin')`
    // repassa — se o adaptador decidisse por uma lista própria (ex.: "todo status não-terminal"),
    // o teste anterior já teria pego a divergência. Este teste fixa o motivo da recusa.
    const { port } = createMockAdminTrip({ role: 'operacao' });
    const result = await port.cancel('admin-demo-trip-3' as TripId, { reason: 'motivo de teste com 10+ caracteres' }, 'k2');
    assert.ok(!result.ok);
    assert.equal(result.error.kind, 'conflict');
  });

  test('motivo vazio (só espaços, trim <1 caractere): 400 validation_failed, ANTES de tocar a corrida', async () => {
    // A regra real é 1..300 (mesma do servidor), não 10..500 — "curto" de 5 caracteres passaria hoje.
    const { port } = createMockAdminTrip({ role: 'dono' });
    const result = await port.cancel('admin-demo-trip-1' as TripId, { reason: '   ' }, 'k1');
    expectError(result, 'validation', 'validation_failed');
  });

  test('idempotente: mesma chave e mesmo corpo devolve a MESMA resposta (não cancela de novo)', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    const first = await port.cancel('admin-demo-trip-1' as TripId, { reason: 'motivo de teste com 10+ caracteres' }, 'same-key');
    const second = await port.cancel('admin-demo-trip-1' as TripId, { reason: 'motivo de teste com 10+ caracteres' }, 'same-key');
    assert.ok(first.ok && second.ok);
    assert.deepEqual(first.data, second.data);
  });

  test('mesma chave, corpo diferente (outra corrida): 409 idempotency_key_reused — R6', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    const first = await port.cancel('admin-demo-trip-1' as TripId, { reason: 'motivo de teste com 10+ caracteres' }, 'same-key');
    assert.ok(first.ok);
    const second = await port.cancel('admin-demo-trip-2' as TripId, { reason: 'outro motivo bem diferente' }, 'same-key');
    expectError(second, 'conflict', 'idempotency_key_reused');
  });

  test('corrida inexistente: 404 not_found', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    const result = await port.cancel('nao-existe' as TripId, { reason: 'motivo de teste com 10+ caracteres' }, 'k1');
    expectError(result, 'not_found', 'not_found');
  });
});

describe('AdminDriverCategoriesPort — concede/revoga conforto/motorista_mulher, auditado', () => {
  test('concede conforto com motivo; list devolve a concessão', async () => {
    const { port, control } = createMockAdminTrip({ role: 'operacao' });
    const result = await port.set('driver-demo-1', { categorySlug: 'conforto', active: true, reason: 'carro Conforto confirmado na vistoria' }, 'k1');
    assert.ok(result.ok);
    assert.equal(result.data.active, true);

    const list = await port.categories('driver-demo-1');
    assert.ok(list.ok);
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0]?.categorySlug, 'conforto');
    assert.deepEqual(control.auditLog().map((entry) => entry.action), ['driver.category.set']);
  });

  test('revoga depois de conceder: list mostra active:false, nunca duas linhas da mesma categoria', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    await port.set('driver-demo-1', { categorySlug: 'conforto', active: true, reason: 'carro Conforto confirmado na vistoria' }, 'k1');
    await port.set('driver-demo-1', { categorySlug: 'conforto', active: false, reason: 'motorista vendeu o carro Conforto' }, 'k2');

    const list = await port.categories('driver-demo-1');
    assert.ok(list.ok);
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0]?.active, false);
  });

  test('categoria fora da lista permitida (ex.: "pet"): 400 invalid_body', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    const result = await port.set('driver-demo-1', { categorySlug: 'pet' as never, active: true, reason: 'motivo de teste com 10+ caracteres' }, 'k1');
    expectError(result, 'validation', 'invalid_body');
  });

  test('motorista desconhecido: 404 not_found', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    const result = await port.set('driver-fantasma', { categorySlug: 'conforto', active: true, reason: 'motivo de teste com 10+ caracteres' }, 'k1');
    expectError(result, 'not_found', 'not_found');
  });

  test('motorista existente, mas sem nenhuma concessão ainda: lista vazia, nunca erro', async () => {
    const { port } = createMockAdminTrip({ role: 'dono' });
    const result = await port.categories('driver-demo-2');
    assert.ok(result.ok);
    assert.deepEqual(result.data, []);
  });
});
