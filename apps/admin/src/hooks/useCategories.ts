import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../context/ApiContext';
import type { AdminRideCategory, ApiError } from '../api';

type State =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: ApiError }
  | { readonly status: 'ready'; readonly data: readonly AdminRideCategory[] };

/**
 * Categorias (G6). Sem paginação — a lista é pequena e fixa (migração, não crescimento por uso).
 * `patchOne` troca só a categoria salva pela que o POST devolveu, sem recarregar a lista inteira.
 */
export function useCategories() {
  const api = useApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    api.category.list().then((result) => {
      if (cancelled) return;
      setState(result.ok ? { status: 'ready', data: result.data } : { status: 'error', error: result.error });
    });
    return () => {
      cancelled = true;
    };
  }, [api, version]);

  const patchOne = useCallback((next: AdminRideCategory) => {
    setState((previous) => (previous.status === 'ready' ? { status: 'ready', data: previous.data.map((item) => (item.slug === next.slug ? next : item)) } : previous));
  }, []);
  const retry = useCallback(() => setVersion((v) => v + 1), []);

  return { state, patchOne, retry };
}
