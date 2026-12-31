/**
 * Corrida ATIVA e última leitura de posição do motorista, só em http. Único escritor: `driverRideClient.ts` (mesma
 * regra de `driverOnlineStore.ts`). Existe para o app levar o motorista à corrida que já é dele (login, reabertura,
 * "voltar") e, desde F2 (`docs/plano-navegacao-no-app.md`), para alimentar o motor de guiamento com o FIX inteiro
 * (não só o ponto) — ele precisa de `accuracyM`/`speedMps` para a regra de "saiu da rota".
 */
import { create } from 'zustand';
import type { GeoPoint, TripId } from '@vuumbora/domain';
import type { LocationFix } from '@vuumbora/api-client/driver';

interface ActiveRideState {
  readonly tripId: TripId | null;
  readonly fix: LocationFix | null;
}

const useActiveRideStore = create<ActiveRideState>(() => ({ tripId: null, fix: null }));

export function setActiveTripId(tripId: TripId | null): void {
  useActiveRideStore.setState({ tripId });
}
export function getActiveTripId(): TripId | null {
  return useActiveRideStore.getState().tripId;
}
/** `null` ao parar a captura (sem posição nenhuma) — nunca um fix velho sobrevivendo à troca de corrida. */
export function setDriverFix(fix: LocationFix | null): void {
  useActiveRideStore.setState({ fix });
}
export function getDriverFix(): LocationFix | null {
  return useActiveRideStore.getState().fix;
}
export function useActiveTripId(): TripId | null {
  return useActiveRideStore((state) => state.tripId);
}
/** O FIX inteiro (ponto + precisão/velocidade/instante) — usado pelo motor de guiamento (F2). */
export function useDriverFix(): LocationFix | null {
  return useActiveRideStore((state) => state.fix);
}
/** Só o ponto — mantido para quem só precisa da distância em linha reta (`corrida.tsx`, `index.tsx`). */
export function useDriverPosition(): GeoPoint | null {
  return useActiveRideStore((state) => state.fix?.point ?? null);
}
