// A marca "estava online há pouco" (`src/ride/onlineMarker.ts`): religa quem o Android encerrou, nunca quem desligou.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineMarker, ONLINE_MARK_INTERVAL_MS, ONLINE_MARK_MAX_AGE_MS } from '../src/ride/onlineMarker.ts';

const T0 = 1_800_000_000_000;
function memory() {
  const items = new Map();
  const log = [];
  return {
    log,
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => {
      await new Promise((resolve) => setImmediate(resolve));
      log.push('grava');
      items.set(key, value);
    },
    removeItem: async (key) => {
      log.push('apaga');
      items.delete(key);
    },
  };
}

test('app encerrado e reaberto: vale até o limite de idade e não depois', async () => {
  const storage = memory();
  const before = createOnlineMarker(storage);
  before.touch(T0);
  await before.wasRecentlyOnline(T0);
  const reopened = createOnlineMarker(storage);
  assert.equal(await reopened.wasRecentlyOnline(T0 + ONLINE_MARK_MAX_AGE_MS), true);
  assert.equal(await reopened.wasRecentlyOnline(T0 + ONLINE_MARK_MAX_AGE_MS + 1), false);
  assert.equal(await reopened.wasRecentlyOnline(T0 - 1), false); // relógio do aparelho voltou
});

test('desligou logo depois de uma gravação: a marca some, mesmo com a gravação ainda no caminho', async () => {
  const storage = memory();
  const marker = createOnlineMarker(storage);
  marker.touch(T0);
  marker.clear();
  assert.equal(await marker.wasRecentlyOnline(T0), false);
  assert.deepEqual(storage.log, ['grava', 'apaga']);
});

test('não grava a cada leitura do GPS', async () => {
  const storage = memory();
  const marker = createOnlineMarker(storage);
  marker.touch(T0);
  marker.touch(T0 + 1_000);
  marker.touch(T0 + ONLINE_MARK_INTERVAL_MS);
  await marker.wasRecentlyOnline(T0);
  assert.equal(storage.log.length, 2);
});

test('nunca esteve online: falso', async () => {
  assert.equal(await createOnlineMarker(memory()).wasRecentlyOnline(T0), false);
});
