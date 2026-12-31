/**
 * Para onde o toque num aviso (local ou remoto, C13) leva o motorista — regra pura (M5). `/oferta`
 * tem prioridade: enquanto há uma oferta pendente é ela que precisa de resposta (expira). Sem oferta e
 * sem corrida ativa não há nada para abrir — quem chama fica na tela em que já está.
 */
export type DriverPushTapRoute = '/oferta' | '/corrida' | null;

export interface DriverPushTapState {
  readonly hasCurrentOffer: boolean;
  readonly hasActiveTrip: boolean;
}

export function driverPushTapRoute({ hasCurrentOffer, hasActiveTrip }: DriverPushTapState): DriverPushTapRoute {
  if (hasCurrentOffer) return '/oferta';
  if (hasActiveTrip) return '/corrida';
  return null;
}
