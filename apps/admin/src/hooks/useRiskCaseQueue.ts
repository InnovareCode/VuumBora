import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type ApiError, type RiskCasePriority, type RiskCaseQueueItem, type RiskCaseStatus, type RiskSubjectKind } from '../api';

export interface RiskCaseQueueFilter {
  readonly status?: RiskCaseStatus;
  readonly priority?: RiskCasePriority;
  readonly subjectKind?: RiskSubjectKind;
}

interface State {
  readonly items: readonly RiskCaseQueueItem[];
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  /** Para a tela não oferecer "tentar de novo" num 403 (papel não muda com retry). */
  readonly errorKind: ApiError['kind'] | null;
}

const PAGE_SIZE = 20;

/**
 * Fila de casos do antifraude (A2) — mesmo padrão de `usePrivacyQueue`: filtro e paginação são estado
 * LOCAL, ordem é a que o servidor devolve (a tela não reordena).
 */
export function useRiskCaseQueue(filter: RiskCaseQueueFilter) {
  const api = useApi();
  const [state, setState] = useState<State>({ items: [], nextCursor: null, loading: true, loadingMore: false, error: null, errorKind: null });
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setState((prev) => ({ ...prev, loading: true, error: null, errorKind: null }));
    const result = await api.risk.cases({ ...filter, limit: PAGE_SIZE });
    if (id !== requestId.current) return;
    if (!result.ok) {
      setState((prev) => ({ ...prev, items: [], nextCursor: null, loading: false, error: errorMessage(result.error), errorKind: result.error.kind }));
      return;
    }
    setState({ items: result.data.items, nextCursor: result.data.nextCursor, loading: false, loadingMore: false, error: null, errorKind: null });
  }, [api, filter.status, filter.priority, filter.subjectKind]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = useCallback(async () => {
    if (!state.nextCursor || state.loadingMore) return;
    const id = requestId.current;
    setState((prev) => ({ ...prev, loadingMore: true }));
    const result = await api.risk.cases({ ...filter, limit: PAGE_SIZE, cursor: state.nextCursor });
    if (id !== requestId.current) return;
    if (!result.ok) {
      setState((prev) => ({ ...prev, loadingMore: false, error: errorMessage(result.error), errorKind: result.error.kind }));
      return;
    }
    setState((prev) => ({
      items: [...prev.items, ...result.data.items],
      nextCursor: result.data.nextCursor,
      loading: false,
      loadingMore: false,
      error: null,
      errorKind: null,
    }));
  }, [api, filter.status, filter.priority, filter.subjectKind, state.nextCursor, state.loadingMore]);

  return { ...state, reload: load, loadMore };
}
