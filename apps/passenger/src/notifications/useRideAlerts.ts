import { useEffect } from 'react';
import { useRideRequestStore } from '../store/useRideRequestStore';
import { nextRideAlert, rideAlertText } from './rideAlerts';
import { clearRideNotification, prepareRideNotifications, showRideNotification } from './rideNotifier';

/** Aviso é conforto: falhar nunca pode atrapalhar a corrida. */
const quietly = (work: Promise<void>): void => void work.catch(() => undefined);

/** Liga os avisos à corrida da store. Montado uma vez, no layout de `(app)`: vale em qualquer tela. */
export function useRideAlerts(): void {
  useEffect(() => {
    let nearSent = false;
    /** App reaberto no meio da corrida não viu o aceite: `-Infinity` deixa o "perto" valer já. */
    let acceptedAt = Number.NEGATIVE_INFINITY;
    return useRideRequestStore.subscribe((state, previous) => {
      if (state.phase !== previous.phase) {
        if (state.phase === 'searching_driver') {
          nearSent = false;
          acceptedAt = Number.NEGATIVE_INFINITY;
          quietly(clearRideNotification());
          quietly(prepareRideNotifications());
        }
        if (state.phase === 'in_progress' || state.phase === 'cancelled' || state.phase === 'draft') quietly(clearRideNotification());
      }
      const kind = nextRideAlert(previous, state, nearSent, Date.now() - acceptedAt);
      if (!kind || !state.assignedDriver) return;
      if (kind === 'near') nearSent = true;
      if (kind === 'accepted') acceptedAt = Date.now();
      quietly(showRideNotification(kind, rideAlertText(kind, state.assignedDriver, state.pickupEtaMinutes), state.assignedDriver.photoUri));
    });
  }, []);
}
