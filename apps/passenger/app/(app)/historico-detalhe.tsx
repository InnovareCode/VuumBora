import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Car, Circle, Clock, HelpCircle, MapPin } from 'lucide-react-native';
import type { TripDriverSummary } from '@vuumbora/api-client/passenger';
import {
  AppShell,
  ErrorState,
  ListRow,
  MockBadge,
  MoneyText,
  ScreenHeader,
  StatusBadge,
  SurfaceRaised,
  theme,
  textStyle,
  tokens,
  type StatusBadgeVariant,
} from '@vuumbora/ui';
import { formatDistanceM, formatDurationS } from '../../src/geo/geoFormat';
import { formatTripHistoryDate } from '../../src/utils/time';
import { TripDetailRow } from '../../src/components/history/TripDetailRow';
import { getCachedTripHistoryEntry } from '../../src/ride/tripHistoryCache';

const STATUS: Record<'completed' | 'cancelled' | 'failed', { readonly label: string; readonly variant: StatusBadgeVariant }> = {
  completed: { label: 'Concluída', variant: 'success' },
  cancelled: { label: 'Cancelada', variant: 'danger' },
  failed: { label: 'Sem motorista', variant: 'danger' },
};

function cardStatus(status: string): 'completed' | 'cancelled' | 'failed' {
  return status === 'completed' || status === 'cancelled' ? status : 'failed';
}

/** "HB20 Branco • XYZ-2E45", degradando sem modelo/cor (`TripDriverSummary` opcionais, PP-12). */
function vehicleLabel(driver: TripDriverSummary): string {
  const vehicle = [driver.vehicleModel, driver.vehicleColor].filter((part): part is string => Boolean(part)).join(' ');
  return vehicle ? `${driver.firstName} • ${vehicle} • ${driver.plate}` : `${driver.firstName} • ${driver.plate}`;
}

/**
 * Comprovante de uma viagem do histórico (P11), `docs/fichas-de-tela/P11-historico.md` §2.2. Fatia
 * C9b: trocou `findMockTripHistoryEntry` pelo cache em memória das entradas que `historico.tsx` já
 * trouxe de `passengerRide.port.history()` (`getCachedTripHistoryEntry` — não existe `GET /v1/trips/:id`
 * no contrato, só a página; ver `src/ride/tripHistoryCache.ts`). Abrir esta tela sem ter passado pela
 * lista antes cai no mesmo "viagem não encontrada" de sempre.
 *
 * **Forma de pagamento saiu daqui** (estava na ficha §2.2 como "decisão 3", ainda pendente): o contrato
 * real (`PassengerTripHistoryEntry`) não tem esse campo — mostrar um texto fixo seria inventar dado que
 * o backend não manda. Pendência para quando a decisão 3 sair e o campo existir de verdade.
 */
export default function TripHistoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const cached = getCachedTripHistoryEntry(id);

  if (!cached) {
    return (
      <AppShell scroll glow testID="trip-detail-screen">
        <View style={styles.content}>
          <ScreenHeader title="Comprovante" onBack={() => router.back()} testID="trip-detail-header" />
          <ErrorState
            title="Viagem não encontrada"
            description="Essa viagem não existe mais no histórico."
            onRetry={() => router.back()}
            retryLabel="Voltar ao histórico"
            testID="trip-detail-not-found"
          />
        </View>
      </AppShell>
    );
  }

  const { entry: trip, fromMock } = cached;
  const statusInfo = STATUS[cardStatus(trip.status)];
  const amount = trip.fare ?? trip.cancellationFee;

  return (
    <AppShell scroll glow testID="trip-detail-screen">
      <View style={styles.content}>
        <ScreenHeader
          title="Comprovante"
          subtitle={formatTripHistoryDate(trip.requestedAt)}
          onBack={() => router.back()}
          testID="trip-detail-header"
        />

        <SurfaceRaised style={styles.valueCard} testID="trip-detail-value-card">
          {amount ? (
            <MoneyText value={amount.amountCents / 100} label="Valor total" size="heading" testID="trip-detail-total" />
          ) : (
            <Text style={styles.noCharge}>Sem cobrança nesta viagem</Text>
          )}
          <StatusBadge variant={statusInfo.variant} label={statusInfo.label} />
        </SurfaceRaised>

        <SurfaceRaised style={styles.card}>
          <TripDetailRow
            icon={<Circle size={14} color={tokens.color.map.pickup} fill={tokens.color.map.pickup} />}
            label="Origem"
            value={trip.origin.address}
            testID="trip-detail-origin"
          />
          <View style={styles.divider} />
          <TripDetailRow
            icon={<MapPin size={16} color={tokens.color.map.destination} fill={tokens.color.map.destination} strokeWidth={1.5} />}
            label="Destino"
            value={trip.destination.address}
            testID="trip-detail-destination"
          />
        </SurfaceRaised>

        <SurfaceRaised style={styles.card}>
          {trip.driver ? (
            <>
              <TripDetailRow
                icon={<Car size={18} color={theme.role.textSecondary} strokeWidth={1.75} />}
                label="Motorista e veículo"
                value={vehicleLabel(trip.driver)}
                testID="trip-detail-driver"
              />
              <View style={styles.divider} />
            </>
          ) : null}
          <TripDetailRow
            icon={<Clock size={18} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Distância e duração"
            value={`${formatDistanceM(trip.distanceM)} • ${formatDurationS(trip.durationS)}`}
            testID="trip-detail-duration"
          />
        </SurfaceRaised>

        {fromMock ? (
          <View style={styles.mockRow}>
            <MockBadge label="comprovante de exemplo" testID="trip-detail-mock-badge" />
          </View>
        ) : null}

        <ListRow
          icon={<HelpCircle size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label="Ajuda com esta corrida"
          onPress={() =>
            router.push({ pathname: '/ajuda', params: { tripDestino: trip.destination.label, tripData: formatTripHistoryDate(trip.requestedAt) } })
          }
          testID="trip-detail-help-row"
        />
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.spacing['4'] },
  valueCard: {
    alignItems: 'center',
    gap: theme.spacing['2'],
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderTopColor: theme.role.edgeTop,
    borderColor: theme.role.edgeBottom,
    padding: theme.spacing['5'],
  },
  card: {
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderTopColor: theme.role.edgeTop,
    borderColor: theme.role.edgeBottom,
    padding: theme.spacing['4'],
    gap: theme.spacing['3'],
  },
  divider: { height: 1, backgroundColor: theme.role.border },
  mockRow: { alignItems: 'center' },
  noCharge: { color: theme.role.textSecondary, ...textStyle('medium', 'body') },
});
