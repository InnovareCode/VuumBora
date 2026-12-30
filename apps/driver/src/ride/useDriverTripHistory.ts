import { useCallback, useEffect, useRef, useState } from 'react';
import type { DriverTripHistoryEntry } from '@vuumbora/api-client/driver';
import { tripPeriodRange, type TripHistoryPeriod } from '../components/history/tripHistoryFormat';
import { getDriverTripHistoryPort } from './driverRideClient';

const PAGE_LIMIT = 20;

export interface DriverTripHistoryState {
  readonly status: 'loading' | 'error' | 'ready';
  readonly items: readonly DriverTripHistoryEntry[];
  readonly nextCursor: string | undefined;
  readonly loadingMore: boolean;
  readonly loadMoreFailed: boolean;
  /** `origin === 'mock'` da resposta: só então a tela mostra o selo de exemplo. */
  readonly fromMock: boolean;
}

const LOADING: DriverTripHistoryState = {
  status: 'loading',
  items: [],
  nextCursor: undefined,
  loadingMore: false,
  loadMoreFailed: false,
  fromMock: false,
};

/**
 * Histórico do motorista (M12). Trocar o período refaz a busca do zero; `generation` descarta a resposta atrasada do
 * período anterior, inclusive a de "carregar mais", que senão entraria na lista errada.
 */
export function useDriverTripHistory(period: TripHistoryPeriod): DriverTripHistoryState & { retry(): void; loadMore(): void } {
  const [state, setState] = useState(LOADING);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const range = useRef<{ readonly from?: string }>({});

  useEffect(() => {
    const mine = (generation.current += 1);
    range.current = tripPeriodRange(period);
    setState(LOADING);
    void getDriverTripHistoryPort()
      .history({ limit: PAGE_LIMIT, ...range.current })
      .then((result) => {
        if (generation.current !== mine) return;
        setState(
          result.ok
            ? { ...LOADING, status: 'ready', items: result.data.items, nextCursor: result.data.nextCursor, fromMock: result.origin === 'mock' }
            : { ...LOADING, status: 'error' },
        );
      });
    return () => {
      generation.current += 1;
    };
  }, [period, attempt]);

  const { nextCursor, loadingMore } = state;
  const loadMore = useCallback(() => {
    if (nextCursor === undefined || loadingMore) return;
    const mine = generation.current;
    setState((prev) => ({ ...prev, loadingMore: true, loadMoreFailed: false }));
    void getDriverTripHistoryPort()
      .history({ limit: PAGE_LIMIT, cursor: nextCursor, ...range.current })
      .then((result) => {
        if (generation.current !== mine) return;
        setState((prev) =>
          result.ok
            ? { ...prev, loadingMore: false, items: [...prev.items, ...result.data.items], nextCursor: result.data.nextCursor }
            : { ...prev, loadingMore: false, loadMoreFailed: true },
        );
      });
  }, [nextCursor, loadingMore]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...state, retry, loadMore };
}
