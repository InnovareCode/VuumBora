import { useCallback, useEffect, useState } from 'react';
import type { ApiError } from '@vuumbora/api-client';
import type { PassengerTripHistoryEntry } from '@vuumbora/api-client/passenger';
import type { TripId } from '@vuumbora/domain';
import { passengerRide } from './passengerRideClient';

export type TripReceiptStatus = 'loading' | 'ready' | 'not_found' | 'not_completed' | 'error';

export interface TripReceiptState {
  readonly status: TripReceiptStatus;
  readonly entry?: PassengerTripHistoryEntry;
  readonly error?: ApiError;
  /** `origin==='mock'` da chamada `receipt()` que respondeu — nunca inferido pelos campos do dado (feedback_mockbadge_honestidade_por_modo). */
  readonly fromMock: boolean;
}

const INITIAL: TripReceiptState = { status: 'loading', fromMock: false };

/**
 * Comprovante de UMA corrida (P11, `docs/fichas-de-tela/P11-historico.md` §2.2), fatia C9c:
 * `passengerRide.port.receipt(tripId)` de verdade — SEMPRE pela rota, nunca por um cache local da
 * lista (achado da C9b: abrir `/historico-detalhe` por link direto, ou depois de o app reiniciar,
 * tinha que funcionar, e um cache em memória esvaziado no reload nunca resolveria isso).
 *
 * `404 not_found`: corrida inexistente OU de outro passageiro — mesma resposta das duas, de
 * propósito (ver `receipt()` em `packages/api-client/src/passenger/types.ts`), nunca distinguida
 * na tela. `409 conflict` com `reason: 'not_completed'`: a corrida é do passageiro, mas ainda não
 * chegou a uma fase terminal. Qualquer outro erro (rede, `503`...) cai em `error`, com retry.
 */
export function useTripReceipt(tripId: string | undefined): TripReceiptState & { retry(): void } {
  const [state, setState] = useState<TripReceiptState>(INITIAL);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!tripId) {
      setState({ status: 'not_found', fromMock: false });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading', fromMock: false });
    passengerRide.port.receipt(tripId as TripId).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        if (result.error.kind === 'not_found') {
          setState({ status: 'not_found', error: result.error, fromMock: false });
          return;
        }
        if (result.error.kind === 'conflict' && result.error.reason === 'not_completed') {
          setState({ status: 'not_completed', error: result.error, fromMock: false });
          return;
        }
        setState({ status: 'error', error: result.error, fromMock: false });
        return;
      }
      setState({ status: 'ready', entry: result.data, fromMock: result.origin === 'mock' });
    });
    return () => {
      cancelled = true;
    };
  }, [tripId, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...state, retry };
}
