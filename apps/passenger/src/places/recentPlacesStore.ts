/**
 * Últimos lugares aonde a conta em uso foi, tirados do histórico de corridas. Nada fica guardado no aparelho. Fábrica sem
 * React Native, para o teste exercitar as corridas de verdade; a instância do app está em `./useRecentPlaces.ts`.
 */
import { create } from 'zustand';
import type { Place } from '@vuumbora/domain';
import type { PassengerRidePort, PassengerTripHistoryEntry } from '@vuumbora/api-client/passenger';

export const MAX_RECENT_PLACES = 5;
/** Dois pinos do mesmo lugar raramente caem no mesmo metro. */
const SAME_PLACE_M = 60;
/** Uma página do histórico: repetir muito o mesmo destino ainda deixa lugares diferentes na lista. */
const HISTORY_LIMIT = 30;

export function isSamePlace(a: Place, b: Place): boolean {
  const metersPerDegree = 111_320;
  const dy = (a.point.latitude - b.point.latitude) * metersPerDegree;
  const dx = (a.point.longitude - b.point.longitude) * metersPerDegree * Math.cos((a.point.latitude * Math.PI) / 180);
  return Math.hypot(dx, dy) <= SAME_PLACE_M;
}

/** Os primeiros da lista vencem: repetidos e os de `except` saem. */
export function pickRecentPlaces(places: readonly Place[], except: readonly Place[] = []): readonly Place[] {
  const picked: Place[] = [];
  for (const place of places) {
    if (picked.length === MAX_RECENT_PLACES) break;
    if (![...picked, ...except].some((other) => isSamePlace(place, other))) picked.push(place);
  }
  return picked;
}

/** Só corrida concluída conta: cancelada é lugar aonde a pessoa não foi. Da mais nova para a mais antiga. */
export function visitedPlaces(entries: readonly PassengerTripHistoryEntry[]): readonly Place[] {
  return entries.filter((entry) => entry.status === 'completed').map((entry) => entry.destination);
}

export interface RecentPlacesState {
  readonly places: readonly Place[];
  /** Relê o histórico; enquanto isso, ou se falhar, a lista anterior continua valendo. */
  load(): Promise<void>;
  /** Saiu da conta: nada da pessoa anterior aparece para a próxima, nem uma resposta que ainda está a caminho. */
  clear(): void;
}

export function createRecentPlacesStore(port: Pick<PassengerRidePort, 'history'>) {
  let session = 0;
  return create<RecentPlacesState>((set) => ({
    places: [],
    load: async () => {
      const started = session;
      const result = await port.history({ limit: HISTORY_LIMIT });
      if (result.ok && started === session) set({ places: visitedPlaces(result.data.items) });
    },
    clear: () => {
      session += 1;
      set({ places: [] });
    },
  }));
}
