import { useEffect } from 'react';
import { router, usePathname } from 'expo-router';
import { useActiveTripId } from './activeRideStore';

/**
 * Com corrida ativa, a Home não é destino: leva o motorista para `/corrida`. Cobre entrar na conta (ou reabrir o app)
 * no meio da corrida e um aceite cuja resposta se perdeu na rede. Só a Home redireciona: suporte e as outras telas
 * continuam abertas durante a corrida. Quem termina a corrida limpa o id ANTES de navegar (`endActiveTrip`).
 */
export function useActiveTripNavigation(enabled: boolean): void {
  const pathname = usePathname();
  const tripId = useActiveTripId();
  useEffect(() => {
    if (enabled && tripId !== null && pathname === '/') router.replace('/corrida');
  }, [enabled, tripId, pathname]);
}
