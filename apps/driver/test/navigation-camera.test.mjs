import { test } from 'node:test';
import assert from 'node:assert/strict';
import { navigationZoom, navigationCameraPadding } from '../src/navigation/guidance/camera.ts';

test('navigationZoom: parado (sem velocidade) é o zoom mais próximo (17)', () => {
  assert.equal(navigationZoom(undefined), 17);
  assert.equal(navigationZoom(0), 17);
});

test('navigationZoom: 60 km/h ou mais é o zoom mais afastado (15)', () => {
  const sixtyKmh = (60 * 1000) / 3600;
  assert.equal(navigationZoom(sixtyKmh), 15);
  assert.equal(navigationZoom(sixtyKmh * 2), 15, 'nunca passa do teto mínimo mesmo acima de 60 km/h');
});

test('navigationZoom: velocidade negativa (defensivo) não aumenta o zoom além do parado', () => {
  assert.equal(navigationZoom(-5), 17);
});

test('navigationZoom: no meio do caminho (30 km/h) fica entre os dois extremos', () => {
  const thirtyKmh = (30 * 1000) / 3600;
  const zoom = navigationZoom(thirtyKmh);
  assert.ok(zoom > 15 && zoom < 17, `esperava entre 15 e 17, veio ${zoom}`);
});

test('navigationCameraPadding: a folga de cima é bem maior que a de baixo (carro no terço de baixo)', () => {
  const padding = navigationCameraPadding({ width: 400, height: 800 });
  assert.ok(padding.top > padding.bottom * 3, `top=${padding.top} bottom=${padding.bottom}`);
  assert.equal(padding.left, 0);
  assert.equal(padding.right, 0);
});
