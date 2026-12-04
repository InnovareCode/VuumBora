import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../context/ApiContext';
import type { AggregatedIntegrationsSettings, ApiError } from '../api';

type State =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: ApiError }
  | { readonly status: 'ready'; readonly data: AggregatedIntegrationsSettings };

/**
 * Mapa (Mapbox) e armazenamento de documentos — leitura única via `GET /v1/admin/settings` (visão
 * agregada). `apply` troca só a seção que o POST individual devolveu, sem reler o servidor — a outra
 * seção (se presente) segue intocada.
 */
export function useIntegrationsSettings() {
  const api = useApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    api.integrations.getAll().then((result) => {
      if (cancelled) return;
      setState(result.ok ? { status: 'ready', data: result.data } : { status: 'error', error: result.error });
    });
    return () => {
      cancelled = true;
    };
  }, [api, version]);

  const applyGeo = useCallback((geo: NonNullable<AggregatedIntegrationsSettings['geo']>) => {
    setState((previous) => (previous.status === 'ready' ? { status: 'ready', data: { ...previous.data, geo } } : previous));
  }, []);
  const applyDocumentStorage = useCallback((documentStorage: NonNullable<AggregatedIntegrationsSettings['documentStorage']>) => {
    setState((previous) => (previous.status === 'ready' ? { status: 'ready', data: { ...previous.data, documentStorage } } : previous));
  }, []);
  const retry = useCallback(() => setVersion((v) => v + 1), []);

  return { state, applyGeo, applyDocumentStorage, retry };
}
