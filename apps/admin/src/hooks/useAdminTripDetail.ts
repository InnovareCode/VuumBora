import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type AdminTripDetail, type ApiError } from '../api';

export interface AdminTripDetailState {
  readonly data: AdminTripDetail | null;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly errorKind: ApiError['kind'] | null;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };

export const INITIAL_TRIP_DETAIL_STATE: AdminTripDetailState = { data: null, loading: true, refreshing: false, error: null, errorKind: null };

export function forbiddenTripDetailState(): AdminTripDetailState {
  return { data: null, loading: false, refreshing: false, error: errorMessage(FORBIDDEN), errorKind: 'forbidden' };
}

/**
 * Detalhe + linha do tempo de UMA corrida (C15). Mesmo padrão de `useAdminDriverDetail`: `reload()`
 * (depois de cancelar) não zera a tela — só o 403 descarta tudo, por tratar dado sensível de corrida
 * (origem/destino) do mesmo jeito que o cadastro do motorista.
 */
export function useAdminTripDetail(tripId: string) {
  const api = useApi();
  const [state, setState] = useState<AdminTripDetailState>(INITIAL_TRIP_DETAIL_STATE);
  const requestId = useRef(0);
  const hasData = useRef(false);

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      const id = ++requestId.current;
      setState((prev) => (mode === 'initial' ? INITIAL_TRIP_DETAIL_STATE : { ...prev, refreshing: true }));
      const result = await api.adminTrip.trip(tripId);
      if (id !== requestId.current) return;
      if (!result.ok) {
        if (result.error.kind === 'forbidden') {
          hasData.current = false;
          setState(forbiddenTripDetailState());
          return;
        }
        const message = errorMessage(result.error);
        if (mode === 'refresh' && hasData.current) {
          setState((prev) => ({ ...prev, refreshing: false, error: message, errorKind: result.error.kind }));
          return;
        }
        setState({ data: null, loading: false, refreshing: false, error: message, errorKind: result.error.kind });
        return;
      }
      hasData.current = true;
      setState({ data: result.data, loading: false, refreshing: false, error: null, errorKind: null });
    },
    [api, tripId],
  );

  useEffect(() => {
    hasData.current = false;
    void load('initial');
  }, [load]);

  const reload = useCallback(() => load(hasData.current ? 'refresh' : 'initial'), [load]);

  const revokeAccess = useCallback(() => {
    requestId.current += 1;
    hasData.current = false;
    setState(forbiddenTripDetailState());
  }, []);

  return { ...state, reload, revokeAccess };
}
