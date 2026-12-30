/**
 * Corrida ATIVA e última posição do motorista, só em http. Único escritor: `driverRideClient.ts` (mesma regra de
 * `driverOnlineStore.ts`). Existe para o app levar o motorista à corrida que já é dele (login, reabertura, "voltar").
 */
import { create } from 'zustand';
import type { GeoPoint, TripId } from '@vuumbora/domain';

interface ActiveRideState {
  readonly tripId: TripId | null;
  readonly position: GeoPoint | null;
}

const useActiveRideStore = create<ActiveRideState>(() => ({ tripId: null, position: null }));

export function setActiveTripId(tripId: TripId | null): void {
  useActiveRideStore.setState({ tripId });
}
export function getActiveTripId(): TripId | null {
  return useActiveRideStore.getState().tripId;
}
export function setDriverPosition(position: GeoPoint | null): void {
  useActiveRideStore.setState({ position });
}
export function useActiveTripId(): TripId | null {
  return useActiveRideStore((state) => state.tripId);
}
export function useDriverPosition(): GeoPoint | null {
  return useActiveRideStore((state) => state.position);
}
