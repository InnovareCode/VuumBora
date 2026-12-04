import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../context/ApiContext';
import type { ApiError, PaymentSettingsView, ProviderAdminView } from '../api';

type State =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: ApiError }
  | { readonly status: 'ready'; readonly data: PaymentSettingsView };

/**
 * Gateway de pagamento (F3) — leitura única via `GET /v1/admin/settings/payment`. `applyProvider`/
 * `applyRouting` trocam só a parte que o POST devolveu (igual `useIntegrationsSettings`), para feedback
 * instantâneo sem piscar a tela inteira em "Carregando…". Só isso deixaria `runtime.billingAvailable`
 * desatualizado (ele depende de provedor E roteamento JUNTOS) — por isso toda escrita também chama
 * `refreshRuntime`, que busca a visão agregada de novo em segundo plano e substitui o estado quando
 * chega, sem voltar para `loading` (o formulário não perde o "salvo" na tela por isso).
 */
export function usePaymentSettings() {
  const api = useApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    api.payment.getAll().then((result) => {
      if (cancelled) return;
      setState(result.ok ? { status: 'ready', data: result.data } : { status: 'error', error: result.error });
    });
    return () => {
      cancelled = true;
    };
  }, [api, version]);

  const applyProvider = useCallback((next: ProviderAdminView) => {
    setState((previous) =>
      previous.status === 'ready'
        ? { status: 'ready', data: { ...previous.data, providers: previous.data.providers.map((p) => (p.provider === next.provider ? next : p)) } }
        : previous,
    );
  }, []);
  const applyRouting = useCallback((routing: PaymentSettingsView['routing']) => {
    setState((previous) => (previous.status === 'ready' ? { status: 'ready', data: { ...previous.data, routing } } : previous));
  }, []);
  /** Busca a visão agregada de novo, em segundo plano — nunca troca para `loading` (sem piscar a tela). */
  const refreshRuntime = useCallback(() => {
    api.payment.getAll().then((result) => {
      if (result.ok) setState((previous) => (previous.status === 'ready' ? { status: 'ready', data: result.data } : previous));
    });
  }, [api]);
  const retry = useCallback(() => setVersion((v) => v + 1), []);

  return { state, applyProvider, applyRouting, refreshRuntime, retry };
}
