import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { uuid } from 'expo';
import type { Place, TripStatus } from '@vuumbora/domain';
import { MOCK_SAVED_PLACES } from '../data/mockPlaces';
import { MOCK_ASSIGNED_DRIVER } from '../data/mockDriverAssignment';
import { passengerRide } from '../ride/passengerRideClient';
import { devSampleOrigin } from './devGeo';

/**
 * `?devSeed=1` em `/historico-detalhe` (SÓ `__DEV__`, mock) — `tools/qualidade-tela` (P11b) não
 * passa pela lista antes de fotografar o comprovante, e o histórico do mock começa VAZIO
 * (`historico.tsx`), então um `id` fixo na URL não existe mais desde que o comprovante passou a
 * ler `receipt()` de verdade (C9c). Este atalho cria e completa uma corrida de verdade no MESMO
 * mock (quote→request→`control.advance`, igual a `useDevResumeSeed.ts`/
 * `useDevRidePhaseOverride.ts`) e devolve o `tripId` gerado — a tela busca o comprovante dele
 * pela MESMA `receipt()` que usaria para qualquer id real, nunca um atalho que pule a rota.
 */
export function useDevHistorySeed(active: boolean): { readonly tripId: string | undefined; readonly done: boolean } {
  const [tripId, setTripId] = useState<string | undefined>(undefined);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!__DEV__ || !active) return;
    let cancelled = false;
    seedCompletedTrip().then((seededId) => {
      if (cancelled) return;
      setTripId(seededId);
      setDone(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return { tripId, done };
}

/** `?devSeed=1` só dispara em `__DEV__` — nunca lido fora daqui (mesmo padrão de `useDevRideSeed`). */
export function useDevSeedParam(): boolean {
  const { devSeed } = useLocalSearchParams<{ devSeed?: string }>();
  return __DEV__ && devSeed === '1';
}

/**
 * `destinationOverride`/`categoryIndex`: usados por `useDevHistoryListSeed.ts` (P11, lista do
 * histórico) pra variar o destino (nome comprido) e pegar a categoria de MAIOR valor do mock
 * ('conforto', única outra `enabled:true` além da padrão) — sem isso, as 2 viagens de semente
 * ficariam idênticas e não provariam nada sobre texto longo/valor alto na lista.
 */
export async function seedCompletedTrip(destinationOverride?: Place, categoryIndex = 0): Promise<string | undefined> {
  // SÓ existe `control` em modo mock (M5/C9) — em `http` não há como fabricar uma corrida sem o
  // despacho real responder, então `?devSeed=1` simplesmente não teria efeito nesta tela.
  if (passengerRide.mode !== 'mock') return undefined;
  const destination = destinationOverride ?? MOCK_SAVED_PLACES[2];
  if (!destination) return undefined;

  const quoted = await passengerRide.port.quote({ origin: devSampleOrigin(), destination });
  if (!quoted.ok) return undefined;
  const category = quoted.data.categories[categoryIndex] ?? quoted.data.categories[0];
  if (!category) return undefined;

  const requested = await passengerRide.port.request({ quoteId: category.quoteId, paymentMethodId: 'test' }, uuid.v4());
  if (!requested.ok) return undefined;
  const tripId = requested.data.tripId;

  const path: readonly TripStatus[] = ['searching_driver', 'driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress', 'completed'];
  for (const to of path) {
    passengerRide.control.advance(tripId, to, to === 'driver_assigned' ? MOCK_ASSIGNED_DRIVER.driverId : undefined);
    if (to === 'driver_assigned') {
      // Mesmo achado da Íris em `useDevRidePhaseOverride.ts`: sem isto, o item de histórico fecha
      // sem `driver` (o mock só anexa o resumo por este chamado, nunca sozinho).
      passengerRide.control.setDriverSummary(tripId, {
        driverId: MOCK_ASSIGNED_DRIVER.driverId,
        firstName: MOCK_ASSIGNED_DRIVER.name.split(' ')[0] ?? MOCK_ASSIGNED_DRIVER.name,
        plate: MOCK_ASSIGNED_DRIVER.plate,
        vehicleModel: MOCK_ASSIGNED_DRIVER.vehicleModel,
        vehicleColor: MOCK_ASSIGNED_DRIVER.vehicleColor,
        rating: MOCK_ASSIGNED_DRIVER.rating,
      });
    }
  }
  return tripId;
}
