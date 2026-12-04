/**
 * ESPELHO de `computeFare`/`splitFare` (`@vuumbora/domain/fare`), para o simulador de tarifa (G5) poder
 * calcular no cliente sem importar o domínio em runtime (mesmo motivo do resto do painel — ver
 * `fareTypes.ts`). Mesma aritmética INTEIRA (BigInt): o denominador comum evita que `0.5` centavo vire
 * `0.49999999` e discorde do servidor por um centavo. `test/fareCalc.test.ts` roda a função REAL do
 * pacote (dependência só de teste, nunca de build) contra esta e falha se um dia divergirem.
 */
import type { CategoryFareRates } from '../api/fareTypes';

export interface FareCalcInput {
  /** Metros, inteiro >= 0. */
  readonly distanceM: number;
  /** Segundos, inteiro >= 0. */
  readonly durationS: number;
}

export interface FareCalcResult {
  /** Preço final, em centavos: `max(arredondado, mínimo)`. */
  readonly totalCents: number;
  readonly minimumApplied: boolean;
}

/**
 * `exato = (base + porKm × metros/1000 + porMinuto × segundos/60)`; total = `max(arredonda_meio_para_cima(exato), mínimo)`.
 * Sem dinâmica (o simulador do painel não tem multiplicador de horário de pico — D-18 proíbe a palavra
 * "dinâmica" até existir regra).
 */
export function computeFareCents(rates: CategoryFareRates, input: FareCalcInput): FareCalcResult {
  const { baseCents, perKmCents, perMinuteCents, minimumFareCents } = rates;
  const scaledSubtotal = BigInt(baseCents) * 3000n + BigInt(perKmCents) * BigInt(input.distanceM) * 3n + BigInt(perMinuteCents) * BigInt(input.durationS) * 50n;
  const denominator = 3000n;
  // Meio para cima, para valor não-negativo: floor((2n + d) / 2d).
  const rounded = (scaledSubtotal * 2n + denominator) / (denominator * 2n);
  const roundedCents = Number(rounded);
  const totalCents = Math.max(roundedCents, minimumFareCents);
  return { totalCents, minimumApplied: roundedCents < minimumFareCents };
}

/**
 * `platformCents` arredondado; `driverPayoutCents` é o RESTO (nunca um segundo arredondamento
 * independente) — as duas partes somam exatamente o total.
 */
export function splitFareCents(totalCents: number, platformFeePercent: number): { readonly platformCents: number; readonly driverPayoutCents: number } {
  const platformCents = Math.round(totalCents * (platformFeePercent / 100));
  return { platformCents, driverPayoutCents: totalCents - platformCents };
}
