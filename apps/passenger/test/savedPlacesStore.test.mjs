import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSavedPlacesStore } from '../src/places/savedPlacesStore.ts';

const saved = (id, kind = 'favorite') => ({ id, kind, place: { label: id, address: `Rua ${id}`, point: { latitude: -5.8, longitude: -35.2 } } });
const ok = (data) => ({ ok: true, data, origin: 'mock' });
const ids = (store) => store.getState().places.map((item) => item.id);

/** Porta em que o teste decide quando cada leitura responde. */
function fake(initial = []) {
  const server = { places: initial, waiting: [], hold: false, fail: false };
  const port = {
    list: () => {
      const answer = server.fail ? { ok: false, error: { kind: 'network', retryable: true } } : ok(server.places);
      return server.hold ? new Promise((resolve) => server.waiting.push(() => resolve(answer))) : Promise.resolve(answer);
    },
    save: async (item) => {
      server.places = [...server.places.filter((other) => other.id !== item.id), item];
      return ok(item);
    },
    remove: async (id) => {
      server.places = server.places.filter((item) => item.id !== id);
      return ok(undefined);
    },
  };
  return { server, store: createSavedPlacesStore(port) };
}

test('outra casa substitui a anterior, a ordem é casa, trabalho e favoritos, e editar não muda a posição', async () => {
  const { store } = fake([saved('a'), saved('b')]);
  await store.getState().load();
  await store.getState().save(saved('trampo', 'work'));
  await store.getState().save(saved('casa', 'home'));
  await store.getState().save(saved('casa-nova', 'home'));
  await store.getState().save(saved('a'));
  assert.deepEqual(ids(store), ['casa-nova', 'trampo', 'a', 'b']);
  await store.getState().remove('trampo');
  assert.deepEqual(ids(store), ['casa-nova', 'a', 'b']);
});

test('salvar durante a primeira leitura: a resposta velha não apaga o que acabou de ser salvo', async () => {
  const { server, store } = fake([saved('a')]);
  server.hold = true;
  const loading = store.getState().load();
  await store.getState().save(saved('novo'));
  server.hold = false;
  server.waiting[0]();
  await loading;
  assert.equal(store.getState().status, 'ready');
  assert.deepEqual(ids(store), ['a', 'novo']);
});

test('sair da conta: nem a lista nem uma resposta a caminho aparecem para a próxima pessoa', async () => {
  const { server, store } = fake([saved('da-ana')]);
  server.hold = true;
  const loading = store.getState().load();
  store.getState().clear();
  server.waiting[0]();
  await loading;
  assert.deepEqual([store.getState().status, ids(store)], ['idle', []]);
});

test('falha: na primeira leitura mostra o erro e tenta de novo; com a lista na mão, a releitura não a esconde', async () => {
  const { server, store } = fake([saved('a')]);
  server.fail = true;
  await store.getState().load();
  assert.equal(store.getState().status, 'error');
  server.fail = false;
  await store.getState().load();
  server.fail = true;
  await store.getState().load();
  assert.deepEqual([store.getState().status, ids(store)], ['ready', ['a']]);
});
