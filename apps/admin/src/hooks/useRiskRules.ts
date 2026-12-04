import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../context/ApiContext';
import type { ApiError, RiskRule } from '../api';

type State = { readonly status: 'loading' } | { readonly status: 'error'; readonly error: ApiError } | { readonly status: 'ready'; readonly data: readonly RiskRule[] };

/**
 * Regras do antifraude (A3) — catálogo fechado de 14 linhas, sem paginação (mesmo padrão de
 * `useCategories`). `patchOne` troca só a regra salva pela que o POST devolveu, sem recarregar a lista
 * inteira; `retry` recarrega tudo (usado depois de um `409 config_conflict`, para mostrar o que está
 * gravado agora).
 */
export function useRiskRules() {
  const api = useApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    api.risk.rules().then((result) => {
      if (cancelled) return;
      setState(result.ok ? { status: 'ready', data: result.data } : { status: 'error', error: result.error });
    });
    return () => {
      cancelled = true;
    };
  }, [api, version]);

  const patchOne = useCallback((next: RiskRule) => {
    setState((previous) => (previous.status === 'ready' ? { status: 'ready', data: previous.data.map((item) => (item.code === next.code ? next : item)) } : previous));
  }, []);
  const retry = useCallback(() => setVersion((v) => v + 1), []);

  return { state, patchOne, retry };
}
