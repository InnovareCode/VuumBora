import { useCallback, useRef, useState } from 'react';
import { uuid } from 'expo';
import type { TripId } from '@vuumbora/domain';
import { raiseAlertWithRetry } from '@vuumbora/api-client/trip';
import { getDriverFix } from './activeRideStore';
import { getDriverSafetyPort } from './driverRideClient';

export type SafetyAlertState = 'idle' | 'sending' | 'sent' | 'failed';

/** Avisa a central da VuumBora que o motorista abriu o 190 numa corrida (M5 §8). Nunca segura o discador. */
export function useSafetyAlert(tripId: TripId | undefined): { readonly state: SafetyAlertState; readonly raise: () => void } {
  const [state, setState] = useState<SafetyAlertState>('idle');
  const sending = useRef(false);

  const raise = useCallback(() => {
    if (!tripId || sending.current) return;
    sending.current = true;
    setState('sending');
    const point = getDriverFix()?.point;
    void raiseAlertWithRetry(getDriverSafetyPort(), tripId, point ? { point } : {}, uuid.v4())
      .then((result) => result.ok, () => false)
      .then((ok) => {
        sending.current = false;
        setState(ok ? 'sent' : 'failed');
      });
  }, [tripId]);

  return { state, raise };
}
