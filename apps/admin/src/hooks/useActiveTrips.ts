import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type AdminTripSummary, type ApiError } from '../api';

interface State {
  readonly items: readonly AdminTripSummary[];
  /** Só a primeira carga — a atualização automática não pisca a tela toda. */
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly errorKind: ApiError['kind'] | null;
}

const INITIAL: State = { items: [], loading: true, refreshing: false, error: null, errorKind: null };

/** Atualização automática: corrida AO VIVO muda de estado sem a pessoa clicar em nada. */
const AUTO_REFRESH_MS = 15_000;

/**
 * Lista de corridas ativas (C15) — sem filtro nem paginação (a rota só tem `status=active`, teto fixo
 * no servidor). `reload()` (manual ou automático) NUNCA zera a lista em tela, só o 403 descarta: um
 * 403 no meio da operação não pode deixar `passengerId`/`driverId` visíveis para quem perdeu o papel.
 */
export function useActiveTrips() {
  const api = useApi();
  const [state, setState] = useState<State>(INITIAL);
  const requestId = useRef(0);
  const hasData = useRef(false);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setState((prev) => (hasData.current ? { ...prev, refreshing: true } : { ...prev, loading: true, error: null, errorKind: null }));
    const result = await api.adminTrip.activeTrips();
    if (id !== requestId.current) return;
    if (!result.ok) {
      if (result.error.kind === 'forbidden') {
        hasData.current = false;
        setState({ items: [], loading: false, refreshing: false, error: errorMessage(result.error), errorKind: 'forbidden' });
        return;
      }
      setState((prev) =>
        hasData.current
          ? { ...prev, refreshing: false }
          : { items: [], loading: false, refreshing: false, error: errorMessage(result.error), errorKind: result.error.kind },
      );
      return;
    }
    hasData.current = true;
    setState({ items: result.data, loading: false, refreshing: false, error: null, errorKind: null });
  }, [api]);

  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(), AUTO_REFRESH_MS);
    return () => clearInterval(interval);
  }, [load]);

  return { ...state, reload: load };
}
