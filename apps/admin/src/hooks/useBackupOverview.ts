import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../context/ApiContext';
import type { ApiError, BackupOverview } from '../api';

type State =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: ApiError }
  | { readonly status: 'ready'; readonly data: BackupOverview };

/** Visão geral do backup (Configurações > Backup). Local à tela — nada disto é global, mesmo padrão de `useEmailSettings`. */
export function useBackupOverview() {
  const api = useApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.backup.getOverview().then((result) => {
      if (cancelled) return;
      setState(result.ok ? { status: 'ready', data: result.data } : { status: 'error', error: result.error });
    });
    return () => {
      cancelled = true;
    };
  }, [api, version]);

  const apply = useCallback((data: BackupOverview) => setState({ status: 'ready', data }), []);
  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setVersion((v) => v + 1);
  }, []);
  /** Recarrega sem voltar a "carregando" — usado quando um pedido assíncrono (backup, conexão, Google) termina em segundo plano. */
  const refresh = useCallback(async () => {
    const result = await api.backup.getOverview();
    if (result.ok) setState({ status: 'ready', data: result.data });
  }, [api]);

  return { state, apply, retry, refresh };
}
