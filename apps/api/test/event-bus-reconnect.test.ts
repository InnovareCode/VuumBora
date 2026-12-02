/**
 * `EventBus.onReconnect` (acréscimo da fatia C6, `jobs/event-bus.ts`): dispara quando a conexão de
 * ESCUTA cai e volta — nunca na conexão inicial (essa é `ready`). C6 usa isto para mandar `resync`
 * (§4.2) a toda conexão viva: "o servidor pode ter perdido avisos no meio". Prova contra uma queda DE
 * VERDADE (`pg_terminate_backend` no backend do listener, não um `client.end()` chamado por fora —
 * isso simularia um `close()` ordenado, que não deve reconectar).
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createPostgresEventBus, type EventBus } from '../src/jobs/event-bus.js';
import { env } from '../src/env.js';
import { pool, prepareDatabase, shutdown } from './helpers/harness.js';

before(prepareDatabase);
after(shutdown);

const openBuses: EventBus[] = [];
after(async () => {
  await Promise.all(openBuses.map((b) => b.close()));
});

async function waitFor(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (condition()) return;
    if (Date.now() > deadline) throw new Error('condição não satisfeita a tempo');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function killListenerBackend(applicationName: string): Promise<void> {
  const result = await pool.query('SELECT pg_terminate_backend(pid) AS killed FROM pg_stat_activity WHERE application_name = $1', [applicationName]);
  assert.ok(result.rows.length > 0 && result.rows[0]!['killed'] === true, 'não achou o backend do listener para derrubar (nome de aplicação errado?)');
}

test('onReconnect dispara depois de uma queda real da conexão de escuta, nunca na conexão inicial', async () => {
  const applicationName = `c6-test-${randomUUID().slice(0, 8)}`;
  const url = new URL(env.DATABASE_URL);
  url.searchParams.set('application_name', applicationName);
  const bus = createPostgresEventBus(url.toString());
  openBuses.push(bus);
  await bus.ready;

  let reconnectCount = 0;
  const unsubscribe = bus.onReconnect(() => {
    reconnectCount += 1;
  });

  // Ainda não houve queda nenhuma: a conexão inicial (`ready`) NUNCA conta como reconexão.
  assert.equal(reconnectCount, 0);

  await killListenerBackend(applicationName);
  await waitFor(() => reconnectCount === 1);
  assert.equal(reconnectCount, 1, 'exatamente uma reconexão para uma queda');

  unsubscribe();
  await killListenerBackend(applicationName);
  // Deu tempo de reconectar (de novo) e o listener já foi cancelado — não deve contar.
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(reconnectCount, 1, 'listener cancelado não conta mais');
});

test('subscribe continua funcionando depois da reconexão (reassina os canais)', async () => {
  const applicationName = `c6-test-${randomUUID().slice(0, 8)}`;
  const url = new URL(env.DATABASE_URL);
  url.searchParams.set('application_name', applicationName);
  const bus = createPostgresEventBus(url.toString());
  openBuses.push(bus);
  await bus.ready;

  const received: string[] = [];
  bus.subscribe('c6_test_channel', (payload) => received.push(payload));

  await killListenerBackend(applicationName);
  // Espera a reconexão realmente ter acontecido antes de publicar (senão o NOTIFY pode se perder na janela de troca).
  let reconnected = false;
  bus.onReconnect(() => {
    reconnected = true;
  });
  await waitFor(() => reconnected);

  const client = await pool.connect();
  try {
    await client.query(`SELECT pg_notify('c6_test_channel', 'depois-da-queda')`);
  } finally {
    client.release();
  }
  await waitFor(() => received.includes('depois-da-queda'));
});
