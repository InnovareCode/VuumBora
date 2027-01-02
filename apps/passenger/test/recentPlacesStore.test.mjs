import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecentPlacesStore, MAX_RECENT_PLACES, pickRecentPlaces, visitedPlaces } from '../src/places/recentPlacesStore.ts';

const place = (label, latitude) => ({ label, address: label, point: { latitude, longitude: -35.2 } });
const trip = (destination, status = 'completed') => ({ status, destination, origin: place('origem', -5) });
const page = (...items) => ({ ok: true, data: { items }, origin: 'mock' });
const labels = (places) => places.map((item) => item.label);

test('só entra destino de corrida concluída, da mais nova para a mais antiga', () => {
  const entries = [trip(place('Midway', -5.81)), trip(place('Praia', -5.88), 'cancelled'), trip(place('Casa', -5.76))];
  assert.deepEqual(labels(visitedPlaces(entries)), ['Midway', 'Casa']);
});

test('o mesmo lugar com pino a poucos metros aparece uma vez só; 200 m adiante já é outro', () => {
  const places = [place('Midway', -5.81), place('Midway, portão 2', -5.8103), place('Vizinho', -5.8118)];
  assert.deepEqual(labels(pickRecentPlaces(places)), ['Midway', 'Vizinho']);
});

test('lugares já mostrados em outro ponto da tela saem, e a lista tem teto', () => {
  const places = Array.from({ length: 9 }, (_, index) => place(`L${index}`, -5.7 - index / 100));
  const picked = labels(pickRecentPlaces(places, [places[1]]));
  assert.equal(picked.length, MAX_RECENT_PLACES);
  assert.ok(!picked.includes('L1'));
});

test('sair da conta apaga a lista e descarta a resposta que ainda estava a caminho', async () => {
  let answer;
  const store = createRecentPlacesStore({ history: () => new Promise((resolve) => (answer = resolve)) });
  const loading = store.getState().load();
  store.getState().clear();
  answer(page(trip(place('Da outra pessoa', -5.8))));
  await loading;
  assert.deepEqual(store.getState().places, []);
});

test('releitura que falha mantém a lista que já estava na tela', async () => {
  const answers = [page(trip(place('Midway', -5.81))), { ok: false, error: { kind: 'network', retryable: true } }];
  const store = createRecentPlacesStore({ history: async () => answers.shift() });
  await store.getState().load();
  await store.getState().load();
  assert.deepEqual(labels(store.getState().places), ['Midway']);
});
