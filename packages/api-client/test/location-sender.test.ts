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

describe('createLocationSender: clear() (sair da conta, rodada 2 do F06)', () => {
  test('clear() esvazia a fila em memória E no disco — um sender novo sobre o MESMO armazenamento não acha nada', async () => {
    const storage = createMemorySessionStorage();
    const sent = fakeSend(() => NETWORK_DOWN); // nunca entrega — fica retido, como se a rede tivesse caído
    const sender = createLocationSender({ send: sent.send, storage });
    sender.enqueue(fix('2026-12-01T10:00:00-03:00'));
    await sender.flushNow();
    assert.equal(sender.queueLength(), 1, 'ficou retido (falha de rede) antes do clear()');

    await sender.clear();
    assert.equal(sender.queueLength(), 0);

    // "entrou outra conta no mesmo aparelho": um sender NOVO sobre o MESMO storage não deve herdar o rastro.
    const nextAccountSend = fakeSend(() => OK);
    const nextAccount = createLocationSender({ send: nextAccountSend.send, storage });
    nextAccount.enqueue(fix('2026-12-01T11:00:00-03:00'));
    await nextAccount.flushNow();
    assert.deepEqual(
      nextAccountSend.batches[0]!.map((f) => f.at),
      ['2026-12-01T11:00:00-03:00'],
      'só o fix da conta nova — nada da conta anterior sobrou no disco',
    );
  });

  test('clear() desliga o temporizador — nada mandado depois, mesmo que start() tenha sido chamado antes', async () => {
    const storage = createMemorySessionStorage();
    const sent = fakeSend(() => OK);
    const sender = createLocationSender({ send: sent.send, storage, flushIntervalMs: 15 });
    sender.enqueue(fix('2026-12-01T10:00:00-03:00'));
    sender.start();
    await waitFor(() => sent.batches.length >= 1, 'o temporizador mandou sozinho');
    await sender.clear();
    const countAtClear = sent.batches.length;
    await sleep(60);
    assert.equal(sent.batches.length, countAtClear, 'depois do clear(), o temporizador não manda mais nada');
  });

  test('flush em voo não ressuscita o que clear() acabou de apagar (envio lento termina DEPOIS do clear())', async () => {
    const storage = createMemorySessionStorage();
    const release: { fn: (() => void) | null } = { fn: null };
    const sent = fakeSend(() => OK);
    const sender = createLocationSender({
      send: async (fixes) => {
        await new Promise<void>((resolve) => {
          release.fn = resolve;
        });
        return sent.send(fixes);
      },
      storage,
    });
    sender.enqueue(fix('2026-12-01T10:00:00-03:00'));
    const flush = sender.flushNow(); // trava em `release.fn`, com o fix já capturado no lote em voo

    await sender.clear(); // "saiu da conta" enquanto o envio ainda está pendurado
    assert.equal(sender.queueLength(), 0);

    release.fn?.(); // destrava o envio em voo — ele ainda vai terminar com sucesso
    await flush;

    assert.equal(sender.queueLength(), 0, 'continua vazia: o envio em voo só REMOVE da fila atual, nunca a repõe');
    const storedRaw = await storage.getItem('vuumbora.driver.location_queue');
    assert.deepEqual(storedRaw ? JSON.parse(storedRaw) : null, [], 'o disco também não voltou a ter o fix antigo');
  });

  test('ponto da conta NOVA enfileirado com o envio da antiga em voo não é descartado', async () => {
    const release: { fn: (() => void) | null } = { fn: null };
    const sent = fakeSend(() => OK);
    let first = true;
    const sender = createLocationSender({
      send: async (fixes) => {
        if (first) {
          first = false;
          await new Promise<void>((resolve) => {
            release.fn = resolve;
          });
        }
        return sent.send(fixes);
      },
      storage: createMemorySessionStorage(),
    });
    sender.enqueue(fix('2026-12-01T10:00:00-03:00'));
    const flush = sender.flushNow();
    await waitFor(() => release.fn !== null, 'o envio da conta antiga está em voo');
    await sender.clear();
    sender.enqueue(fix('2026-12-01T11:00:00-03:00'));
    release.fn?.();
    await flush;
    assert.equal(sender.queueLength(), 1, 'o ponto da conta nova continua na fila');
  });

  test('clear() com a leitura do disco ainda em curso não deixa a fila antiga voltar', async () => {
    const storage = createMemorySessionStorage();
    await storage.setItem('vuumbora.driver.location_queue', JSON.stringify([fix('2026-12-01T10:00:00-03:00')]));
    const slow = {
      ...storage,
      getItem: async (key: string) => {
        const value = await storage.getItem(key);
        await sleep(20);
        return value;
      },
    };
    const sender = createLocationSender({ send: fakeSend(() => NETWORK_DOWN).send, storage: slow });
    const flush = sender.flushNow(); // começa a ler o disco
    await sender.clear();
    await flush;
    assert.equal(sender.queueLength(), 0);
  });
});

describe('flushIfDue: envio puxado pela leitura do GPS, sem temporizador (app fechado pelos recentes)', () => {
  test('sem start(): cada leitura no ritmo do ciclo sai na hora, mesmo chegando um pouco adiantada', async () => {
    let clock = 0;
    const sent = fakeSend(() => OK);
    const sender = createLocationSender({ send: sent.send, storage: createMemorySessionStorage(), flushIntervalMs: 10_000, now: () => clock });
    for (const at of [0, 9_950, 19_900]) {
      clock = at;
      sender.enqueue(fix(new Date(at).toISOString()));
      await sender.flushIfDue();
    }
    assert.deepEqual(sent.batches.map((b) => b.length), [1, 1, 1]);
  });

  test('leitura a cada 5 s (em corrida) não dobra os envios: junta duas por ciclo', async () => {
    let clock = 0;
    const sent = fakeSend(() => OK);
    const sender = createLocationSender({ send: sent.send, storage: createMemorySessionStorage(), flushIntervalMs: 10_000, now: () => clock });
    for (const at of [0, 5_000, 10_000, 15_000, 20_000]) {
      clock = at;
      sender.enqueue(fix(new Date(at).toISOString()));
      await sender.flushIfDue();
    }
    assert.deepEqual(sent.batches.map((b) => b.length), [1, 2, 2]);
  });
});
