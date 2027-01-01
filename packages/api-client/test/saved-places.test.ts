/** Lugares salvos: o que o adaptador manda e aceita, e as regras do mock iguais às do servidor. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockSavedPlaces, createSavedPlacesHttpAdapter, SAVED_PLACES_MAX, type SavedPlace, type SavedPlaceKind } from '../src/passenger/index';

const saved = (id: string, kind: SavedPlaceKind = 'favorite'): SavedPlace => ({
  id,
  kind,
  place: { label: `Lugar ${id}`, address: 'Rua A, 10', neighborhood: 'Tirol', point: { latitude: -5.8, longitude: -35.2 } },
});
const WIRE = { id: 'a b', kind: 'home', name: 'Lugar a b', address: 'Rua A, 10', neighborhood: 'Tirol', lat: -5.8, lng: -35.2 };

function http(body: unknown, status = 200) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const port = createSavedPlacesHttpAdapter({
    baseUrl: 'https://api.exemplo.com',
    appVersion: '1.0.0',
    session: { run: (fn: (token: string) => unknown) => fn('token') } as never,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, method: init.method!, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(body), { status });
    }) as never,
  });
  return { port, calls };
}

describe('adaptador http', () => {
  test('salvar manda o lugar no corpo, com o id no caminho, e devolve o que o servidor guardou', async () => {
    const { port, calls } = http({ ok: true, data: WIRE });
    const result = await port.save(saved('a b', 'home'));
    const { id: _id, ...body } = WIRE;
    assert.deepEqual(calls, [{ url: 'https://api.exemplo.com/v1/saved-places/a%20b', method: 'PUT', body }]);
    assert.deepEqual(result.ok && result.data, saved('a b', 'home'));
  });

  test('a lista lê cada lugar; um item fora do formato é erro, nunca lugar pela metade', async () => {
    const good = await http({ ok: true, data: { places: [WIRE] } }).port.list();
    assert.deepEqual(good.ok && good.data, [saved('a b', 'home')]);
    for (const broken of [{ ...WIRE, kind: 'casa' }, { ...WIRE, lat: null }, { ...WIRE, name: undefined }]) {
      assert.equal((await http({ ok: true, data: { places: [broken] } }).port.list()).ok, false);
    }
  });

  test('apagar, e o teto do servidor chega como conflito', async () => {
    const { port, calls } = http({ ok: true, data: {} });
    assert.equal((await port.remove('x')).ok, true);
    assert.equal(calls[0]!.method, 'DELETE');
    const full = await http({ ok: false, error: { code: 'limit_reached', message: 'x' } }, 409).port.save(saved('y'));
    assert.equal(!full.ok && full.error.kind, 'conflict');
  });
});

describe('mock', () => {
  test('outra casa substitui a anterior e o teto é o mesmo do servidor', async () => {
    const port = createMockSavedPlaces(Array.from({ length: SAVED_PLACES_MAX - 1 }, (_, i) => saved(`f${i}`)));
    assert.equal((await port.save(saved('casa', 'home'))).ok, true);
    assert.equal((await port.save(saved('casa-nova', 'home'))).ok, true);
    const full = await port.save(saved('a-mais'));
    assert.equal(!full.ok && full.error.kind, 'conflict');
    const list = await port.list();
    assert.deepEqual(list.ok && [list.data.length, list.data[0]!.id], [SAVED_PLACES_MAX, 'casa-nova']);
  });
});
