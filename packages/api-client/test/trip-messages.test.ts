/** Conversa da corrida: o adaptador `http` e o controlador (ordem, envio repetido, não lidas, avisos). */
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import type { TripId } from '@vuumbora/domain';
import { TRIP_MESSAGE_ERRORS as SERVER_MIRROR, createConversationController, createMockTripMessages, createTripMessageHttpAdapter, type ConversationController, type TripConversation, type TripMessage, type TripMessagePort } from '../src/trip/index';
import { failWith, succeed } from '../src/trip/result';
import type { RealtimeServerEvent } from '../src/trip/types';

const TRIP = 'trip-1' as TripId;
const AT = '2027-01-01T12:00:00.000Z';
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const theirs = (id: string, text: string, read = false): TripMessage => ({ id, mine: false, text, at: AT, read });
const ours = (id: string, clientId: string, text: string): TripMessage => ({ id, clientId, mine: true, text, at: AT, read: false });

const running: ConversationController[] = [];
afterEach(() => { for (const controller of running.splice(0)) controller.stop(); });

/** Porta em que o teste decide o que cada chamada responde, e quando. */
function fake(initial: readonly TripMessage[] = []) {
  const server = { messages: [...initial], open: true, reads: [] as string[], sends: [] as string[], send: undefined as undefined | (() => Promise<Awaited<ReturnType<TripMessagePort['send']>>>), list: undefined as undefined | (() => Promise<TripConversation>) };
  let change = () => undefined as void;
  const port: TripMessagePort = {
    list: async () => succeed(server.list ? await server.list() : { open: server.open, messages: server.messages }),
    send: async (_trip, { clientId, text }) => {
      server.sends.push(clientId);
      if (server.send) return server.send();
      const message = ours(`s${server.sends.length}`, clientId, text);
      server.messages = [...server.messages, message];
      return succeed(message);
    },
    markRead: async (_trip, lastId) => {
      server.reads.push(lastId);
      server.messages = server.messages.map((message) => (message.mine ? message : { ...message, read: true }));
      return succeed(true as const);
    },
    subscribe: (_trip, onChange) => { change = onChange; return () => { change = () => undefined; }; },
  };
  let ids = 0;
  const controller = createConversationController({ port, tripId: TRIP, newId: () => `c${++ids}`, pollMs: 60_000 });
  running.push(controller);
  return { server, controller, changed: () => change(), texts: () => controller.getState().entries.map((entry) => `${entry.status}:${entry.text}`) };
}

describe('controlador da conversa', () => {
  test('conta as não lidas e só marca como lidas com a conversa na tela', async () => {
    const { server, controller, changed } = fake([theirs('m1', 'Oi'), theirs('m2', 'Cheguei')]);
    await settle();
    assert.equal(controller.getState().unread, 2);
    assert.deepEqual(server.reads, []);
    controller.setViewing(true);
    await settle();
    assert.deepEqual([server.reads, controller.getState().unread], [['m2'], 0]);
    server.messages = [...server.messages, theirs('m3', 'Portão azul')];
    changed();
    await settle();
    assert.deepEqual([server.reads, controller.getState().unread], [['m2', 'm3'], 0], 'a que chega com a conversa aberta já conta como lida');
    controller.setViewing(false);
    server.messages = [...server.messages, theirs('m4', 'Achou?')];
    changed();
    await settle();
    assert.equal(controller.getState().unread, 1);
  });

  test('a mensagem aparece na hora, sem espaços nas pontas, e vira enviada mantendo a mesma chave', async () => {
    const { controller, texts } = fake();
    await settle();
    controller.send('   ');
    controller.send('  Estou no portão ');
    assert.deepEqual(texts(), ['sending:Estou no portão']);
    const { key } = controller.getState().entries[0]!;
    await settle();
    assert.deepEqual(texts(), ['sent:Estou no portão']);
    assert.equal(controller.getState().entries[0]!.key, key);
  });

  test('o aviso de tempo real chega antes da resposta do envio: nunca aparece em dobro', async () => {
    const { server, controller, changed, texts } = fake();
    await settle();
    let answer = () => undefined as void;
    server.send = () => new Promise((resolve) => { answer = () => resolve(succeed(ours('s1', 'c1', 'Oi'))); });
    controller.send('Oi');
    server.messages = [ours('s1', 'c1', 'Oi')];
    changed();
    await settle();
    assert.deepEqual(texts(), ['sent:Oi']);
    answer();
    await settle();
    assert.deepEqual(texts(), ['sent:Oi']);
  });

  test('falhou: fica na tela para tentar de novo, e a repetição usa a mesma chave', async () => {
    const { server, controller, texts } = fake();
    await settle();
    server.send = async () => failWith({ kind: 'network', retryable: true });
    controller.send('Oi');
    await settle();
    assert.deepEqual(texts(), ['failed:Oi']);
    server.send = undefined;
    controller.retry(controller.getState().entries[0]!.key);
    await settle();
    assert.deepEqual(texts(), ['sent:Oi']);
    assert.deepEqual(server.sends, ['c1', 'c1']);
  });

  test('leitura antiga que volta atrasada não apaga o que já chegou', async () => {
    const { server, controller, changed, texts } = fake();
    await settle();
    let old = () => undefined as void;
    server.list = () => new Promise((resolve) => { old = () => resolve({ open: true, messages: [] }); });
    changed();
    server.list = undefined;
    server.messages = [theirs('m1', 'Cheguei')];
    changed();
    await settle();
    old();
    await settle();
    assert.deepEqual(texts(), ['sent:Cheguei']);
    assert.equal(controller.getState().unread, 1);
  });

  test('corrida encerrada: a tela sabe que fechou; parado, não avisa mais ninguém', async () => {
    const { server, controller, changed } = fake([theirs('m1', 'Oi')]);
    await settle();
    server.messages = [];
    server.open = false;
    changed();
    await settle();
    assert.deepEqual([controller.getState().open, controller.getState().entries.length], [false, 0]);
    let calls = 0;
    controller.subscribe(() => { calls += 1; });
    controller.stop();
    changed();
    controller.send('tem alguém?');
    await settle();
    assert.equal(calls, 0);
  });
});

test('mock: responde uma vez, e a resposta mostra que leu o que foi enviado', async () => {
  const mock = createMockTripMessages({ reply: 'Certo!', replyAfterMs: 1 });
  let ids = 0;
  const controller = createConversationController({ port: mock.port, tripId: TRIP, newId: () => `k${++ids}` });
  running.push(controller);
  await settle();
  controller.send('Oi');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(controller.getState().entries.map((entry) => `${entry.status}:${entry.text}`), ['read:Oi', 'sent:Certo!']);
});

describe('adaptador http', () => {
  function adapter(role: 'passenger' | 'driver', body: unknown, status = 200) {
    const calls: { url: string; method: string; body: unknown }[] = [];
    const listeners = new Set<(event: RealtimeServerEvent) => void>();
    const port = createTripMessageHttpAdapter({
      role,
      baseUrl: 'https://api.exemplo.com',
      appVersion: '1.0.0',
      session: { run: (fn: (token: string) => unknown) => fn('token') } as never,
      connection: { onEvent: (listener) => { listeners.add(listener as never); return () => void listeners.delete(listener as never); } },
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, method: init.method!, body: init.body ? JSON.parse(String(init.body)) : undefined });
        return new Response(JSON.stringify(body), { status });
      }) as never,
    });
    return { port, calls, emit: (event: RealtimeServerEvent) => { for (const listener of listeners) listener(event); } };
  }

  test('cada papel usa o próprio caminho', async () => {
    const message = ours('m1', 'c1', 'Oi');
    const { port, calls } = adapter('driver', { ok: true, data: message });
    assert.deepEqual(await port.send(TRIP, { clientId: 'c1', text: 'Oi' }), succeed(message, 'real'));
    await port.markRead(TRIP, 'm1');
    const passenger = adapter('passenger', { ok: true, data: { open: true, messages: [message] } });
    const listed = await passenger.port.list(TRIP);
    assert.ok(listed.ok && listed.data.messages[0]!.text === 'Oi');
    assert.deepEqual([...calls, ...passenger.calls], [
      { url: 'https://api.exemplo.com/v1/driver/trips/trip-1/messages', method: 'POST', body: { clientId: 'c1', text: 'Oi' } },
      { url: 'https://api.exemplo.com/v1/driver/trips/trip-1/messages/read', method: 'POST', body: { lastId: 'm1' } },
      { url: 'https://api.exemplo.com/v1/trips/trip-1/messages', method: 'GET', body: undefined },
    ]);
  });

  test('conversa encerrada vira erro, e resposta mal formada não passa por conversa', async () => {
    const closed = await adapter('passenger', { ok: false, error: { code: 'conversation_closed', message: 'x' } }, SERVER_MIRROR.conversation_closed.status).port.send(TRIP, { clientId: 'c1', text: 'Oi' });
    assert.ok(!closed.ok && closed.error.kind === 'conflict');
    const broken = await adapter('passenger', { ok: true, data: { open: true, messages: [{ id: 1 }] } }).port.list(TRIP);
    assert.ok(!broken.ok);
  });

  test('só relê quando o aviso é desta corrida ou a conexão voltou', () => {
    const { port, emit } = adapter('passenger', {});
    let changes = 0;
    const stop = port.subscribe(TRIP, () => { changes += 1; });
    emit({ type: 'chat.changed', tripId: 'outra' as TripId });
    assert.equal(changes, 0);
    emit({ type: 'chat.changed', tripId: TRIP });
    emit({ type: 'resync' });
    emit({ type: 'auth.ok', accountType: 'passenger', tokenExpiresAt: AT, serverTime: AT });
    assert.equal(changes, 3);
    stop();
    emit({ type: 'resync' });
    assert.equal(changes, 3);
  });
});
