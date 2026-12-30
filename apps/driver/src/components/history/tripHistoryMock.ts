import type { ApproximatePlace, Money, TripId } from '@vuumbora/domain';
import type { DriverTripHistoryEntry, DriverTripHistoryPort } from '@vuumbora/api-client/driver';

/**
 * Corridas de EXEMPLO do modo simulado (desenvolvimento, sem API): a tela as mostra com o selo "corridas de exemplo".
 * No modo servidor quem responde é `createDriverTripHistoryHttpAdapter` (`driverTripHistory.ts`).
 *
 * Datas relativas a agora: a tela agrupa por dia, e uma data fixa envelheceria a cada captura.
 */
function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function place(neighborhood: string): ApproximatePlace {
  return { neighborhood, approximatePoint: { latitude: -5.79, longitude: -35.21 } };
}

function money(amountCents: number): Money {
  return { amountCents, currency: 'BRL' };
}

const MOCK_DRIVER_TRIP_HISTORY: readonly DriverTripHistoryEntry[] = [
  {
    tripId: 'trip-h1' as TripId,
    status: 'completed',
    assignedAt: hoursAgo(2.35),
    endedAt: hoursAgo(2.1),
    pickup: place('Lagoa Nova'),
    destination: place('Tirol'),
    categoryId: 'vuumbora',
    distanceM: 4800,
    durationS: 1140,
    payout: money(1890),
  },
  {
    tripId: 'trip-h2' as TripId,
    status: 'completed',
    assignedAt: hoursAgo(2.95),
    endedAt: hoursAgo(2.6),
    pickup: place('Petrópolis'),
    destination: place('Tirol'),
    categoryId: 'vuumbora',
    distanceM: 3100,
    durationS: 780,
    payout: money(1250),
  },
  // Texto longo (ficha §5 "Texto longo"): bairros compridos + valor de 4 dígitos.
  {
    tripId: 'trip-h3' as TripId,
    status: 'completed',
    assignedAt: hoursAgo(5.4),
    endedAt: hoursAgo(5.1),
    pickup: place('Parque das Nações'),
    destination: place('Cidade da Esperança'),
    categoryId: 'conforto',
    distanceM: 9600,
    durationS: 1980,
    payout: money(123456),
  },
  {
    tripId: 'trip-h4' as TripId,
    status: 'completed',
    assignedAt: hoursAgo(27.4),
    endedAt: hoursAgo(27.0),
    pickup: place('Capim Macio'),
    destination: place('Alecrim'),
    categoryId: 'conforto',
    distanceM: 6200,
    durationS: 1380,
    payout: money(1990),
  },
  // Cancelada, sem motorista a favor (decisão 15 em aberto): `payout` ausente, nunca "R$ 0,00".
  {
    tripId: 'trip-h5' as TripId,
    status: 'cancelled',
    assignedAt: hoursAgo(28.2),
    endedAt: hoursAgo(28.1),
    pickup: place('Candelária'),
    destination: place('Ponta Negra'),
    categoryId: 'vuumbora',
    distanceM: 1800,
    durationS: 240,
  },
];

/** Mesma porta do servidor, com `origin: 'mock'`. Cabe numa página: nunca devolve cursor. */
export const mockDriverTripHistoryPort: DriverTripHistoryPort = {
  async history({ from, to }) {
    const items = MOCK_DRIVER_TRIP_HISTORY.filter((entry) => {
      const ended = Date.parse(entry.endedAt);
      return (from === undefined || ended >= Date.parse(from)) && (to === undefined || ended <= Date.parse(to));
    });
    return { ok: true, data: { items }, origin: 'mock' };
  },
};
