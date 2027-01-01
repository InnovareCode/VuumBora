import { useCallback, useRef, useState } from 'react';
import { uuid } from 'expo';
import type { TripId } from '@vuumbora/domain';
import { raiseAlertWithRetry } from '@vuumbora/api-client/trip';
import { locationPort } from '../location/locationPort';
import { passengerRide } from './passengerRideClient';

export type SafetyAlertState = 'idle' | 'sending' | 'sent' | 'failed';

/**
 * Avisa a central da VuumBora que a pessoa abriu o 190 numa corrida (M5 §8). Nunca segura o discador: quem chama abre
 * o 190 antes. A posição vai junto só se o aparelho já a tiver; nenhuma pergunta de permissão aparece aqui.
 */
export function useSafetyAlert(tripId: TripId | undefined): { readonly state: SafetyAlertState; readonly raise: () => void } {
  const [state, setState] = useState<SafetyAlertState>('idle');
  const sending = useRef(false);

  const raise = useCallback(() => {
    if (!tripId || sending.current) return;
    sending.current = true;
    setState('sending');
    void (async () => {
      const fix = await locationPort.lastKnownPosition().catch(() => null);
      const input = fix ? { point: { latitude: fix.lat, longitude: fix.lng } } : {};
      const ok = await raiseAlertWithRetry(passengerRide.safetyPort, tripId, input, uuid.v4()).then((result) => result.ok, () => false);
      sending.current = false;
      setState(ok ? 'sent' : 'failed');
    })();
  }, [tripId]);

  return { state, raise };
}
