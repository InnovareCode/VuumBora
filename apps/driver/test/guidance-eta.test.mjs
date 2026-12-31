import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etaAtMs } from '../src/navigation/guidance/eta.ts';

test('etaAtMs: agora + tempo restante', () => {
  assert.equal(etaAtMs(1_000, 600), 1_000 + 600_000);
});

test('etaAtMs: carro parado (tempo restante igual) mas o relógio andou — a chegada prevista anda junto, nunca fica presa', () => {
  const durationRemainingS = 300; // parado num farol: a distância que falta não mudou
  const first = etaAtMs(1_000, durationRemainingS);
  const tenSecondsLater = etaAtMs(11_000, durationRemainingS);
  assert.equal(tenSecondsLater - first, 10_000, 'a hora prevista avança exatamente o que o relógio avançou');
});

test('etaAtMs: tempo restante negativo (defensivo) nunca devolve um instante no passado', () => {
  assert.equal(etaAtMs(5_000, -10), 5_000);
});
