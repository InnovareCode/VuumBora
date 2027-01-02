import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCountdown, nextArrivalMs, spokenCountdown } from '../src/etaCountdown';

test('o tempo aparece em minutos e segundos', () => {
  assert.equal(formatCountdown(754_000), '12:34');
  assert.equal(formatCountdown(65_000), '01:05');
  assert.equal(formatCountdown(4_500_000), '75:00');
  assert.equal(formatCountdown(-3_000), '00:00');
});

test('estimativa quase igual não mexe no relógio; diferente de verdade, mexe', () => {
  const first = nextArrivalMs(null, 120, 0);
  assert.equal(first, 120_000);
  assert.equal(nextArrivalMs(first, 108, 10_000), first); // 2 s de diferença
  assert.equal(nextArrivalMs(first, 120, 10_000), 130_000); // carro parado: volta a faltar 2 min
  assert.equal(nextArrivalMs(first, null, 10_000), null);
});

test('o leitor de tela fala em minutos', () => {
  assert.equal(spokenCountdown(20_000), 'menos de 1 minuto');
  assert.equal(spokenCountdown(61_000), '1 minuto');
  assert.equal(spokenCountdown(754_000), '13 minutos');
});
