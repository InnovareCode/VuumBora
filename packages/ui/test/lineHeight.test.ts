import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineHeightFor } from '../src/lineHeight';

const SIZES = [12, 14, 16, 18, 22, 28, 48];
/** Tabela do Android 14+ para letra em 200% (`FontScaleConverterFactory`), com reta entre os pontos. */
const TABLE: readonly (readonly [number, number])[] = [[0, 0], [8, 16], [10, 20], [12, 24], [14, 26], [18, 30], [20, 34], [24, 36], [30, 38], [100, 100]];
const grown = (value: number): number => {
  const top = TABLE.findIndex(([from]) => from >= value);
  const [a, x] = TABLE[Math.max(0, top - 1)]!, [b, y] = TABLE[top]!;
  return b === a ? y : x + ((value - a) / (b - a)) * (y - x);
};

test('letra normal: a altura de linha aprovada não muda (1,3)', () => {
  for (const size of SIZES) for (const nonLinear of [true, false]) assert.equal(lineHeightFor(size, { fontScale: 1, nonLinear }), Math.round(size * 1.3));
});

test('aumento proporcional (iPhone, Android antigo): continua 1,3, o sistema já cresce os dois juntos', () => {
  for (const size of SIZES) assert.equal(lineHeightFor(size, { fontScale: 2, nonLinear: false }), Math.round(size * 1.3));
});

test('Android 14+ com a letra no máximo: nos textos corridos a linha continua cabendo a letra (1,25 ou mais)', () => {
  for (const size of [12, 14, 16, 18, 22]) {
    const ratio = grown(lineHeightFor(size, { fontScale: 2, nonLinear: true })) / grown(size);
    assert.ok(ratio >= 1.25, `${size}: ${ratio.toFixed(2)}`);
  }
});
