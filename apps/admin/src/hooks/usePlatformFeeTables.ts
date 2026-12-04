import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type PlatformFeeVersion } from '../api';

interface State {
  readonly items: readonly PlatformFeeVersion[];
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
}

/**
 * Histórico de versões de comissão/cancelamento (F4) — mais recente primeiro, mesmo padrão de
 * paginação por cursor de `useFareTables`. `reload()` depois de publicar: a versão nova entra no topo.
 */
export function usePlatformFeeTables() {
  const api = useApi();
  const [state, setState] = useState<State>({ items: [], nextCursor: null, loading: true, loadingMore: false, error: null });

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    const result = await api.platformFee.platformFees({ limit: 20 });
    if (!result.ok) {
      setState((prev) => ({ ...prev, loading: false, error: errorMessage(result.error) }));
      return;
    }
    setState({ items: result.data.items, nextCursor: result.data.nextCursor, loading: false, loadingMore: false, error: null });
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = useCallback(async () => {
    if (!state.nextCursor || state.loadingMore) return;
    setState((prev) => ({ ...prev, loadingMore: true }));
    const result = await api.platformFee.platformFees({ limit: 20, cursor: state.nextCursor });
    if (!result.ok) {
      setState((prev) => ({ ...prev, loadingMore: false, error: errorMessage(result.error) }));
      return;
    }
    setState((prev) => ({ items: [...prev.items, ...result.data.items], nextCursor: result.data.nextCursor, loading: false, loadingMore: false, error: null }));
  }, [api, state.nextCursor, state.loadingMore]);

  return { ...state, reload: load, loadMore };
}
