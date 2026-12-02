/**
 * `createTripRealtimeSubscriber` (M5, C7): a ponte entre uma `RealtimeConnection` qualquer (fake aqui —
 * nunca sobe socket de verdade) e `TripRealtimePort`. Cobre o aceite do §11 ("queda de rede de 30 s se
 * recupera sozinha") com um relógio comprimido — a MECÂNICA é a mesma, só o tempo de parede é menor.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TripId, TripStatus } from '@vuumbora/domain';
import { createTripRealtimeSubscriber } from '../src/trip/realtime-subscription';
import type { RealtimeCloseReason, RealtimeConnection, RealtimeConnectionState, RealtimeServerEvent } from '../src/trip/types';
import type { Result } from '../src/index';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(condition: () => boolean, what: string, timeoutMs = 2_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor: ${what} não aconteceu em ${timeoutMs} ms`);
    await sleep(2);
  }
}

/** Dublê de `RealtimeConnection<never>` — controlado inteiramente pelo teste (estado e eventos). */
function fakeConnection() {
  let state: RealtimeConnectionState = 'open';
  const stateListeners = new Set<(state: RealtimeConnectionState, reason?: RealtimeCloseReason) => void>();
  const eventListeners = new Set<(event: RealtimeServerEvent) => void>();
  const subscribed = new Set<TripId>();
  const connection: RealtimeConnection<never> = {
    getState: () => state,
    onStateChange(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
    connect() {},
    subscribeTrip: (tripId) => subscribed.add(tripId),
    unsubscribeTrip: (tripId) => subscribed.delete(tripId),
    close() {},
  };
  return {
    connection,
    subscribed,
    setState(next: RealtimeConnectionState, reason?: RealtimeCloseReason) {
      state = next;
      for (const listener of [...stateListeners]) listener(next, reason);
    },
    emit(event: RealtimeServerEvent) {
      for (const listener of [...eventListeners]) listener(event);
    },
  };
}

function fakeStatusSource(initial: { status: TripStatus; seq: number }) {
  let current = initial;
  let calls = 0;
  return {
    set: (next: { status: TripStatus; seq: number }) => {
      current = next;
    },
    calls: () => calls,
    fetchStatus: async (_tripId: TripId): Promise<Result<{ readonly status: TripStatus; readonly seq: number }>> => {
      calls += 1;
      return { ok: true, data: current, origin: 'real' };
    },
  };
}

const TRIP = 't1' as TripId;

describe('createTripRealtimeSubscriber: entrega imediata e dedupe (B5)', () => {
  test('subscribe() entrega o status atual na hora, sem esperar nenhum evento do socket', async () => {
    const fake = fakeConnection();
    const source = fakeStatusSource({ status: 'driver_assigned', seq: 2 });
    const subscriber = createTripRealtimeSubscriber({ connection: fake.connection, fetchStatus: source.fetchStatus, pollGraceMs: 10_000 });
    const events: unknown[] = [];
    const unsubscribe = subscriber.subscribe(TRIP, (e) => events.push(e));
    await waitFor(() => events.length === 1, 'entrega imediata');
    assert.deepEqual(events[0], { type: 'status', seq: 2, sentAt: (events[0] as { sentAt: string }).sentAt, status: 'driver_assigned' });
    unsubscribe();
  });

  test('seq repetido ou menor é descartado — nunca entrega duplicado nem fora de ordem', async () => {
    const fake = fakeConnection();
    const source = fakeStatusSource({ status: 'requested', seq: 0 });
    const subscriber = createTripRealtimeSubscriber({ connection: fake.connection, fetchStatus: source.fetchStatus, pollGraceMs: 10_000 });
    const events: Array<{ seq: number; status: string }> = [];
    const unsubscribe = subscriber.subscribe(TRIP, (e) => {
      if (e.type === 'status') events.push({ seq: e.seq, status: e.status });
    });
    await waitFor(() => events.length === 1, 'entrega imediata (seq 0)');

    fake.emit({ type: 'trip.status', tripId: TRIP, seq: 0, status: 'requested', sentAt: new Date().toISOString() }); // duplicado
    fake.emit({ type: 'trip.status', tripId: TRIP, seq: 1, status: 'searching_driver', sentAt: new Date().toISOString() });
    fake.emit({ type: 'trip.status', tripId: TRIP, seq: 1, status: 'searching_driver', sentAt: new Date().toISOString() }); // duplicado de novo
    fake.emit({ type: 'trip.status', tripId: TRIP, seq: 3, status: 'driver_assigned', sentAt: new Date().toISOString() }); // pulo — aceito (estritamente crescente, não precisa ser +1)
    await sleep(30);
    assert.deepEqual(events, [
      { seq: 0, status: 'requested' },
      { seq: 1, status: 'searching_driver' },
      { seq: 3, status: 'driver_assigned' },
    ]);
    unsubscribe();
  });

  test('evento de OUTRA corrida é ignorado', async () => {
    const fake = fakeConnection();
    const source = fakeStatusSource({ status: 'requested', seq: 0 });
    const subscriber = createTripRealtimeSubscriber({ connection: fake.connection, fetchStatus: source.fetchStatus, pollGraceMs: 10_000 });
    const events: unknown[] = [];
    const unsubscribe = subscriber.subscribe(TRIP, (e) => events.push(e));
    await waitFor(() => events.length === 1, 'entrega imediata');
    fake.emit({ type: 'trip.status', tripId: 'outra' as TripId, seq: 9, status: 'completed', sentAt: new Date().toISOString() });
    await sleep(20);
    assert.equal(events.length, 1);
    unsubscribe();
  });
});

describe('createTripRealtimeSubscriber: referência compartilhada por corrida', () => {
  test('duas assinaturas locais da mesma corrida: desinscrever uma não cala a outra', async () => {
    const fake = fakeConnection();
    const source = fakeStatusSource({ status: 'requested', seq: 0 });
    const subscriber = createTripRealtimeSubscriber({ connection: fake.connection, fetchStatus: source.fetchStatus, pollGraceMs: 10_000 });
    const a: unknown[] = [];
    const b: unknown[] = [];
    const unsubA = subscriber.subscribe(TRIP, (e) => a.push(e));
    const unsubB = subscriber.subscribe(TRIP, (e) => b.push(e));
    await waitFor(() => a.length === 1 && b.length === 1, 'as duas entregam a imediata');
    assert.ok(fake.subscribed.has(TRIP));

    unsubA();
    assert.ok(fake.subscribed.has(TRIP), 'ainda tem a assinatura B — não desinscreve no servidor');

    fake.emit({ type: 'trip.status', tripId: TRIP, seq: 1, status: 'searching_driver', sentAt: new Date().toISOString() });
    await waitFor(() => b.length === 2, 'B continua recebendo');
    assert.equal(a.length, 1, 'A não recebe mais nada depois de desinscrever');

    unsubB();
    assert.ok(!fake.subscribed.has(TRIP), 'a ÚLTIMA desinscrição desinscreve no servidor');
  });
});

describe('createTripRealtimeSubscriber: §11 — queda de 30 s se recupera sozinha', () => {
  test('conexão cai, DUAS transições acontecem fora do socket, e a reconexão entrega o estado atual sem seq repetido', async () => {
    const fake = fakeConnection();
    const source = fakeStatusSource({ status: 'driver_en_route', seq: 1 });
    const subscriber = createTripRealtimeSubscriber({ connection: fake.connection, fetchStatus: source.fetchStatus, pollGraceMs: 10_000 });
    const events: Array<{ seq: number; status: string }> = [];
    subscriber.subscribe(TRIP, (e) => {
      if (e.type === 'status') events.push({ seq: e.seq, status: e.status });
    });
    await waitFor(() => events.length === 1, 'entrega imediata (seq 1)');
    assert.deepEqual(events[0], { seq: 1, status: 'driver_en_route' });

    // A "queda de 30 s": o socket cai...
    fake.setState('closed', 'network');
    // ...e DUAS transições reais acontecem nesse meio (o servidor sabe; o socket deste app não — ele
    // está caído). Ninguém manda `trip.status` por aqui: só o REST (`fetchStatus`) vai saber, quando
    // perguntado de novo.
    source.set({ status: 'driver_arrived', seq: 2 });
    source.set({ status: 'in_progress', seq: 3 });

    const callsBeforeReconnect = source.calls();
    // A rede volta: a conexão reabre.
    fake.setState('open');
    await waitFor(() => events.length === 2, 'reconectou e ressincronizou');
    // "O 1º evento depois de voltar é status com o seq atual" — direto pro ESTADO FINAL (3), nunca um
    // dos intermediários que ninguém viu, e nunca repetindo o seq 1 de antes da queda.
    assert.deepEqual(events[1], { seq: 3, status: 'in_progress' });
    assert.ok(source.calls() > callsBeforeReconnect, 'ressincronizou perguntando ao REST, não ao socket');

    // Um `resync` do servidor (ouvinte do banco reconectou) tem o MESMO efeito.
    source.set({ status: 'completed', seq: 4 });
    fake.emit({ type: 'resync' });
    await waitFor(() => events.length === 3, 'resync entregou o novo estado');
    assert.deepEqual(events[2], { seq: 4, status: 'completed' });
  });
});

describe('createTripRealtimeSubscriber: degradação para polling (§11)', () => {
  test('conexão fora de `open` por mais que a tolerância: começa a perguntar por REST até voltar', async () => {
    const fake = fakeConnection();
    fake.setState('closed', 'network'); // já começa fora do ar
    const source = fakeStatusSource({ status: 'driver_assigned', seq: 1 });
    const subscriber = createTripRealtimeSubscriber({ connection: fake.connection, fetchStatus: source.fetchStatus, pollGraceMs: 15, pollIntervalMs: 20 });
    const events: Array<{ seq: number }> = [];
    subscriber.subscribe(TRIP, (e) => {
      if (e.type === 'status') events.push({ seq: e.seq });
    });
    await waitFor(() => events.length === 1, 'entrega imediata');

    source.set({ status: 'driver_arrived', seq: 2 });
    await waitFor(() => events.length === 2, 'polling trouxe a mudança sem socket nenhum', 500);

    source.set({ status: 'in_progress', seq: 3 });
    fake.setState('open'); // volta — o polling tem que PARAR (senão duplicaria com o resync de reconexão)
    await waitFor(() => events.length === 3, 'resync de reconexão entregou o novo estado');
    const callsRightAfterOpen = source.calls();
    await sleep(60); // tempo de sobra para o polling, SE ainda estivesse ligado, perguntar de novo
    assert.equal(source.calls(), callsRightAfterOpen, 'polling parou depois que a conexão abriu');
  });
});
