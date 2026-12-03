import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type AdminSafetyAlertSummary, type ApiError } from '../api';

interface State {
  readonly items: readonly AdminSafetyAlertSummary[];
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  /** Para a tela não oferecer "tentar de novo" num 403 (papel não muda com retry). */
  readonly errorKind: ApiError['kind'] | null;
}

const PAGE_SIZE = 20;
const INITIAL: State = { items: [], nextCursor: null, loading: true, loadingMore: false, refreshing: false, error: null, errorKind: null };

/**
 * Estado LOCAL do quadro `ops.sos` (§8/C15) — mesmo padrão de `useDocumentReviewQueue`: cursor para
 * trás, não interessa a mais nenhuma tela. `reload()` busca a PRIMEIRA página de novo (um alerta pode
 * ter chegado agora e nada aqui depende do dedo no F5); `loadMore()` busca a página seguinte e
 * acrescenta ao fim. A ordem é a do servidor (mais recente primeiro): a tela não reordena.
 */
export function useSafetyAlerts() {
  const api = useApi();
  const [state, setState] = useState<State>(INITIAL);
  // Resposta antiga (recarga manual disparada duas vezes) não sobrescreve a mais nova.
  const requestId = useRef(0);
  const hasData = useRef(false);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setState((prev) => (hasData.current ? { ...prev, refreshing: true } : { ...prev, loading: true, error: null, errorKind: null }));
    const result = await api.safetyAlert.list({ limit: PAGE_SIZE });
    if (id !== requestId.current) return;
    if (!result.ok) {
      if (result.error.kind === 'forbidden') {
        hasData.current = false;
        setState({ items: [], nextCursor: null, loading: false, loadingMore: false, refreshing: false, error: errorMessage(result.error), errorKind: 'forbidden' });
        return;
      }
      setState((prev) =>
        hasData.current
          ? { ...prev, refreshing: false }
          : { items: [], nextCursor: null, loading: false, loadingMore: false, refreshing: false, error: errorMessage(result.error), errorKind: result.error.kind },
      );
      return;
    }
    hasData.current = true;
    setState({ items: result.data.items, nextCursor: result.data.nextCursor ?? null, loading: false, loadingMore: false, refreshing: false, error: null, errorKind: null });
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = useCallback(async () => {
    if (!state.nextCursor || state.loadingMore) return;
    const id = requestId.current;
    setState((prev) => ({ ...prev, loadingMore: true }));
    const result = await api.safetyAlert.list({ limit: PAGE_SIZE, cursor: state.nextCursor });
    if (id !== requestId.current) return;
    if (!result.ok) {
      if (result.error.kind === 'forbidden') {
        hasData.current = false;
        setState({ items: [], nextCursor: null, loading: false, loadingMore: false, refreshing: false, error: errorMessage(result.error), errorKind: 'forbidden' });
        return;
      }
      setState((prev) => ({ ...prev, loadingMore: false, error: errorMessage(result.error), errorKind: result.error.kind }));
      return;
    }
    setState((prev) => ({
      items: [...prev.items, ...result.data.items],
      nextCursor: result.data.nextCursor ?? null,
      loading: false,
      loadingMore: false,
      refreshing: false,
      error: null,
      errorKind: null,
    }));
  }, [api, state.nextCursor, state.loadingMore]);

  return { ...state, reload: load, loadMore };
}
