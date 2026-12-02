import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiError } from '@vuumbora/api-client';
import type { PassengerTripHistoryEntry } from '@vuumbora/api-client/passenger';
import { passengerRide } from './passengerRideClient';
import { cacheTripHistoryEntries } from './tripHistoryCache';

/** Período da P11 (ficha §2.1) — vai para o servidor como `from`/`to`, nunca filtra a página já carregada. */
export type TripHistoryPeriodFilter = 'all' | 'currentMonth' | 'previous';
export type TripHistoryLoadStatus = 'loading' | 'error' | 'ready';

/** `?devEstado=carregando|erro` (só `__DEV__`) força o estado sem chamar a porta — mesmo padrão de antes. */
export type TripHistoryDevState = 'carregando' | 'erro' | undefined;

const PAGE_LIMIT = 20;

export interface TripHistoryState {
  readonly status: TripHistoryLoadStatus;
  readonly items: readonly PassengerTripHistoryEntry[];
  readonly error?: ApiError;
  readonly nextCursor?: string;
  readonly loadingMore: boolean;
  readonly loadMoreError?: ApiError;
  /** `origin==='mock'` do último `history()` que respondeu — nunca inferido pelos campos do dado (feedback_mockbadge_honestidade_por_modo). */
  readonly fromMock: boolean;
}

const INITIAL: TripHistoryState = { status: 'loading', items: [], loadingMore: false, fromMock: false };
const DEV_ERROR: ApiError = { kind: 'unavailable', retryable: true, code: 'dev_estado' };

/** `from`/`to` ISO 8601 do período (ficha P11 §10/§11.1: "o filtro por período ainda não está no contrato" — já está, acréscimo PP-12). */
function periodRange(filter: TripHistoryPeriodFilter): { readonly from?: string; readonly to?: string } {
  if (filter === 'all') return {};
  const startOfMonth = new Date(new Date().setDate(1));
  startOfMonth.setHours(0, 0, 0, 0);
  return filter === 'currentMonth' ? { from: startOfMonth.toISOString() } : { to: startOfMonth.toISOString() };
}

/**
 * Histórico de viagens do passageiro sobre `passengerRide.port.history()` (M5, fatia C9b) — porta já
 * trocada por modo (mock/http, C9); este hook só consome. Troca de filtro refaz a busca do zero
 * (cursor some); "carregar mais" pede a próxima página com o MESMO filtro.
 */
export function useTripHistory(
  filter: TripHistoryPeriodFilter,
  devState: TripHistoryDevState,
): TripHistoryState & { retry(): void; loadMore(): void } {
  const [state, setState] = useState<TripHistoryState>(INITIAL);
  const [attempt, setAttempt] = useState(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (__DEV__ && devState === 'erro') {
      setState({ status: 'error', items: [], loadingMore: false, fromMock: false, error: DEV_ERROR });
      return;
    }
    if (__DEV__ && devState === 'carregando') {
      setState({ status: 'loading', items: [], loadingMore: false, fromMock: false });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading', items: [], loadingMore: false, fromMock: false });
    passengerRide.port.history({ limit: PAGE_LIMIT, ...periodRange(filter) }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setState({ status: 'error', items: [], loadingMore: false, fromMock: false, error: result.error });
        return;
      }
      cacheTripHistoryEntries(result.data.items, result.origin === 'mock');
      setState({
        status: 'ready',
        items: result.data.items,
        loadingMore: false,
        fromMock: result.origin === 'mock',
        // `exactOptionalPropertyTypes`: `nextCursor` só entra quando de fato veio (nunca `undefined` explícito).
        ...(result.data.nextCursor !== undefined ? { nextCursor: result.data.nextCursor } : {}),
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, devState, attempt]);

  const loadMore = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'ready' || current.nextCursor === undefined || current.loadingMore) return;
    setState((prev) => {
      const { loadMoreError, ...rest } = prev;
      return { ...rest, loadingMore: true };
    });
    passengerRide.port.history({ limit: PAGE_LIMIT, cursor: current.nextCursor, ...periodRange(filter) }).then((result) => {
      if (!mountedRef.current) return;
      if (!result.ok) {
        setState((prev) => ({ ...prev, loadingMore: false, loadMoreError: result.error }));
        return;
      }
      cacheTripHistoryEntries(result.data.items, result.origin === 'mock');
      setState((prev) => {
        const { loadMoreError, nextCursor, ...rest } = prev;
        return {
          ...rest,
          items: [...prev.items, ...result.data.items],
          loadingMore: false,
          fromMock: result.origin === 'mock',
          ...(result.data.nextCursor !== undefined ? { nextCursor: result.data.nextCursor } : {}),
        };
      });
    });
  }, [filter]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return { ...state, retry, loadMore };
}
