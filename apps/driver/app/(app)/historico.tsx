import { useMemo, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Car } from 'lucide-react-native';
import {
  BottomTabBar,
  EmptyState,
  ErrorState,
  FadeIn,
  LinkButton,
  LoadingSkeleton,
  MockBadge,
  NetworkBanner,
  PanelGroup,
  PanelScreen,
  SecondaryButton,
  SectionHeader,
  SegmentedControl,
  formatBRL,
  textStyle,
  theme,
  useNetworkStatus,
} from '@vuumbora/ui';
import { buildDriverTabs } from '../../src/navigation/driverTabs';
import { DriverTripRow } from '../../src/components/history/DriverTripRow';
import { formatTripRoute, formatTripTime, groupTripsByDay, type TripHistoryPeriod } from '../../src/components/history/tripHistoryFormat';
import { useDriverTripHistory } from '../../src/ride/useDriverTripHistory';

const COMPACT_WIDTH_BREAKPOINT = 375;

const PERIOD_OPTIONS: readonly { readonly value: TripHistoryPeriod; readonly label: string; readonly compactLabel: string }[] = [
  { value: 'hoje', label: 'Hoje', compactLabel: 'Hoje' },
  { value: 'semana', label: 'Semana', compactLabel: '7 dias' },
  { value: 'mes', label: 'Mês', compactLabel: 'Mês' },
  { value: 'todos', label: 'Todos', compactLabel: 'Tudo' },
];

const EMPTY_PERIOD_LABEL: Record<TripHistoryPeriod, string> = {
  hoje: 'Nenhuma corrida hoje',
  semana: 'Nenhuma corrida nesta semana',
  mes: 'Nenhuma corrida neste mês',
  todos: 'Nenhuma corrida ainda',
};

/**
 * Só de PROVA/QA (`__DEV__`, removido do bundle de produção pelo Metro — mesmo padrão de
 * `?devCenario=` da M05): força um dos estados da ficha §5 sem precisar de
 * rede. Nunca alcançável em produção.
 */
type DevState = 'carregando' | 'vazio' | 'vazio-periodo' | 'sem-aprovacao' | 'erro';

function isDevState(value: string | undefined): value is DevState {
  return value === 'carregando' || value === 'vazio' || value === 'vazio-periodo' || value === 'sem-aprovacao' || value === 'erro';
}

/**
 * M12 — Histórico de corridas (motorista), onda 5 do padrão premium, sobre
 * `docs/fichas-de-tela/M12-historico-de-corridas.md`. A lista vem de `useDriverTripHistory`: no modo
 * servidor, `GET /v1/driver/trips` por página e por período; no simulado, corridas de exemplo com selo.
 *
 * Barra de abas: `buildDriverTabs` (ver `src/navigation/driverTabs.tsx`) — real navegação,
 * `router.replace`, mesma lista de itens que `index.tsx`/`perfil.tsx`.
 */
export default function DriverTripHistoryScreen() {
  const { width } = useWindowDimensions();
  const compact = width < COMPACT_WIDTH_BREAKPOINT;
  const { devEstado } = useLocalSearchParams<{ devEstado?: string }>();
  const forcedState = __DEV__ && isDevState(devEstado) ? devEstado : undefined;

  const [period, setPeriod] = useState<TripHistoryPeriod>('todos');
  const [forcedErrorGone, setForcedErrorGone] = useState(false);
  const online = useNetworkStatus();
  const history = useDriverTripHistory(period);

  const approved = forcedState !== 'sem-aprovacao';
  const loading = forcedState === 'carregando' || history.status === 'loading';
  const erro = (forcedState === 'erro' && !forcedErrorGone) || history.status === 'error';
  const forcedEmpty = forcedState === 'vazio' || forcedState === 'vazio-periodo';
  const groups = useMemo(() => (forcedEmpty ? [] : groupTripsByDay(history.items)), [history.items, forcedEmpty]);

  const tabs = buildDriverTabs('historico');

  return (
    <PanelScreen
      title="Histórico de corridas"
      top={
        <>
          <NetworkBanner testID="historico-network-banner" />
          <SegmentedControl
            options={PERIOD_OPTIONS.map((option) => ({ value: option.value, label: compact ? option.compactLabel : option.label }))}
            value={period}
            onChange={(value) => setPeriod(value as TripHistoryPeriod)}
            accessibilityLabel="Filtrar histórico por período"
            testID="historico-period-filter"
          />
        </>
      }
      tabBar={<BottomTabBar flat items={tabs} activeKey="historico" testID="driver-tab-bar" />}
      testID="historico-screen"
    >
        {erro ? (
          <ErrorState
            title="Não foi possível carregar suas corridas."
            onRetry={() => {
              setForcedErrorGone(true);
              history.retry();
            }}
            retryLabel="Tentar de novo"
            testID="historico-error"
          />
        ) : loading ? (
          <View style={styles.loading} testID="historico-loading">
            <LoadingSkeleton variant="line" width={120} />
            <LoadingSkeleton variant="block" height={64} />
            <LoadingSkeleton variant="block" height={64} />
            <LoadingSkeleton variant="block" height={64} />
          </View>
        ) : !approved ? (
          <EmptyState
            icon={({ size, color }) => <Car size={size} color={color} strokeWidth={1.75} />}
            title="Nenhuma corrida ainda"
            description="Suas corridas aparecem aqui depois que o seu cadastro de motorista for aprovado."
            testID="historico-sem-aprovacao"
          />
        ) : groups.length === 0 ? (
          <EmptyState
            icon={({ size, color }) => <Car size={size} color={color} strokeWidth={1.75} />}
            title={EMPTY_PERIOD_LABEL[period]}
            description={period === 'todos' ? 'Suas corridas aparecem aqui depois da primeira.' : 'Veja todas as suas corridas.'}
            {...(period !== 'todos'
              ? { action: <SecondaryButton flat label="Ver todas" onPress={() => setPeriod('todos')} testID="historico-ver-todas" /> }
              : {})}
            testID="historico-vazio"
          />
        ) : (
          <FadeIn key={period} style={styles.groups}>
            {groups.map((group) => (
              <View key={group.key} style={styles.group}>
                <SectionHeader title={`${group.label} · ${group.entries.length} corrida${group.entries.length > 1 ? 's' : ''}`} />
                <PanelGroup>
                  {group.entries.map((entry) => (
                    <DriverTripRow
                      key={entry.tripId}
                      timeLabel={formatTripTime(entry.endedAt)}
                      routeLabel={formatTripRoute(entry)}
                      amountLabel={entry.payout ? formatBRL(entry.payout.amountCents / 100) : '—'}
                      onPress={() => router.push({ pathname: '/historico-detalhe', params: { id: entry.tripId } })}
                      accessibilityLabel={`${formatTripTime(entry.endedAt)}, de ${formatTripRoute(entry)}, ${
                        entry.payout ? formatBRL(entry.payout.amountCents / 100) : 'sem ganho'
                      }. Abre os detalhes`}
                      testID={`historico-row-${entry.tripId}`}
                    />
                  ))}
                </PanelGroup>
              </View>
            ))}
            {history.loadMoreFailed ? (
              <View style={styles.loadMoreError}>
                <Text style={styles.loadMoreErrorText}>Não foi possível carregar mais.</Text>
                <LinkButton label="Tentar de novo" role="button" onPress={history.loadMore} testID="historico-carregar-mais-de-novo" />
              </View>
            ) : history.nextCursor !== undefined ? (
              <SecondaryButton
                flat
                label="Carregar mais"
                onPress={history.loadMore}
                loading={history.loadingMore}
                disabled={!online}
                testID="historico-carregar-mais"
              />
            ) : null}
          </FadeIn>
        )}

        {approved && !loading && !erro && history.fromMock ? <MockBadge label="corridas de exemplo" testID="historico-mock-badge" /> : null}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  loading: { gap: theme.spacing['3'] },
  groups: { gap: theme.spacing['5'] },
  group: { gap: theme.spacing['2'] },
  loadMoreError: { alignItems: 'center', gap: theme.spacing['1'] },
  loadMoreErrorText: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
});
