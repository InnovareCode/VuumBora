import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type AdminIdentityCheckSummary, type ApiError } from '../api';

interface State {
  readonly item: AdminIdentityCheckSummary | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly errorKind: ApiError['kind'] | null;
}

const INITIAL: State = { item: null, loading: true, error: null, errorKind: null };

/**
 * Uma conferência, pelo `checkId` da URL. O contrato não tem `GET .../:id` (só a fila e as ações de
 * `view`/`decide`): o detalhe busca a FILA inteira e acha o item — robusto a recarga direta da página
 * (diferente de depender do estado de navegação, que some no F5). `item === null` depois de carregar
 * sem erro: a conferência já foi decidida por alguém (ou nunca existiu) e saiu da fila.
 */
export function useIdentityCheckDetail(checkId: string) {
  const api = useApi();
  const [state, setState] = useState<State>(INITIAL);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setState((prev) => ({ ...prev, loading: true, error: null, errorKind: null }));
    const result = await api.identityCheck.list();
    if (id !== requestId.current) return;
    if (!result.ok) {
      setState({ item: null, loading: false, error: errorMessage(result.error), errorKind: result.error.kind });
      return;
    }
    const item = result.data.items.find((candidate) => candidate.checkId === checkId) ?? null;
    setState({ item, loading: false, error: null, errorKind: null });
  }, [api, checkId]);

  useEffect(() => {
    void load();
  }, [load]);

  return { ...state, reload: load };
}
