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
 * `GET /me` para "Dados pessoais" (M13, `/perfil/dados`) — espelha `apps/passenger/src/identity/
 * useAccountSummary.ts` (mesmo desenho, sem cache: a conta não muda com frequência). `AccountWithConsent`
 * traz `email`/`emailVerified`/`phone`/`birthDate` além do que `AccountSummary` já tinha — `phone` e
 * `birthDate` são `string | null`: `null` é estado legítimo (campo opcional ou conta anterior à coluna),
 * nunca string vazia. Quem renderiza decide o vazio, não este hook.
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
