import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type AdminIdentityCheckSummary, type ApiError } from '../api';

interface State {
  readonly items: readonly AdminIdentityCheckSummary[];
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  /** Para a tela não oferecer "tentar de novo" num 403 (papel não muda com retry). */
  readonly errorKind: ApiError['kind'] | null;
}

const INITIAL: State = { items: [], loading: true, refreshing: false, error: null, errorKind: null };

/**
 * Estado LOCAL da fila de conferência de selfie — mesmo padrão de `useSafetyAlerts`/`useDocumentReviewQueue`.
 * Sem paginação (contrato: até 50, fila curta por natureza). A ordem é a do servidor (`passenger_report`
 * primeiro, depois a mais antiga): a tela não reordena.
 */
export function useIdentityChecks() {
  const api = useApi();
  const [state, setState] = useState<State>(INITIAL);
  // Resposta antiga (recarga manual disparada duas vezes) não sobrescreve a mais nova.
  const requestId = useRef(0);
  const hasData = useRef(false);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setState((prev) => (hasData.current ? { ...prev, refreshing: true } : { ...prev, loading: true, error: null, errorKind: null }));
    const result = await api.identityCheck.list();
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
    setState({ items: result.data.items, loading: false, refreshing: false, error: null, errorKind: null });
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  return { ...state, reload: load };
}
