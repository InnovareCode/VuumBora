/**
 * Regra R1 da F08 (§2.1 do plano-m5.md), a MESMA do REST (`trips/driver-service.ts`/`passenger-service.ts`:
 * `trip.driverId !== driverId` / `trip.passengerId !== accountId` → `404`): "o passageiro sempre vê a
 * própria corrida; o motorista vê enquanto é o atribuído; PERDE ao voltar para `searching_driver`
 * (que limpa `driver_id`); CONTINUA vendo o terminal se era o atribuído quando ela terminou."
 *
 * A regra cabe nesta única comparação porque `driver_id` já é a fonte: ele é limpo no instante em que o
 * motorista deixa de ser o atribuído (volta à busca) e NUNCA é limpo nos estados terminais — não há
 * lógica extra de "terminal" para reproduzir aqui. Não reimporta de `trips/*.ts` (fora da minha zona
 * nesta rodada) de propósito: é a MESMA regra, deliberadamente pequena o bastante para não duplicar bug.
 */
import type { AccountType } from './types.js';

export interface VisibilityTrip {
  readonly passengerId: string;
  readonly driverId: string | null;
}

export function isTripVisibleTo(trip: VisibilityTrip | null, accountType: AccountType | null, accountId: string | null): boolean {
  if (!trip || !accountType || !accountId) return false;
  return accountType === 'passenger' ? trip.passengerId === accountId : trip.driverId === accountId;
}
