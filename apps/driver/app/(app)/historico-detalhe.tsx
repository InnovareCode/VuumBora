import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Circle, Clock, MapPin, TriangleAlert } from 'lucide-react-native';
import { ErrorState, ListRow, LoadingSkeleton, MockBadge, PanelGroup, PanelScreen, StatusBadge, formatBRL, theme, textStyle, tabularNums } from '@vuumbora/ui';
import { TripPointRow } from '../../src/components/history/TripPointRow';
import {
  formatTripDateLabel,
  formatTripTimeAndDistance,
  tripCategoryLabel,
  tripPublicCode,
} from '../../src/components/history/tripHistoryFormat';
import { getDriverTripHistoryPort } from '../../src/ride/driverRideClient';
import { findTripInHistory, type TripLookup } from '../../src/ride/tripHistoryLookup';

const STATUS_LABEL = { completed: 'Concluída', cancelled: 'Cancelada' } as const;

/**
 * M12 — Detalhe de uma corrida do histórico. Lê sempre do servidor (`findTripInHistory`): funciona também com a página
 * recarregada, e corrida de OUTRO motorista (A3) nunca aparece no histórico deste, então cai em "não encontrada".
 */
export default function DriverTripHistoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [lookup, setLookup] = useState<TripLookup | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLookup(id ? null : { kind: 'not_found' });
    if (id) {
      void findTripInHistory(getDriverTripHistoryPort(), id).then((result) => {
        if (!cancelled) setLookup(result);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  if (lookup?.kind !== 'found') {
    return (
      <PanelScreen title="Corrida" onBack={() => router.back()} testID="historico-detalhe-screen">
        {lookup === null ? (
          <View style={styles.loading} testID="historico-detalhe-loading">
            <LoadingSkeleton variant="line" width={120} />
            <LoadingSkeleton variant="block" height={64} />
            <LoadingSkeleton variant="block" height={64} />
          </View>
        ) : lookup.kind === 'error' ? (
          <ErrorState
            title="Não foi possível carregar a corrida."
            onRetry={() => setAttempt((value) => value + 1)}
            retryLabel="Tentar de novo"
            testID="historico-detalhe-erro"
          />
        ) : (
          <ErrorState title="Corrida não encontrada" description="Volte para o histórico e escolha uma corrida da lista." testID="historico-detalhe-nao-encontrada" />
        )}
      </PanelScreen>
    );
  }

  const { entry, fromMock } = lookup;
  const dateLabel = formatTripDateLabel(entry.endedAt);
  const routeLabel = `${entry.pickup.neighborhood} → ${entry.destination.neighborhood}`;

  return (
    <PanelScreen title={`Corrida de ${dateLabel}`} support={tripCategoryLabel(entry.categoryId)} onBack={() => router.back()} testID="historico-detalhe-screen">
      <View style={styles.total} testID="historico-detalhe-ganho-card">
        <View style={styles.totalText}>
          <Text style={styles.totalLabel}>Ganho estimado</Text>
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
          label={entry.distanceM > 0 ? 'Horário e distância' : 'Horário'}
          value={formatTripTimeAndDistance(entry)}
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
      {fromMock ? <MockBadge label="corrida de exemplo" testID="historico-detalhe-mock-badge" /> : null}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  loading: { gap: theme.spacing['3'] },
  // O selo desce de linha quando valor e selo não cabem juntos, em vez de espremer o valor.
  total: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing['2'], paddingTop: theme.spacing['2'] },
  totalText: { gap: 2 },
  totalLabel: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  totalValue: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), ...tabularNums },
  semGanho: { color: theme.role.textMuted },
});
