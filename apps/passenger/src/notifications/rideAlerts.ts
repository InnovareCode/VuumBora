/**
 * Quando avisar o passageiro sobre o motorista (pedido do dono, 30/12/2026): aceitou, está perto, chegou. Puro, testado em
 * `test/rideAlerts.test.mjs`; quem mostra é o `rideNotifier`.
 */
import type { PassengerTripPhase } from '@vuumbora/domain/passenger';

export type RideAlertKind = 'accepted' | 'near' | 'arrived';

export interface RideAlertView {
  readonly phase: PassengerTripPhase;
  readonly pickupDistanceM?: number | undefined;
}

/** Cerca de um minuto de carro na cidade: dá tempo de descer. */
const NEAR_M = 400;
/** Motorista que já aceita de perto: o aceite diz que ele chega logo, e um "está perto" colado só cortava a voz e calava o "chegou". */
const NEAR_AFTER_ACCEPT_MS = 60_000;

const isSearching = (phase: PassengerTripPhase) => phase === 'requested' || phase === 'searching_driver';
const isComing = (phase: PassengerTripPhase) => phase === 'driver_assigned' || phase === 'driver_en_route';

/** O aviso que esta mudança pede. App reaberto no meio da corrida (vindo de `draft`) não repete "aceitou" nem "chegou". */
export function nextRideAlert(
  previous: RideAlertView,
  current: RideAlertView,
  nearSent: boolean,
  sinceAcceptedMs = Number.POSITIVE_INFINITY,
): RideAlertKind | undefined {
  if (current.phase === 'driver_arrived') return isComing(previous.phase) || isSearching(previous.phase) ? 'arrived' : undefined;
  if (!isComing(current.phase)) return undefined;
  if (isSearching(previous.phase)) return 'accepted';
  return !nearSent && sinceAcceptedMs >= NEAR_AFTER_ACCEPT_MS && current.pickupDistanceM !== undefined && current.pickupDistanceM <= NEAR_M ? 'near' : undefined;
}

export interface AlertDriver {
  readonly name: string;
  readonly plate: string;
  readonly vehicleModel?: string;
  readonly vehicleColor?: string;
  /** `docs/contrato-foto-motorista.md`: repassada ao `rideNotifier` — NÃO entra no texto, só na foto do aviso. */
  readonly photoUri?: string;
}

/** "Onix Branco", degradando sem modelo/cor (`TripDriverSummary` opcionais) — nunca um "·" solto. */
function vehicleOf(driver: AlertDriver): string {
  return [driver.vehicleModel, driver.vehicleColor].filter((part): part is string => Boolean(part)).join(' ');
}

export function rideAlertText(kind: RideAlertKind, driver: AlertDriver, etaMinutes: number | undefined): { readonly title: string; readonly body: string } {
  const eta = etaMinutes === undefined ? '' : etaMinutes <= 0 ? ' Chega em menos de 1 min.' : ` Chega em ${etaMinutes} min.`;
  const vehicle = vehicleOf(driver);
  // Frase nova, sentença própria — maiúscula continua certa com ou sem o carro: "Onix Branco, placa
  // ABC1D23." ou, sem modelo/cor, "Placa ABC1D23.".
  const car = vehicle ? ` ${vehicle}, placa ${driver.plate}.` : ` Placa ${driver.plate}.`;
  switch (kind) {
    case 'accepted':
      return { title: 'Motorista a caminho', body: `${driver.name} aceitou sua corrida.${eta}${car}` };
    case 'near':
      return { title: 'Seu motorista está perto', body: `${driver.name} está quase aí. Vá para o ponto de embarque.${car}` };
    case 'arrived': {
      const toCheck = vehicle ? `o ${vehicle}, placa ${driver.plate},` : `a placa ${driver.plate}`;
      return { title: 'Seu motorista chegou', body: `Confira ${toCheck} e diga o código de embarque a ${driver.name}.` };
    }
  }
}
