// `createOnlineReconciler` (F06): o que acontece com online/offline quando a conta entra ou o app reabre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineReconciler } from '../src/ride/onlineReconciler.ts';

const TRIP = { tripId: 't1' };
const ok = (data) => ({ ok: true, data, origin: 'real' });
const fail = (kind) => ({ ok: false, error: { kind } });

function setup(replies) {
  const log = [];
  const retries = [];
  const reconciler = createOnlineReconciler({
    currentTrip: async () => replies.shift(),
    resume: (trip) => log.push(`resume:${trip.tripId}`),
    alignOffline: () => log.push('offline'),
    schedule: (run) => retries.push(run),
  });
  return { log, retries, reconciler };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('corrida atribuída retoma; nenhuma corrida alinha para offline', async () => {
  const a = setup([ok(TRIP)]);
  await a.reconciler.reconcile();
  assert.deepEqual(a.log, ['resume:t1']);
  const b = setup([ok(null)]);
  await b.reconciler.reconcile();
  assert.deepEqual(b.log, ['offline']);
});

test('sem rede NÃO é "sem corrida": não derruba, tenta de novo e retoma quando a rede volta', async () => {
  const s = setup([fail('network'), ok(TRIP)]);
  await s.reconciler.reconcile();
  assert.deepEqual(s.log, []);
  assert.equal(s.retries.length, 1);
  s.retries[0]();
  await settle();
  assert.deepEqual(s.log, ['resume:t1']);
});

test('recusa definitiva (conta sem cadastro) não repete nem mexe no servidor', async () => {
  const s = setup([fail('forbidden')]);
  await s.reconciler.reconcile();
  assert.deepEqual([s.log.length, s.retries.length], [0, 0]);
});

test('resposta atrasada não atropela uma intenção mais nova (ligou, desligou ou saiu da conta)', async () => {
  const s = setup([ok(null)]);
  const pending = s.reconciler.reconcile();
  const isCurrent = s.reconciler.begin();
  await pending;
  assert.deepEqual(s.log, []);
  assert.equal(isCurrent(), true);
});

test('repetição agendada morre se a conta saiu antes dela', async () => {
  const s = setup([fail('network'), ok(TRIP)]);
  await s.reconciler.reconcile();
  s.reconciler.begin();
  s.retries[0]();
  await settle();
  assert.deepEqual(s.log, []);
});

test('app encerrado com o motorista no ar: volta online em vez de cair para offline', async () => {
  const run = async (interrupted) => {
    const log = [];
    await createOnlineReconciler({
      currentTrip: async () => ok(null),
      resume: () => log.push('resume'),
      alignOffline: () => log.push('offline'),
      wasInterrupted: async () => interrupted,
      resumeOnline: () => log.push('online'),
    }).reconcile();
    return log;
  };
  assert.deepEqual(await run(true), ['online']);
  assert.deepEqual(await run(false), ['offline']);
});

test('saiu da conta enquanto o servidor respondia: não liga nem desliga nada', async () => {
  const log = [];
  let answer;
  const reconciler = createOnlineReconciler({
    currentTrip: async () => ok(null),
    resume: () => log.push('resume'),
    alignOffline: () => log.push('offline'),
    wasInterrupted: () => new Promise((resolve) => (answer = resolve)),
    resumeOnline: () => log.push('online'),
  });
  const pending = reconciler.reconcile();
  await settle();
  reconciler.begin();
  answer(true);
  await pending;
  assert.deepEqual(log, []);
});
