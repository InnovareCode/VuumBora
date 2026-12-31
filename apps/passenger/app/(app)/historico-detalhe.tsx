import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Car, Clock, HelpCircle } from 'lucide-react-native';
import type { PassengerTripHistoryEntry, TripDriverSummary } from '@vuumbora/api-client/passenger';
import {
  ErrorState,
  ListRow,
  LoadingSkeleton,
  MockBadge,
  NetworkBanner,
  PanelGroup,
  PanelScreen,
  RouteMarkerIcon,
  StatusBadge,
  tabularNums,
  theme,
  textStyle,
  type StatusBadgeVariant,
} from '@vuumbora/ui';
import { formatDistanceM, formatDurationS } from '../../src/geo/geoFormat';
import { formatMoneyBRL } from '../../src/utils/money';
import { formatTripHistoryDate } from '../../src/utils/time';
import { TripDetailRow } from '../../src/components/history/TripDetailRow';
import { useDevHistorySeed, useDevSeedParam } from '../../src/dev/useDevHistorySeed';
import { useTripReceipt } from '../../src/ride/useTripReceipt';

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

function NotFoundState() {
  return (
    <ErrorState
      title="Viagem não encontrada"
      description="Essa viagem não existe ou não pertence à sua conta."
      onRetry={() => router.back()}
      retryLabel="Voltar ao histórico"
      testID="trip-detail-not-found"
    />
  );
}

function NotCompletedState() {
  return (
    <ErrorState
      title="Esta corrida ainda está em andamento"
      description="O comprovante fica disponível quando a corrida terminar."
      icon={({ size, color }) => <Clock size={size} color={color} strokeWidth={1.75} />}
      onRetry={() => router.back()}
      retryLabel="Voltar ao histórico"
      testID="trip-detail-not-completed"
    />
  );
}

/**
 * Comprovante de uma viagem do histórico (P11), `docs/fichas-de-tela/P11-historico.md` §2.2. Fatia
 * C9c: trocou o cache em memória da C9b por `passengerRide.port.receipt(tripId)` de verdade — a
 * rota `GET /v1/trips/:id/receipt` chegou ao servidor, então abrir esta tela sem ter passado pela
 * lista antes (link direto, app reiniciado) agora funciona de verdade, não só "viagem não
 * encontrada" por falta de cache.
 *
 * Dois recusos próprios da rota, cada um com a própria tela (nunca um erro genérico): `404`
 * (corrida inexistente OU de outro passageiro — a mesma resposta das duas, de propósito) e `409
 * not_completed` (corrida ainda em andamento). Qualquer outro erro (rede, `503`...) cai no
 * `ErrorState` padrão, com "Tentar de novo".
 *
 * **Forma de pagamento saiu daqui** (estava na ficha §2.2 como "decisão 3", ainda pendente): o contrato
 * real (`PassengerTripHistoryEntry`) não tem esse campo — mostrar um texto fixo seria inventar dado que
 * o backend não manda. Pendência para quando a decisão 3 sair e o campo existir de verdade.
 */
export default function TripHistoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  // `?devSeed=1` (SÓ __DEV__): `tools/qualidade-tela` (P11b) não passa pela lista antes de
  // fotografar — sem isto não haveria `id` real de sessão para pedir o comprovante.
  const devSeed = useDevSeedParam();
  const seed = useDevHistorySeed(devSeed);
  const resolvedId = devSeed ? seed.tripId : id;
  const stillSeeding = devSeed && !seed.done;

  const receipt = useTripReceipt(stillSeeding ? undefined : resolvedId);
  const status = stillSeeding ? 'loading' : receipt.status;

  return (
    <PanelScreen
      title="Comprovante"
      onBack={() => router.back()}
      {...(status === 'ready' && receipt.entry ? { support: formatTripHistoryDate(receipt.entry.requestedAt) } : {})}
      testID="trip-detail-screen"
    >
        {/*
         * A sonda de rede (`tools/qualidade-tela`, sem-rede) pegou esta tela em 0 de 4 tamanhos
         * enquanto a lista (P11) avisava em 4 de 4 — falta anterior à C9b/C9c, não introduzida por
         * elas. Mesmo componente e mesma posição da lista, logo abaixo do cabeçalho: sem conexão, o
         * comprovante cai no erro genérico com "Tentar de novo", e sem o aviso a pessoa não tem como
         * saber que o problema é a rede dela, não a corrida.
         */}
        <NetworkBanner testID="trip-detail-network-banner" />

        {status === 'loading' ? (
          <View testID="trip-detail-loading">
            <LoadingSkeleton variant="block" height={96} lines={3} />
          </View>
        ) : status === 'not_found' ? (
          <NotFoundState />
        ) : status === 'not_completed' ? (
          <NotCompletedState />
        ) : status === 'error' ? (
          <ErrorState
            title="Não foi possível carregar o comprovante."
            onRetry={receipt.retry}
            retryLabel="Tentar de novo"
            testID="trip-detail-error"
          />
        ) : receipt.entry ? (
          <TripReceiptCard entry={receipt.entry} fromMock={receipt.fromMock} />
        ) : null}
    </PanelScreen>
  );
}

function TripReceiptCard({ entry: trip, fromMock }: { readonly entry: PassengerTripHistoryEntry; readonly fromMock: boolean }) {
  const statusInfo = STATUS[cardStatus(trip.status)];
  const amount = trip.fare ?? trip.cancellationFee;

  return (
    <>
      <View style={styles.total} testID="trip-detail-value-card">
        <View style={styles.totalText}>
          <Text style={styles.totalLabel}>Valor total</Text>
          <Text style={styles.totalValue} testID="trip-detail-total">
            {amount ? formatMoneyBRL(amount) : 'Sem cobrança'}
          </Text>
        </View>
        <StatusBadge variant={statusInfo.variant} label={statusInfo.label} />
      </View>

      <PanelGroup>
        <TripDetailRow
          icon={<RouteMarkerIcon kind="passenger" size={18} />}
          label="Origem"
          value={trip.origin.address}
          testID="trip-detail-origin"
        />
        <TripDetailRow
          icon={<RouteMarkerIcon kind="destination" size={18} />}
          label="Destino"
          value={trip.destination.address}
          testID="trip-detail-destination"
        />
        {trip.driver ? (
          <TripDetailRow
            icon={<Car size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Motorista e veículo"
            value={vehicleLabel(trip.driver)}
            testID="trip-detail-driver"
          />
        ) : null}
        <TripDetailRow
          icon={<Clock size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label="Distância e duração"
          value={`${formatDistanceM(trip.distanceM)} • ${formatDurationS(trip.durationS)}`}
          testID="trip-detail-duration"
        />
        <ListRow
          bare
          icon={<HelpCircle size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label="Ajuda com esta corrida"
          onPress={() =>
            router.push({ pathname: '/ajuda', params: { tripDestino: trip.destination.label, tripData: formatTripHistoryDate(trip.requestedAt) } })
          }
          testID="trip-detail-help-row"
        />
      </PanelGroup>

      {fromMock ? (
        <View style={styles.mockRow}>
          <MockBadge label="comprovante de exemplo" testID="trip-detail-mock-badge" />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  // O selo desce para a linha de baixo quando valor e selo não cabem juntos, em vez de espremer o valor.
  total: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing['2'], paddingTop: theme.spacing['2'] },
  totalText: { gap: 2 },
  totalLabel: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  // O número que manda na tela (docs/visual-seis-regras.md §1): o valor da corrida, em 48.
  totalValue: { color: theme.role.textPrimary, ...textStyle('bold', 'hero'), ...tabularNums },
  mockRow: { flexDirection: 'row' },
});
