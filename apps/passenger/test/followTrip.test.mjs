// O aceite do motorista não pode mostrar a fase antes do motorista (`src/ride/followTrip.ts`): `/corrida` manda para a
// Home quem está em fase de motorista sem motorista.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followTrip } from '../src/ride/followTrip.ts';

const DRIVER = { driverId: 'd1', firstName: 'Bia', plate: 'ABC1D23' };
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** Porta falsa: `replies` é a fila de respostas de `status()`; cada uma é entregue quando o teste chama `answer()`. */
function setup(retryMs = 5) {
  const log = [];
  const pending = [];
  let emit;
  const port = {
    subscribe: (_id, listener) => ((emit = listener), () => log.push('unsubscribe')),
    status: () => new Promise((resolve) => pending.push(resolve)),
  };
  const stop = followTrip(port, 't1', {
    onStatus: (s) => log.push(`status:${s}`),
    onDriver: (d) => log.push(`driver:${d.driverId}`),
    onPickupCode: (c) => log.push(`code:${c}`),
    onFailed: (r) => log.push(`failed:${r}`),
    onCompleted: () => log.push('completed'),
    onBoarded: (at) => log.push(`boarded:${at}`),
    onLocation: (p) => log.push(`loc:${p.latitude}`),
  }, retryMs);
  return {
    log,
    pending,
    stop,
    emit: (status) => emit({ type: 'status', status }),
    move: (latitude) => emit({ type: 'location', point: { latitude, longitude: -35.2 } }),
    answer: async (reply) => (pending.shift()(reply), tick()),
  };
}
const ok = (data) => ({ ok: true, data, origin: 'real' });

test('aceite: a fase só muda depois do motorista e do código', async () => {
  const t = setup();
  t.emit('driver_assigned');
  await tick();
  assert.deepEqual(t.log, [], 'nada aparece enquanto o motorista não chegou');
  await t.answer(ok({ driver: DRIVER, pickupCode: '2217' }));
  assert.deepEqual(t.log, ['driver:d1', 'code:2217', 'status:driver_assigned']);
  t.stop();
});

test('fases seguintes com o motorista conhecido são imediatas, e o embarque apaga o código', async () => {
  const t = setup();
  t.emit('driver_assigned');
  await t.answer(ok({ driver: DRIVER, pickupCode: '2217' }));
  t.log.length = 0;
  t.emit('driver_arrived');
  t.emit('in_progress');
  t.emit('completed');
  assert.deepEqual(t.log, ['status:driver_arrived', 'code:undefined', 'status:in_progress', 'status:completed', 'completed']);
  t.stop();
});

test('hora do embarque vem do servidor, e a leitura que falha é repetida', async () => {
  const t = setup();
  t.emit('driver_assigned');
  await t.answer(ok({ driver: DRIVER, pickupCode: '2217' }));
  t.log.length = 0;
  t.emit('in_progress');
  await t.answer({ ok: false });
  await tick(20);
  await t.answer(ok({ driver: DRIVER, startedAt: '2027-01-01T12:00:00.000Z' }));
  assert.deepEqual(t.log, ['code:undefined', 'status:in_progress', 'boarded:2027-01-01T12:00:00.000Z']);
  t.stop();
});

test('eventos rápidos: a leitura velha é descartada e vale a última fase', async () => {
  const t = setup();
  t.emit('driver_assigned');
  t.emit('in_progress');
  await t.answer(ok({ driver: DRIVER, pickupCode: '2217' }));
  assert.deepEqual(t.log, []);
  await t.answer(ok({ driver: DRIVER }));
  assert.deepEqual(t.log, ['driver:d1', 'code:undefined', 'status:in_progress']);
  t.stop();
});

test('leitura que falha é repetida, em vez de prender a tela na busca', async () => {
  const t = setup();
  t.emit('driver_assigned');
  await t.answer({ ok: false, error: { kind: 'network', retryable: true } });
  assert.deepEqual(t.log, []);
  await tick(30);
  await t.answer(ok({ driver: DRIVER, pickupCode: '2217' }));
  assert.equal(t.log.at(-1), 'status:driver_assigned');
  t.stop();
});

test('motorista cancelou: volta para a busca e o próximo motorista é lido de novo', async () => {
  const t = setup();
  t.emit('driver_assigned');
  await t.answer(ok({ driver: DRIVER, pickupCode: '2217' }));
  t.emit('searching_driver');
  t.log.length = 0;
  t.emit('driver_assigned');
  await t.answer(ok({ driver: { ...DRIVER, driverId: 'd2' }, pickupCode: '9' }));
  assert.deepEqual(t.log, ['driver:d2', 'code:9', 'status:driver_assigned']);
  t.stop();
});

test('depois de parar, resposta atrasada não muda nada', async () => {
  const t = setup();
  t.emit('driver_assigned');
  t.stop();
  await t.answer(ok({ driver: DRIVER, pickupCode: '2217' }));
  assert.deepEqual(t.log, ['unsubscribe']);
});

test('posição do motorista é repassada, e só depois de ele ser conhecido', async () => {
  const t = setup();
  t.emit('driver_en_route');
  t.move(-5.8);
  assert.deepEqual(t.log, [], 'antes do motorista não há de quem ser a posição');
  await t.answer(ok({ driver: DRIVER, pickupCode: '2217' }));
  t.log.length = 0;
  t.move(-5.81);
  assert.deepEqual(t.log, ['loc:-5.81']);
  t.emit('searching_driver');
  t.move(-5.82);
  assert.deepEqual(t.log, ['loc:-5.81', 'status:searching_driver'], 'posição atrasada do motorista que saiu');
  t.stop();
});
