/**
 * `runWorker` (C3): o laço que reivindica, dorme e desliga. Prova, num processo só, o que a
 * fila por si (`jobs-queue.test.ts`) não cobre: acordar por NOTIFY (não só por poll), reassumir
 * trabalho atrasado no boot (reinício), e desligamento ordenado esperando o trabalho em andamento.
 * O teste de "dois trabalhadores nunca pegam o mesmo trabalho" com dois PROCESSOS reais está em
 * `jobs-two-workers.test.ts` — aqui o laço roda sempre no MESMO processo do teste.
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { enqueueJob } from '../src/jobs/queue.js';
import { createJobRegistry } from '../src/jobs/registry.js';
import { runWorker, type WorkerHandle } from '../src/jobs/runner.js';
import { env } from '../src/env.js';
import { pool, prepareDatabase, shutdown } from './helpers/harness.js';

before(prepareDatabase);
after(shutdown);
beforeEach(async () => {
  await pool.query('DELETE FROM jobs');
});

const openHandles: WorkerHandle[] = [];
after(async () => {
  await Promise.all(openHandles.map((h) => h.stop()));
});

function startWorker(overrides: Partial<Parameters<typeof runWorker>[0]> = {}) {
  const registry = overrides.registry ?? createJobRegistry();
  const handle = runWorker({
    pool,
    databaseUrl: env.DATABASE_URL,
    registry,
    pollIntervalMs: 20_000, // bem maior que qualquer timeout de teste: se o job rodar, foi o NOTIFY (ou o boot), não o poll
    ...overrides,
  });
  openHandles.push(handle);
  return handle;
}

async function waitFor(condition: () => Promise<boolean> | boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await condition()) return;
    if (Date.now() > deadline) throw new Error('condição não satisfeita a tempo');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function enqueueDispatch(payload: Record<string, unknown> = {}): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { id } = await enqueueJob(client, { kind: 'dispatch', tripId: null, payload });
    await client.query('COMMIT');
    return id!;
  } finally {
    client.release();
  }
}

describe('runWorker — trabalho atrasado roda depois de um reinício', () => {
  test('um trabalho pendente/vencido, criado ANTES do boot, é reivindicado logo no início (sem esperar NOTIFY nem poll)', async () => {
    const id = await enqueueDispatch({ scenario: 'atrasado' });
    const registry = createJobRegistry();
    let ran = false;
    registry.register('dispatch', async () => {
      ran = true;
    });
    const handle = startWorker({ registry });
    await waitFor(async () => (await pool.query(`SELECT status FROM jobs WHERE id = $1`, [id])).rows[0]?.status === 'done');
    assert.ok(ran);
    await handle.stop();
  });
});

describe('runWorker — despertar por NOTIFY, não só por poll', () => {
  test('trabalho enfileirado DEPOIS do boot é processado bem antes do intervalo de poll', async () => {
    const registry = createJobRegistry();
    let ran = false;
    registry.register('dispatch', async () => {
      ran = true;
    });
    const handle = startWorker({ registry });
    await handle.ready; // LISTEN já assinado — sem isto, esperar um tempo fixo seria um sleep de corrida

    const start = Date.now();
    const id = await enqueueDispatch({ scenario: 'notify' });
    await waitFor(async () => (await pool.query(`SELECT status FROM jobs WHERE id = $1`, [id])).rows[0]?.status === 'done');
    const elapsedMs = Date.now() - start;
    assert.ok(ran);
    assert.ok(elapsedMs < 5_000, `levou ${elapsedMs}ms — muito perto do pollIntervalMs (20000ms) para ter sido o NOTIFY`);
    await handle.stop();
  });
});

describe('runWorker — desligamento ordenado', () => {
  test('stop() espera o trabalho EM ANDAMENTO terminar e não reivindica trabalho novo depois', async () => {
    let releaseHandler: (() => void) | null = null;
    const inHandler = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });
    const registry = createJobRegistry();
    const order: string[] = [];
    registry.register('dispatch', async (job) => {
      order.push(`start:${job.payload['scenario']}`);
      if (job.payload['scenario'] === 'trava') {
        await inHandler; // só libera quando o teste chamar releaseHandler()
      }
      order.push(`end:${job.payload['scenario']}`);
    });

    const handle = startWorker({ registry, pollIntervalMs: 50 });
    await handle.ready;
    const stuckId = await enqueueDispatch({ scenario: 'trava' });
    await waitFor(() => order.includes('start:trava'));

    // Enfileira um SEGUNDO trabalho enquanto o primeiro está travado dentro do handler.
    const secondId = await enqueueDispatch({ scenario: 'depois' });

    const stopPromise = handle.stop();
    let stoppedBeforeRelease = false;
    void stopPromise.then(() => {
      stoppedBeforeRelease = true;
    });

    // Dá ao laço a chance de errar (reivindicar o segundo trabalho) antes de liberar o primeiro.
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(stoppedBeforeRelease, false, 'stop() não pode terminar enquanto o trabalho em andamento não terminou');
    assert.equal((await pool.query(`SELECT status FROM jobs WHERE id = $1`, [secondId])).rows[0].status, 'pending', 'parou de pedir trabalho novo');

    releaseHandler!();
    await stopPromise;

    assert.deepEqual(order, ['start:trava', 'end:trava'], 'o segundo trabalho nunca começou — stop() cortou o laço antes dele');
    assert.equal((await pool.query(`SELECT status FROM jobs WHERE id = $1`, [stuckId])).rows[0].status, 'done');
    assert.equal((await pool.query(`SELECT status FROM jobs WHERE id = $1`, [secondId])).rows[0].status, 'pending', 'ainda intocado depois do stop');
  });
});
