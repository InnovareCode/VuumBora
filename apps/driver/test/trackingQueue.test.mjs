// `createTrackingQueue` (`src/location/driverLocationPort.types.ts`) — serializa `startTracking`/
// `stopTracking` das duas portas (nativa e web) para a última intenção sempre vencer (rodada 2 do F06,
// achado 1: um `stop()` chamado enquanto um `start()` ainda estava no meio do `await` nativo terminava
// ANTES dele, e o `start()` registrava a tarefa DEPOIS — a captura ficava ligada mesmo depois de
// offline/deslogado). Roda com: npm test --workspace=apps/driver (node --import tsx --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrackingQueue } from '../src/location/driverLocationPort.types.ts';

test('a última intenção vence: stop() pedido durante o start() ainda em andamento termina com o backend PARADO', async () => {
  const log = [];
  const enqueue = createTrackingQueue();
  let running = false;

  async function slowStart() {
    log.push('start:begin');
    await new Promise((resolve) => setTimeout(resolve, 30)); // nativo demorado (ex.: Location.startLocationUpdatesAsync)
    running = true;
    log.push('start:end');
    return { ok: true };
  }
  async function fastStop() {
    log.push('stop:begin');
    running = false;
    log.push('stop:end');
  }

  const startPromise = enqueue(() => slowStart());
  const stopPromise = enqueue(() => fastStop()); // pedido ANTES do start() terminar, sem esperar

  await Promise.all([startPromise, stopPromise]);

  assert.equal(running, false, 'a última intenção (parar) tem que vencer, mesmo pedida durante o start() ainda em andamento');
  assert.deepEqual(log, ['start:begin', 'start:end', 'stop:begin', 'stop:end'], 'serializado: stop só roda DEPOIS do start terminar, nunca entrelaçado');
});

test('3 chamadas em sequência (start, stop, start de novo) aplicam na ordem — nenhuma pula a fila', async () => {
  const enqueue = createTrackingQueue();
  const applied = [];
  function op(name, delayMs) {
    return enqueue(async () => {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      applied.push(name);
    });
  }
  // A 1ª demora mais que as outras duas — sem fila, poderia terminar por último.
  const all = Promise.all([op('start-10s', 25), op('stop', 1), op('start-5s', 1)]);
  await all;
  assert.deepEqual(applied, ['start-10s', 'stop', 'start-5s']);
});

test('sem serializar, o bug é real: start lento + stop rápido concorrentes deixam o backend RODANDO (contraste)', async () => {
  // Reproduz o comportamento ANTIGO (chamando os dois direto, sem createTrackingQueue) para deixar claro
  // que a fila acima não está "testando o óbvio": sem ela, a inversão acontece de verdade.
  let running = false;
  async function slowStart() {
    await new Promise((resolve) => setTimeout(resolve, 30));
    running = true;
  }
  async function fastStop() {
    running = false;
  }
  await Promise.all([slowStart(), fastStop()]);
  assert.equal(running, true, 'confirma o bug: sem serializar, o start que termina DEPOIS vence, mesmo pedido antes do stop');
});
