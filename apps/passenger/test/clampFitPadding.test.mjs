import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampFitPadding } from '../src/components/ride/clampFitPadding.ts';

test('folga que cabe no mapa passa igual', () => {
  const padding = { top: 100, bottom: 400, left: 32, right: 32 };
  assert.deepEqual(clampFitPadding(padding, { width: 390, height: 844 }), padding);
});

test('folga maior que o mapa encolhe na proporção e deixa área livre', () => {
  const out = clampFitPadding({ top: 100, bottom: 400, left: 32, right: 32 }, { width: 195, height: 422 });
  assert.ok(422 - out.top - out.bottom >= 39.9, `sobrou ${422 - out.top - out.bottom}`);
  assert.ok(Math.abs(out.bottom / out.top - 4) < 0.001);
  assert.equal(out.left, 32);
});

test('mapa menor que a área livre mínima nunca gera folga negativa', () => {
  assert.deepEqual(clampFitPadding({ top: 10, bottom: 10, left: 10, right: 10 }, { width: 20, height: 20 }), { top: 0, bottom: 0, left: 0, right: 0 });
});

test('mapa ainda sem tamanho medido não mexe na folga', () => {
  const padding = { top: 100, bottom: 400, left: 0, right: 0 };
  assert.deepEqual(clampFitPadding(padding, { width: 0, height: 0 }), padding);
});
