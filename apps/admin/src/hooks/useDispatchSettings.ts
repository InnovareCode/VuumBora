import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../context/ApiContext';
import type { AdminDispatchSettings, ApiError } from '../api';

type State =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: ApiError }
  | { readonly status: 'ready'; readonly data: AdminDispatchSettings };

/**
 * Despacho da cidade (G5). Local à tela — `cityCode` muda a carga inteira (nenhuma edição em voo
 * sobrevive à troca de cidade). `apply` recebe a linha que o POST devolve (mesma forma do GET).
 */
export function useDispatchSettings(cityCode: string) {
  const api = useApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    api.dispatchSettings.get(cityCode).then((result) => {
      if (cancelled) return;
      setState(result.ok ? { status: 'ready', data: result.data } : { status: 'error', error: result.error });
    });
    return () => {
      cancelled = true;
    };
  }, [api, cityCode, version]);

  const apply = useCallback((data: AdminDispatchSettings) => setState({ status: 'ready', data }), []);
  const retry = useCallback(() => setVersion((v) => v + 1), []);

  return { state, apply, retry };
}
