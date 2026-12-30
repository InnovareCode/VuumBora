// Histórico do motorista (M12): período, agrupamento, textos e a busca de uma corrida para o detalhe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTripTimeAndDistance, groupTripsByDay, tripPeriodRange } from '../src/components/history/tripHistoryFormat.ts';
import { mockDriverTripHistoryPort } from '../src/components/history/tripHistoryMock.ts';
import { findTripInHistory } from '../src/ride/tripHistoryLookup.ts';

const place = (neighborhood) => ({ neighborhood, approximatePoint: { latitude: -5.79, longitude: -35.21 } });
const trip = (tripId, endedAt = new Date().toISOString(), extra = {}) => ({
  tripId,
  status: 'completed',
  assignedAt: endedAt,
  endedAt,
  pickup: place('Tirol'),
  destination: place('Alecrim'),
  categoryId: 'vuumbora',
  distanceM: 4800,
  durationS: 600,
  ...extra,
});

/** Porta falsa que entrega `pages` na ordem e anota o que foi pedido. */
function pagedPort(pages) {
  const asked = [];
  return {
    asked,
    async history(input) {
      asked.push(input);
      const index = input.cursor === undefined ? 0 : Number(input.cursor);
      const page = pages[index];
      if (page.error) return { ok: false, error: page.error };
      return { ok: true, origin: 'real', data: { items: page, ...(index + 1 < pages.length ? { nextCursor: String(index + 1) } : {}) } };
    },
  };
}

test('o período começa na meia-noite do calendário local; "todos" não manda filtro', () => {
  const now = new Date(2026, 11, 30, 15, 20);
  assert.deepEqual(tripPeriodRange('todos', now), {});
  assert.equal(tripPeriodRange('hoje', now).from, new Date(2026, 11, 30).toISOString());
  assert.equal(tripPeriodRange('semana', now).from, new Date(2026, 11, 24).toISOString());
  assert.equal(tripPeriodRange('mes', now).from, new Date(2026, 11, 1).toISOString());
});

test('agrupa por dia do fim, juntando páginas diferentes do mesmo dia', () => {
  const groups = groupTripsByDay([
    trip('a', new Date(2026, 5, 10, 20).toISOString()),
    trip('b', new Date(2026, 5, 9, 20).toISOString()),
    trip('c', new Date(2026, 5, 10, 8).toISOString()),
  ]);
  assert.deepEqual(groups.map((group) => group.entries.map((entry) => entry.tripId)), [['a', 'c'], ['b']]);
});

test('distância desconhecida (0) não vira "0,0 km"', () => {
  assert.match(formatTripTimeAndDistance(trip('a')), /4,8 km$/);
  assert.doesNotMatch(formatTripTimeAndDistance(trip('a', undefined, { distanceM: 0 })), /km/);
});

test('o detalhe acha a corrida em página seguinte e para nela', async () => {
  const port = pagedPort([[trip('a')], [trip('b')], [trip('c')]]);
  const found = await findTripInHistory(port, 'b');
  assert.equal(found.kind, 'found');
  assert.equal(found.entry.tripId, 'b');
  assert.equal(found.fromMock, false);
  assert.deepEqual(port.asked.map((input) => input.cursor), [undefined, '1']);
});

test('corrida fora do histórico é "não encontrada"; falha de rede é erro, nunca "não encontrada"', async () => {
  assert.deepEqual(await findTripInHistory(pagedPort([[trip('a')], [trip('b')]]), 'z'), { kind: 'not_found' });
  const error = { kind: 'network' };
  assert.deepEqual(await findTripInHistory(pagedPort([[trip('a')], { error }]), 'b'), { kind: 'error', error });
});

test('a busca do detalhe tem teto de páginas', async () => {
  let calls = 0;
  const endless = { async history() { calls += 1; return { ok: true, origin: 'real', data: { items: [trip('a')], nextCursor: 'mais' } }; } };
  assert.deepEqual(await findTripInHistory(endless, 'z'), { kind: 'not_found' });
  assert.equal(calls, 10);
});

test('o exemplo se declara exemplo e respeita o período', async () => {
  const all = await mockDriverTripHistoryPort.history({});
  assert.equal(all.origin, 'mock');
  const recent = await mockDriverTripHistoryPort.history({ from: new Date(Date.now() - 24 * 3600 * 1000).toISOString() });
  assert.ok(recent.data.items.length > 0 && recent.data.items.length < all.data.items.length);
});
