import { useCallback, useEffect, useState } from 'react';
import type { ApiError, BackupPage } from '../api';

type State<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: ApiError }
  | { readonly status: 'ready'; readonly data: BackupPage<T> };

/**
 * Paginação por número de página (não cursor): execuções e cópias no Drive usam a MESMA forma
 * (`{items, page, pageSize, total}`, contrato). `fetchPage` é `api.backup.listRuns`/`listFiles` — função
 * estável (o `Api` de `useApi()` nasce uma vez por carregamento da página), por isso pode ir direto na
 * dependência do efeito sem recriar a cada render.
 */
export function useBackupPagedList<T>(fetchPage: (page: number) => Promise<{ readonly ok: true; readonly data: BackupPage<T> } | { readonly ok: false; readonly error: ApiError }>) {
  const [page, setPage] = useState(1);
  const [state, setState] = useState<State<T>>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    fetchPage(page).then((result) => {
      if (cancelled) return;
      setState(result.ok ? { status: 'ready', data: result.data } : { status: 'error', error: result.error });
    });
    return () => {
      cancelled = true;
    };
  }, [fetchPage, page, version]);

  const retry = useCallback(() => setVersion((v) => v + 1), []);
  const goToPage = useCallback((next: number) => setPage(Math.max(1, next)), []);

  return { state, page, goToPage, retry };
}
