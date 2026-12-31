import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { MAP_FIRST_LABEL_LAYER_ID, VUUMBORA_MAP_STYLE } from '../src/mapStyle';

const { validate } = createRequire(import.meta.url)('mapbox-gl/dist/style-spec/index.cjs') as { validate: (style: string) => { message: string }[] };

test('estilo do mapa passa no validador da Mapbox (camada inválida derruba o mapa inteiro para o reserva)', () => {
  assert.deepEqual(validate(JSON.stringify(VUUMBORA_MAP_STYLE)).map((error) => error.message), []);
});

test('a linha da rota entra abaixo do primeiro rótulo, que existe e vem depois de todas as ruas', () => {
  const layers = VUUMBORA_MAP_STYLE.layers;
  const first = layers.findIndex((layer) => layer.type === 'symbol');
  assert.equal(layers[first]?.id, MAP_FIRST_LABEL_LAYER_ID);
  assert.ok(layers.slice(first).every((layer) => layer.type === 'symbol'));
});
