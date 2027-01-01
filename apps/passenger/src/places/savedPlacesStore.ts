/**
 * Lugares salvos da conta em uso (casa, trabalho e favoritos). Fábrica sem React Native, para o teste exercitar as corridas
 * de verdade; a instância do app está em `./useSavedPlaces.ts`.
 */
import { create } from 'zustand';
import type { ApiError, Result } from '@vuumbora/api-client';
import type { SavedPlace, SavedPlaceKind, SavedPlacesPort } from '@vuumbora/api-client/passenger';

export interface SavedPlacesState {
  /** `error` só quando nunca carregou: com a lista na mão, uma releitura que falha não a esconde. */
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly places: readonly SavedPlace[];
  readonly error?: ApiError | undefined;
  load(): Promise<void>;
  save(saved: SavedPlace): Promise<Result<SavedPlace>>;
  remove(id: string): Promise<Result<void>>;
  /** Saiu da conta: nada da pessoa anterior pode aparecer para a próxima, nem uma resposta que ainda está a caminho. */
  clear(): void;
}

const ORDER: Readonly<Record<SavedPlaceKind, number>> = { home: 0, work: 1, favorite: 2 };

/** O mesmo que o servidor faz: troca o de mesmo `id` no lugar; outra casa (ou trabalho) substitui a anterior. */
export function withSaved(places: readonly SavedPlace[], saved: SavedPlace): readonly SavedPlace[] {
  const kept = places.some((item) => item.id === saved.id) ? places.map((item) => (item.id === saved.id ? saved : item)) : [...places, saved];
  return kept
    .filter((item) => item.id === saved.id || saved.kind === 'favorite' || item.kind !== saved.kind)
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
}

export function createSavedPlacesStore(port: SavedPlacesPort) {
  // `session` muda a cada saída de conta, `writes` a cada escrita: resposta que começou antes disso é descartada.
  let session = 0;
  let writes = 0;
  return create<SavedPlacesState>((set, get) => ({
    status: 'idle',
    places: [],
    load: async () => {
      if (get().status === 'loading') return;
      const started = { session, writes };
      const first = get().status !== 'ready';
      if (first) set({ status: 'loading', error: undefined });
      const result = await port.list();
      if (started.session !== session) return;
      if (started.writes !== writes) {
        // Uma escrita passou na frente desta leitura. Com a lista na mão ela já está certa; na primeira carga, lê de novo.
        if (!first) return;
        set({ status: 'idle' });
        return get().load();
      }
      if (result.ok) set({ status: 'ready', places: result.data, error: undefined });
      else if (first) set({ status: 'error', error: result.error });
    },
    save: async (saved) => {
      const started = session;
      const result = await port.save(saved);
      if (result.ok && started === session) {
        writes += 1;
        set((state) => ({ places: withSaved(state.places, result.data) }));
      }
      return result;
    },
    remove: async (id) => {
      const started = session;
      const result = await port.remove(id);
      if (result.ok && started === session) {
        writes += 1;
        set((state) => ({ places: state.places.filter((item) => item.id !== id) }));
      }
      return result;
    },
    clear: () => {
      session += 1;
      set({ status: 'idle', places: [], error: undefined });
    },
  }));
}
