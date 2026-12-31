import type { PassengerTripPhase } from '@vuumbora/domain/passenger';

/**
 * Para onde o toque num aviso (local ou remoto, C13) leva o passageiro — regra pura (M5). `draft` e
 * `quoted` ainda não têm corrida para mostrar; `completed`/`cancelled`/`failed` já encerraram (a tela de
 * corrida não é mais o lugar certo) — nesses casos não há para onde levar, e quem chama fica onde já está.
 */
const ACTIVE_TRIP_PHASES = new Set<PassengerTripPhase>([
  'requested',
  'searching_driver',
  'driver_assigned',
  'driver_en_route',
  'driver_arrived',
  'in_progress',
]);

export type PassengerPushTapRoute = '/corrida' | null;

export function passengerPushTapRoute(phase: PassengerTripPhase): PassengerPushTapRoute {
  return ACTIVE_TRIP_PHASES.has(phase) ? '/corrida' : null;
}
