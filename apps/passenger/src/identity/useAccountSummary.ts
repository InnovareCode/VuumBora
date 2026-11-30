import { useCallback, useEffect, useState } from 'react';
import type { AccountWithConsent } from '@vuumbora/api-client/identity';
import { identity } from './identityClient';
import { safeCall } from './safeCall';

export type AccountSummaryState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly account: AccountWithConsent };

export interface UseAccountSummaryResult {
  readonly state: AccountSummaryState;
  readonly retry: () => void;
}

/**
 * `GET /me` para Perfil (P13) e Meus dados (`/perfil/dados`) — SEM cache entre as duas telas
 * (cada uma busca a própria vez; a conta não muda com frequência e duplicar a chamada é mais
 * simples e mais seguro do que inventar uma store nova para isto).
 *
 * `AccountWithConsent` (`packages/api-client/src/identity/types.ts`) traz `email`,
 * `emailVerified` e `phone` além do que `AccountSummary` já tinha. `phone` é `string | null`:
 * `null` é estado legítimo (a pessoa não informou celular no cadastro, D-05), nunca string vazia
 * — quem renderiza decide o vazio, não este hook.
 */
export function useAccountSummary(): UseAccountSummaryResult {
  const [state, setState] = useState<AccountSummaryState>({ status: 'loading' });

  const load = useCallback(() => {
    setState({ status: 'loading' });
    void (async () => {
      const result = await safeCall(() => identity.me());
      setState(result.ok ? { status: 'ready', account: result.data } : { status: 'error' });
    })();
  }, []);

  useEffect(() => load(), [load]);

  return { state, retry: load };
}
