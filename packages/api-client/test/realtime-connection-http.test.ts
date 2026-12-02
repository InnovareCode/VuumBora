/**
 * `createRealtimeConnection` (M5, C7) com um `WebSocket` FALSO — nunca sobe rede de verdade (o servidor
 * falso é exatamente o que o aceite do §11 pede para este item: "teste do adaptador com servidor falso").
 * Prazos (backoff, batimento) ficam em milissegundos pequenos — provar a MECÂNICA, não esperar 30 s de
 * verdade.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import type { TripId } from '@vuumbora/domain';
import { createRealtimeConnection, type RealtimeSocketLike } from '../src/trip/realtime-http';
import type { Result } from '../src/index';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(condition: () => boolean, what: string, timeoutMs = 2_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor: ${what} não aconteceu em ${timeoutMs} ms`);
    await sleep(2);
  }
}

class FakeSocket implements RealtimeSocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: { readonly code: number; readonly reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readonly sent: Record<string, unknown>[] = [];
  closed = false;

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(code = 1000, reason?: string): void {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.({ code, ...(reason !== undefined ? { reason } : {}) });
  }
  open(): void {
    this.onopen?.();
  }
  receive(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  authOk(overrides: Record<string, unknown> = {}): void {
    this.receive({ type: 'auth.ok', accountType: 'passenger', tokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(), serverTime: Date.now(), ...overrides });
  }
  /** Simula o servidor fechando (ex.: queda de rede sem quadro de close — `onclose` com um código "cru"). */
  serverClose(code: number): void {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.({ code });
  }
}

function fakeSession(token = 'token-valido', result?: () => Promise<Result<string>>) {
  let calls = 0;
  return {
    calls: () => calls,
    getValidAccessToken: async (): Promise<Result<string>> => {
      calls += 1;
      if (result) return result();
      return { ok: true, data: token, origin: 'real' };
    },
  };
}

/**
 * Toda conexão criada por `setup()` fica pendurada em timers reais (reconexão, batimento) até alguém
 * chamar `close()` — sem isto, um teste que nunca fecha deixa o processo do `node:test` vivo para
 * sempre (timer real referenciado), e a suíte TRAVA em vez de falhar. `afterEach` fecha todas.
 */
const liveConnections: Array<{ close(): void }> = [];
afterEach(() => {
  for (const connection of liveConnections.splice(0)) connection.close();
});

function setup(overrides: Partial<Parameters<typeof createRealtimeConnection>[0]> = {}) {
  const sockets: FakeSocket[] = [];
  const session = overrides.session ?? fakeSession();
  const connection = createRealtimeConnection({
    baseUrl: 'https://api.teste.vuumbora.dev',
    session,
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    backoffMs: [10, 20, 40],
    heartbeatTimeoutMs: 60,
    authAckTimeoutMs: 60,
    ...overrides,
  });
  liveConnections.push(connection);
  return { connection, sockets, session };
}

describe('createRealtimeConnection: ciclo de vida básico', () => {
  test('connect() abre o socket, manda auth com o token da sessão, e auth.ok vira open', async () => {
    const { connection, sockets } = setup();
    const states: string[] = [];
    connection.onStateChange((s) => states.push(s));
    connection.connect();
    await waitFor(() => sockets.length === 1, 'socket criado');
    sockets[0]!.open();
    await waitFor(() => sockets[0]!.sent.length === 1, 'auth enviado');
    assert.deepEqual(sockets[0]!.sent[0], { type: 'auth', token: 'token-valido' });
    sockets[0]!.authOk();
    await waitFor(() => connection.getState() === 'open', 'conexão abriu');
    assert.deepEqual(states, ['connecting', 'open']);
  });

  test('converte sentAt/serverTime de epoch ms (fio) para ISO (contrato) e repassa trip.status/location/resync', async () => {
    const { connection, sockets } = setup();
    const events: unknown[] = [];
    connection.onEvent((e) => events.push(e));
    connection.connect();
    await waitFor(() => sockets.length === 1, 'socket criado');
    sockets[0]!.open();
    const serverTimeMs = 1_780_000_000_000;
    sockets[0]!.authOk({ serverTime: serverTimeMs });
    await waitFor(() => events.length === 1, 'auth.ok entregue');
    assert.equal((events[0] as { serverTime: string }).serverTime, new Date(serverTimeMs).toISOString());

    const sentAtMs = 1_780_000_001_234;
    sockets[0]!.receive({ type: 'trip.status', tripId: 't1', seq: 3, status: 'in_progress', sentAt: sentAtMs });
    await waitFor(() => events.length === 2, 'trip.status entregue');
    assert.deepEqual(events[1], { type: 'trip.status', tripId: 't1', seq: 3, status: 'in_progress', sentAt: new Date(sentAtMs).toISOString() });

    sockets[0]!.receive({ type: 'trip.location', tripId: 't1', seq: 3, point: { latitude: -5.8, longitude: -35.2 }, at: '2026-12-01T10:00:00-03:00', sentAt: sentAtMs });
    await waitFor(() => events.length === 3, 'trip.location entregue');
    assert.deepEqual(events[2], { type: 'trip.location', tripId: 't1', seq: 3, point: { latitude: -5.8, longitude: -35.2 }, at: '2026-12-01T10:00:00-03:00', sentAt: new Date(sentAtMs).toISOString() });

    sockets[0]!.receive({ type: 'resync' });
    await waitFor(() => events.length === 4, 'resync entregue');
    assert.deepEqual(events[3], { type: 'resync' });

    // `ping` é interno (batimento) — nunca repassado, e quadro desconhecido é ignorado em silêncio.
    sockets[0]!.receive({ type: 'ping', serverTime: Date.now() });
    sockets[0]!.receive({ type: 'quadro.nunca.existiu' });
    await sleep(20);
    assert.equal(events.length, 4);
  });

  test('subscribeTrip/unsubscribeTrip mandam o quadro certo; reconectar re-assina tudo que era desejado', async () => {
    const { connection, sockets } = setup();
    connection.connect();
    await waitFor(() => sockets.length === 1, 'socket 1');
    sockets[0]!.open();
    sockets[0]!.authOk();
    await waitFor(() => connection.getState() === 'open', 'open 1');

    connection.subscribeTrip('t1' as TripId);
    await waitFor(() => sockets[0]!.sent.length === 2, 'subscribe enviado');
    assert.deepEqual(sockets[0]!.sent[1], { type: 'subscribe', tripId: 't1' });

    connection.unsubscribeTrip('t1' as TripId);
    await waitFor(() => sockets[0]!.sent.length === 3, 'unsubscribe enviado');
    assert.deepEqual(sockets[0]!.sent[2], { type: 'unsubscribe', tripId: 't1' });

    connection.subscribeTrip('t2' as TripId); // volta a querer uma corrida — precisa sobreviver à queda abaixo
    await waitFor(() => sockets[0]!.sent.length === 4, 'subscribe t2 enviado');

    // Queda SEM quadro de close do servidor (rede caiu) — reconecta sozinho com espera crescente.
    sockets[0]!.serverClose(1006);
    await waitFor(() => sockets.length === 2, 'reconectou', 1_000);
    sockets[1]!.open();
    sockets[1]!.authOk();
    await waitFor(() => connection.getState() === 'open', 'open 2', 1_000);
    // Re-assina t2 (continuava desejado) — mas NÃO t1 (foi desinscrito antes da queda).
    const resubscribed = sockets[1]!.sent.filter((f) => f['type'] === 'subscribe').map((f) => f['tripId']);
    assert.deepEqual(resubscribed, ['t2']);
  });
});

describe('createRealtimeConnection: reconexão e espera crescente (§4.2: "0,5→1→2→4→8 s")', () => {
  test('tentativas sucessivas esperam cada vez mais, até o teto da lista', async () => {
    const attemptAtMs: number[] = [];
    const { connection } = setup({
      createSocket: () => {
        attemptAtMs.push(Date.now());
        const s = new FakeSocket();
        queueMicrotask(() => s.serverClose(1006)); // nunca autentica — cada tentativa falha na hora
        return s;
      },
    } as never);
    connection.connect();
    await waitFor(() => attemptAtMs.length >= 4, 'quatro tentativas', 3_000);
    const gaps = attemptAtMs.slice(1).map((t, i) => t - attemptAtMs[i]!);
    // backoff configurado: [10, 20, 40] — a 4ª tentativa repete o último (40), nunca encolhe.
    assert.ok(gaps[0]! >= 8, `1º intervalo (~10ms): ${gaps[0]}`);
    assert.ok(gaps[1]! >= 18, `2º intervalo (~20ms): ${gaps[1]}`);
    assert.ok(gaps[2]! >= 36, `3º intervalo (~40ms): ${gaps[2]}`);
  });

  test('401 no socket NUNCA chama refresh por conta própria — só session.getValidAccessToken()', async () => {
    const session = fakeSession();
    const { connection, sockets } = setup({ session } as never);
    connection.connect();
    await waitFor(() => sockets.length === 1, 'socket 1');
    sockets[0]!.open();
    sockets[0]!.authOk();
    await waitFor(() => connection.getState() === 'open', 'open');
    const callsBeforeAuthFailure = session.calls();

    sockets[0]!.serverClose(4401); // token inválido/vencido — servidor recusou
    await waitFor(() => sockets.length === 2, 'reconectou depois do 4401', 1_000);
    // A ÚNICA forma de pedir token de novo é `getValidAccessToken` — nunca um método de refresh direto
    // (este objeto de sessão nem TEM um `refresh()`: se o código chamasse algo além do que foi
    // injetado, o teste já teria lançado `TypeError: ... is not a function`).
    assert.ok(session.calls() > callsBeforeAuthFailure);
  });

  test('sessão sem token válido (deslogado): fecha com auth_invalid e NÃO tenta de novo sozinho', async () => {
    const session = fakeSession('ignored', async () => ({ ok: false, error: { kind: 'unauthorized', code: 'no_session' } }));
    const { connection, sockets } = setup({ session } as never);
    const states: Array<{ state: string; reason?: string }> = [];
    connection.onStateChange((state, reason) => states.push({ state, ...(reason !== undefined ? { reason } : {}) }));
    connection.connect();
    await waitFor(() => states.some((s) => s.state === 'closed'), 'fechou');
    assert.deepEqual(states.at(-1), { state: 'closed', reason: 'auth_invalid' });
    await sleep(80); // tempo de sobra para o backoff mais curto, se existisse, já ter disparado
    assert.equal(sockets.length, 0); // nenhum socket chegou a ser aberto
  });
});

describe('createRealtimeConnection: batimento (§4.2/N13)', () => {
  test('sem NENHUM quadro por heartbeatTimeoutMs: fecha e reconecta (rede morta sem aviso de close)', async () => {
    const { connection, sockets } = setup();
    connection.connect();
    await waitFor(() => sockets.length === 1, 'socket 1');
    sockets[0]!.open();
    sockets[0]!.authOk();
    await waitFor(() => connection.getState() === 'open', 'open 1');

    // Nenhum `ping` chega (servidor manda a cada 20s em produção; aqui simplesmente nunca manda) —
    // depois de `heartbeatTimeoutMs` (60ms no teste) o próprio cliente desiste e reconecta.
    await waitFor(() => sockets.length === 2, 'reconectou por batimento morto', 1_000);
  });

  test('ping reseta o relógio do batimento — conexão viva não cai por falta de EVENTO de corrida', async () => {
    const { connection, sockets } = setup();
    connection.connect();
    await waitFor(() => sockets.length === 1, 'socket 1');
    sockets[0]!.open();
    sockets[0]!.authOk();
    await waitFor(() => connection.getState() === 'open', 'open');

    for (let i = 0; i < 4; i += 1) {
      await sleep(25); // < heartbeatTimeoutMs (60ms)
      sockets[0]!.receive({ type: 'ping', serverTime: Date.now() });
    }
    assert.equal(connection.getState(), 'open');
    assert.equal(sockets.length, 1); // nunca precisou reconectar
  });
});

describe('createRealtimeConnection: close() é definitivo', () => {
  test('close() não reconecta mais, mesmo depois de connect() ter sido chamado antes', async () => {
    const { connection, sockets } = setup();
    connection.connect();
    await waitFor(() => sockets.length === 1, 'socket 1');
    sockets[0]!.open();
    sockets[0]!.authOk();
    await waitFor(() => connection.getState() === 'open', 'open');

    connection.close();
    assert.equal(connection.getState(), 'closed');
    await sleep(100); // tempo de sobra para qualquer backoff indevido
    assert.equal(sockets.length, 1);
  });
});
