import { useEffect } from 'react';
import { savedPlacesPort } from '../geo/geoClient';
import { identity } from '../identity/identityClient';
import { createSavedPlacesStore, type SavedPlacesState } from './savedPlacesStore';

const useStore = createSavedPlacesStore(savedPlacesPort);

identity.session.subscribe((state) => {
  if (state.status !== 'signed_in') useStore.getState().clear();
});

/** Lugares salvos, lidos do servidor na primeira tela que precisar deles. */
export function useSavedPlaces(): SavedPlacesState {
  const state = useStore();
  const { status, load } = state;
  useEffect(() => {
    if (status === 'idle') void load();
  }, [status, load]);
  return state;
}
