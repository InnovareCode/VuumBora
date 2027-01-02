import { useEffect } from 'react';
import type { Place } from '@vuumbora/domain';
import { identity } from '../identity/identityClient';
import { passengerRide } from '../ride/passengerRideClient';
import { createRecentPlacesStore } from './recentPlacesStore';

const useStore = createRecentPlacesStore(passengerRide.port);

identity.session.subscribe((state) => {
  if (state.status !== 'signed_in') useStore.getState().clear();
});

/** Destinos das últimas corridas, relidos cada vez que a tela abre (a corrida que acabou de terminar já entra). */
export function useRecentPlaces(): readonly Place[] {
  const { places, load } = useStore();
  useEffect(() => {
    void load();
  }, [load]);
  return places;
}
