/**
 * `computeFareCents` (`src/lib/fareCalc.ts`) é um ESPELHO de `computeFare` (`@vuumbora/domain/fare`) —
 * este teste roda a função REAL do pacote (dependência só de teste, nunca de build do admin, ver o
 * cabeçalho de `fareCalc.ts`) e compara contra a cópia do painel para vários casos. Se um dia divergirem
 * (ex.: alguém troca a regra de arredondamento num lado só), este teste quebra.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { computeFare } from '@vuumbora/domain';
import { computeFareCents } from '../src/lib/fareCalc';
import type { CategoryFareRates } from '../src/api/fareTypes';

const VUUMBORA: CategoryFareRates = { categorySlug: 'vuumbora', baseCents: 500, perKmCents: 200, perMinuteCents: 40, minimumFareCents: 800 };
const TEST_SEED: CategoryFareRates = { categorySlug: 'vuumbora', baseCents: 400, perKmCents: 150, perMinuteCents: 25, minimumFareCents: 800 };

const CASES: ReadonlyArray<{ readonly rates: CategoryFareRates; readonly distanceM: number; readonly durationS: number }> = [
  { rates: VUUMBORA, distanceM: 5000, durationS: 900 }, // 5 km em 15 min — exemplo da decisão 7
  { rates: VUUMBORA, distanceM: 2000, durationS: 360 }, // 2 km em 6 min — cai no mínimo
  { rates: VUUMBORA, distanceM: 0, durationS: 0 }, // trajeto sem deslocamento
  { rates: VUUMBORA, distanceM: 1, durationS: 1 }, // o menor trajeto possível (não-zero)
  { rates: TEST_SEED, distanceM: 8237, durationS: 1193 }, // metros/segundos quebrados entre si (meio centavo)
  { rates: { categorySlug: 'x', baseCents: 0, perKmCents: 0, perMinuteCents: 0, minimumFareCents: 0 }, distanceM: 10000, durationS: 600 },
];

describe('computeFareCents espelha computeFare do domínio', () => {
  for (const [i, { rates, distanceM, durationS }] of CASES.entries()) {
    test(`caso ${i}: ${JSON.stringify(rates)} / ${distanceM}m / ${durationS}s`, () => {
      const real = computeFare(rates, { distanceM, durationS });
      const mirrored = computeFareCents(rates, { distanceM, durationS });
      assert.equal(mirrored.totalCents, real.totalCents);
      assert.equal(mirrored.minimumApplied, real.minimumApplied);
    });
  }
});
