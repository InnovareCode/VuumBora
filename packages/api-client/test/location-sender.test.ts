/**
 * `createLocationSender` (M5, C7): fila persistente de posição do motorista. Prova em memória (sem
 * rede) — o transporte real é `createDriverLocationHttpAdapter`, provado à parte por
 * `driver-ride-http.test.ts`.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createLocationSender } from '../src/driver/location-sender';
import { createMemorySessionStorage } from '../src/identity/session-storage';
import type { Result } from '../src/index';
import type { LocationFix } from '../src/driver/types';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(condition: () => boolean, what: string, timeoutMs = 2_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor: ${what} não aconteceu em ${timeoutMs} ms`);
    await sleep(2);
  }
}

function fix(at: string): LocationFix {
  return { point: { latitude: -5.8, longitude: -35.2 }, at, mocked: false };
}

function fakeSend(behavior: (batch: readonly LocationFix[]) => Result<void>) {
  const batches: (readonly LocationFix[])[] = [];
  return {
    batches,
    send: async (fixes: readonly LocationFix[]): Promise<Result<void>> => {
      batches.push(fixes);
      return behavior(fixes);
    },
  };
}

const OK: Result<void> = { ok: true, data: undefined, origin: 'real' };
const NETWORK_DOWN: Result<void> = { ok: false, error: { kind: 'network', retryable: true } };
const DEFINITIVE: Result<void> = { ok: false, error: { kind: 'unauthorized' } };

describe('createLocationSender: lote e persistência', () => {
  test('enqueue + flushNow manda tudo num lote só, abaixo do teto', async () => {
    const storage = createMemorySessionStorage();
    const sent = fakeSend(() => OK);
    const sender = createLocationSender({ send: sent.send, storage });
    sender.enqueue(fix('2026-12-01T10:00:00-03:00'));
    sender.enqueue(fix('2026-12-01T10:00:05-03:00'));
    await sender.flushNow();
    assert.equal(sent.batches.length, 1);
    assert.equal(sent.batches[0]!.length, 2);
    assert.equal(sender.queueLength(), 0);
  });

  test('acima do teto de lote: manda em vários lotes seguidos, sem esperar o próximo flushNow', async () => {
    const storage = createMemorySessionStorage();
    const sent = fakeSend(() => OK);
    const sender = createLocationSender({ send: sent.send, storage, maxBatchSize: 3 });
    for (let i = 0; i < 7; i += 1) sender.enqueue(fix(`2026-12-01T10:00:${String(i).padStart(2, '0')}-03:00`));
    await sender.flushNow();
    assert.deepEqual(sent.batches.map((b) => b.length), [3, 3, 1]);
    assert.equal(sender.queueLength(), 0);
  });

  test('sobrevive a "reinício do app": o que ficou na fila é lido de volta por um sender NOVO sobre o MESMO armazenamento', async () => {
    const storage = createMemorySessionStorage();
    const neverSends = fakeSend(() => NETWORK_DOWN); // simula o app fechando ANTES de conseguir mandar
    const first = createLocationSender({ send: neverSends.send, storage });
    first.enqueue(fix('2026-12-01T10:00:00-03:00'));
    await first.flushNow(); // tenta, falha (rede), fica na fila — e PERSISTIDA
    assert.equal(neverSends.batches.length, 1);

    const sentNow = fakeSend(() => OK);
    const second = createLocationSender({ send: sentNow.send, storage }); // "reabriu o app"
    second.enqueue(fix('2026-12-01T10:05:00-03:00')); // um fix novo, já capturado no boot novo
    await second.flushNow();
    assert.equal(sentNow.batches.length, 1);
    assert.equal(sentNow.batches[0]!.length, 2, 'o fix antigo (persistido) + o novo, nessa ordem');
    assert.deepEqual(sentNow.batches[0]!.map((f) => f.at), ['2026-12-01T10:00:00-03:00', '2026-12-01T10:05:00-03:00']);
  });

  test('teto de fila: cheia, descarta os MAIS ANTIGOS primeiro', async () => {
    const storage = createMemorySessionStorage();
    const sent = fakeSend(() => NETWORK_DOWN); // nunca esvazia — só acumula
    let dropped: Array<{ count: number; reason: string }> = [];
    const sender = createLocationSender({ send: sent.send, storage, maxQueueLength: 3, onDropped: (count, reason) => dropped.push({ count, reason }) });
    for (let i = 0; i < 5; i += 1) sender.enqueue(fix(`2026-12-01T10:00:0${i}-03:00`));
    assert.equal(sender.queueLength(), 3);
    await sender.flushNow();
    assert.deepEqual(sent.batches[0]!.map((f) => f.at), ['2026-12-01T10:00:02-03:00', '2026-12-01T10:00:03-03:00', '2026-12-01T10:00:04-03:00']);
    // Cada `enqueue()` que passa do teto descarta na hora (1 por vez aqui: 5 chamadas, teto 3) — o que
    // importa é a SOMA e o motivo, não quantos eventos de descarte aconteceram.
    assert.equal(dropped.filter((d) => d.reason === 'queue_full').reduce((sum, d) => sum + d.count, 0), 2);
  });
});

describe('createLocationSender: erro transitório x definitivo', () => {
  test('falha transitória (rede/unavailable/rate_limited): o lote FICA na fila para o próximo flush', async () => {
    const storage = createMemorySessionStorage();
    let fail = true;
    const sent = fakeSend(() => (fail ? NETWORK_DOWN : OK));
    const sender = createLocationSender({ send: sent.send, storage });
    sender.enqueue(fix('2026-12-01T10:00:00-03:00'));
    await sender.flushNow();
    assert.equal(sender.queueLength(), 1, 'continua na fila depois da falha de rede');

    fail = false;
    await sender.flushNow();
    assert.equal(sender.queueLength(), 0, 'saiu assim que a rede voltou — nada foi perdido');
  });

  test('falha definitiva (ex.: sessão morta): descarta o lote — não trava a fila para sempre', async () => {
    const storage = createMemorySessionStorage();
    let dropped = 0;
    const sent = fakeSend(() => DEFINITIVE);
    const sender = createLocationSender({ send: sent.send, storage, onDropped: (count, reason) => reason === 'rejected' && (dropped += count) });
    sender.enqueue(fix('2026-12-01T10:00:00-03:00'));
    sender.enqueue(fix('2026-12-01T10:05:00-03:00'));
    await sender.flushNow();
    assert.equal(sender.queueLength(), 0);
    assert.equal(dropped, 2);
  });

  test('chamadas concorrentes a flushNow compartilham o MESMO envio (nunca dois lotes ao mesmo tempo)', async () => {
    const storage = createMemorySessionStorage();
    let inFlight = 0;
    let maxConcurrent = 0;
    const sender = createLocationSender({
      send: async () => {
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        await sleep(20);
        inFlight -= 1;
        return OK;
      },
      storage,
    });
    sender.enqueue(fix('2026-12-01T10:00:00-03:00'));
    await Promise.all([sender.flushNow(), sender.flushNow(), sender.flushNow()]);
    assert.equal(maxConcurrent, 1);
  });
});

describe('createLocationSender: start()/stop()', () => {
  test('start() liga o envio periódico; stop() desliga', async () => {
    const storage = createMemorySessionStorage();
    const sent = fakeSend(() => OK);
    const sender = createLocationSender({ send: sent.send, storage, flushIntervalMs: 15 });
    sender.enqueue(fix('2026-12-01T10:00:00-03:00'));
    sender.start();
    await waitFor(() => sent.batches.length >= 1, 'o temporizador mandou sozinho');
    sender.stop();
    const countAtStop = sent.batches.length;
    await sleep(60);
    assert.equal(sent.batches.length, countAtStop, 'depois do stop(), nada mais é mandado');
  });
});
