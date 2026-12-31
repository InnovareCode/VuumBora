import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRemainingDistance } from '../src/utils/offerFormat.ts';

test('formatRemainingDistance: abaixo de 1 km mostra metros arredondados, nunca "0,0 km"', () => {
  assert.equal(formatRemainingDistance(80), '80 m');
  assert.equal(formatRemainingDistance(999), '1000 m');
  assert.equal(formatRemainingDistance(4), '10 m', 'nunca "0 m" — o achado do dono era justamente o "0,0 km"');
});

test('formatRemainingDistance: 1 km ou mais usa o mesmo formato de sempre (km, 1 casa)', () => {
  assert.equal(formatRemainingDistance(1000), '1,0 km');
  assert.equal(formatRemainingDistance(4800), '4,8 km');
});
