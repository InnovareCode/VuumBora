// Regras puras da corrida ativa do motorista (M07 a M10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createActionKeys, isStaleSnapshot, rideViewOf, straightLineMeters } from '../src/ride/rideTripModel.ts';

const fail = (kind) => ({ ok: false, error: { kind } });

test('o status do servidor decide a fase; o que não é corrida deste motorista encerra a tela', () => {
  assert.deepEqual(rideViewOf('driver_assigned'), { phase: 'en_route' });
  assert.deepEqual(rideViewOf('driver_en_route'), { phase: 'en_route' });
  assert.deepEqual(rideViewOf('driver_arrived'), { phase: 'arrived' });
  assert.deepEqual(rideViewOf('in_progress'), { phase: 'in_progress' });
  assert.deepEqual(rideViewOf('completed'), { end: 'completed' });
  assert.deepEqual(rideViewOf('cancelled'), { end: 'cancelled' });
  assert.deepEqual(rideViewOf('searching_driver'), { end: 'gone' });
});

test('resposta atrasada da mesma corrida é descartada; corrida nova nunca é', () => {
  const now = { tripId: 'a', seq: 5 };
  assert.equal(isStaleSnapshot(null, { tripId: 'a', seq: 0 }), false);
  assert.equal(isStaleSnapshot(now, { tripId: 'a', seq: 4 }), true);
  assert.equal(isStaleSnapshot(now, { tripId: 'a', seq: 5 }), false);
  assert.equal(isStaleSnapshot(now, { tripId: 'b', seq: 1 }), false);
});

test('sem resposta do servidor a mesma ação repete com a MESMA chave', () => {
  let n = 0;
  const keys = createActionKeys(() => `k${(n += 1)}`);
  assert.equal(keys.keyFor('complete'), 'k1');
  keys.settle('complete', fail('network'));
  assert.equal(keys.keyFor('complete'), 'k1');
  keys.settle('complete', fail('unavailable'));
  assert.equal(keys.keyFor('complete'), 'k1');
  assert.equal(keys.keyFor('start:1234'), 'k2', 'outra ação tem outra chave');
});

test('resposta definitiva libera a chave: a próxima tentativa é uma ação nova', () => {
  for (const reply of [{ ok: true, data: null, origin: 'real' }, fail('conflict'), fail('validation')]) {
    let n = 0;
    const keys = createActionKeys(() => `k${(n += 1)}`);
    keys.keyFor('start:1111');
    keys.settle('start:1111', reply);
    assert.equal(keys.keyFor('start:1111'), 'k2');
  }
});

test('linha reta: zero no mesmo ponto e ~1,2 km entre dois pontos de Natal', () => {
  const a = { latitude: -5.796, longitude: -35.211 };
  assert.equal(straightLineMeters(a, a), 0);
  const distance = straightLineMeters(a, { latitude: -5.805, longitude: -35.205 });
  assert.ok(distance > 1150 && distance < 1250, `veio ${distance}`);
});
