import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Circle, Clock, MapPin, TriangleAlert } from 'lucide-react-native';
import { ErrorState, ListRow, PanelGroup, PanelScreen, StatusBadge, formatBRL, theme, textStyle, tabularNums } from '@vuumbora/ui';
import { TripPointRow } from '../../src/components/history/TripPointRow';
import {
  findMockTrip,
  formatTripDateLabel,
  formatTripDistanceKm,
  formatTripTimeRange,
  tripCategoryLabel,
  tripPublicCode,
} from '../../src/components/history/tripHistoryMock';

const STATUS_LABEL = { completed: 'Concluída', cancelled: 'Cancelada' } as const;

/**
 * M12 — Detalhe de uma corrida do histórico. `id` vem da lista (`historico.tsx`); abrir a rota
 * direto com um `id` que não existe no mock (ou depois que a lista real existir e a corrida for
 * de OUTRO motorista — A3) cai no mesmo `ErrorState` de "não encontrada", nunca numa tela em
 * branco.
 */
export default function DriverTripHistoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const entry = findMockTrip(id);

  if (!entry) {
    return (
      <PanelScreen title="Corrida" onBack={() => router.back()} testID="historico-detalhe-screen">
        <ErrorState title="Corrida não encontrada" description="Volte para o histórico e escolha uma corrida da lista." testID="historico-detalhe-nao-encontrada" />
      </PanelScreen>
    );
  }

  const dateLabel = formatTripDateLabel(entry.endedAt);
  const routeLabel = `${entry.pickup.neighborhood} → ${entry.destination.neighborhood}`;

  return (
    <PanelScreen title={`Corrida de ${dateLabel}`} support={tripCategoryLabel(entry.categoryId)} onBack={() => router.back()} testID="historico-detalhe-screen">
      <View style={styles.total} testID="historico-detalhe-ganho-card">
        <View style={styles.totalText}>
          <Text style={styles.totalLabel}>Ganho da corrida</Text>
          <Text style={[styles.totalValue, !entry.payout && styles.semGanho]} testID="historico-detalhe-valor">
            {entry.payout ? formatBRL(entry.payout.amountCents / 100) : '—'}
          </Text>
        </View>
        <StatusBadge
          variant={entry.status === 'completed' ? 'success' : 'danger'}
          label={STATUS_LABEL[entry.status === 'cancelled' ? 'cancelled' : 'completed']}
          testID="historico-detalhe-status"
        />
      </View>

      <PanelGroup testID="historico-detalhe-trajeto-card">
        <TripPointRow
          icon={<Circle size={14} color={theme.color.map.pickup} fill={theme.color.map.pickup} />}
          label="Embarque"
          value={entry.pickup.neighborhood}
        />
        <TripPointRow
          icon={<MapPin size={18} color={theme.color.map.destination} strokeWidth={1.75} />}
          label="Destino"
          value={entry.destination.neighborhood}
        />
        <TripPointRow
          icon={<Clock size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label="Horário e distância"
          value={`${formatTripTimeRange(entry)} · ${formatTripDistanceKm(entry.distanceM)}`}
        />
        <ListRow
          bare
          icon={<TriangleAlert size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label="Relatar um problema"
          onPress={() =>
            router.push({
              pathname: '/suporte',
              params: { tripCode: tripPublicCode(entry.tripId), tripRoute: routeLabel, tripDate: dateLabel },
            })
          }
          accessibilityLabel="Relatar um problema com esta corrida"
          testID="historico-detalhe-relatar-problema"
        />
      </PanelGroup>
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  // O selo desce de linha quando valor e selo não cabem juntos, em vez de espremer o valor.
  total: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing['2'], paddingTop: theme.spacing['2'] },
  totalText: { gap: 2 },
  totalLabel: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  totalValue: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), ...tabularNums },
  semGanho: { color: theme.role.textMuted },
});
