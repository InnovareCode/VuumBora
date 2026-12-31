import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Car } from 'lucide-react-native';
import {
  EmptyState,
  ErrorState,
  LinkButton,
  LoadingSkeleton,
  MockBadge,
  FadeIn,
  NetworkBanner,
  PanelGroup,
  PanelScreen,
  PrimaryButton,
  SecondaryButton,
  SegmentedControl,
  textStyle,
  theme,
  useNetworkStatus,
} from '@vuumbora/ui';
import { formatMoneyBRL } from '../../src/utils/money';
import { formatTripHistoryDate } from '../../src/utils/time';
import { TripHistoryCard } from '../../src/components/history/TripHistoryCard';
import { useTripHistory, type TripHistoryPeriodFilter, type TripHistoryDevState } from '../../src/ride/useTripHistory';
import { useDevHistoryListSeed, useDevHistoryListSeedParam } from '../../src/dev/useDevHistoryListSeed';

const FILTERS: readonly { readonly value: TripHistoryPeriodFilter; readonly label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'currentMonth', label: 'Mês atual' },
  { value: 'previous', label: 'Anteriores' },
];

/**
 * P11 — Histórico de viagens (lista), `docs/fichas-de-tela/P11-historico.md`. Fatia C9b: trocou
 * `MOCK_TRIP_HISTORY` (array fixo de 5 viagens) por `passengerRide.port.history()` de verdade
 * (`useTripHistory`, já trocado por modo mock/http na C9) — filtro de período vai para o SERVIDOR
 * (`from`/`to`, ficha §2.1: "não filtra só a página carregada"), não mais um `.filter` local.
 *
 * O mock de corrida começa VAZIO (só enche com corridas feitas NESTA sessão) — o estado vazio não é
 * exceção aqui, é o caso comum em mock; por isso ganhou ícone e descrição (ficha §5), não só um título.
 *
 * `?devEstado=carregando|erro` (só `__DEV__`, removido do bundle de produção) continua forçando os dois
 * estados sem porta real — mesmo padrão de antes, só que agora força DENTRO do hook (`useTripHistory`),
 * que decide ANTES de chamar `history()`.
 */
export default function TripHistoryScreen() {
  const { devEstado } = useLocalSearchParams<{ devEstado?: string }>();
  const online = useNetworkStatus();
  const [filter, setFilter] = useState<TripHistoryPeriodFilter>('all');
  const devState: TripHistoryDevState = __DEV__ && (devEstado === 'carregando' || devEstado === 'erro') ? devEstado : undefined;

  const { status, items, nextCursor, loadingMore, loadMoreError, fromMock, retry, loadMore } = useTripHistory(filter, devState);

  // `?devSeed=1` (achado do dono, 31/12/2026: P11 só tinha sido provada vazia) — semeia 2 viagens no
  // mock e refaz a busca UMA vez quando a semente termina (a 1ª busca do `useTripHistory` já saiu
  // antes da semente acabar, senão a tela ficaria presa em "carregando" esperando o seed).
  const seedActive = useDevHistoryListSeedParam();
  const { done: seedDone } = useDevHistoryListSeed(seedActive);
  const retriedAfterSeedRef = useRef(false);
  useEffect(() => {
    if (seedDone && !retriedAfterSeedRef.current) {
      retriedAfterSeedRef.current = true;
      retry();
    }
  }, [seedDone, retry]);

  const emptyCopy = useMemo(
    () => ({
      currentMonth: { title: 'Nenhuma viagem neste mês', description: 'Veja todas as suas viagens.' },
      previous: { title: 'Nenhuma viagem anterior', description: 'Veja todas as suas viagens.' },
    }),
    [],
  );

  return (
    <PanelScreen
      title="Histórico de viagens"
      onBack={() => router.back()}
      top={
        <>
          <NetworkBanner testID="trip-history-network-banner" />
          <SegmentedControl
            options={FILTERS}
            value={filter}
            onChange={(value) => setFilter(value as TripHistoryPeriodFilter)}
            accessibilityLabel="Filtrar por período"
            testID="trip-history-filter"
          />
        </>
      }
      testID="trip-history-screen"
    >
        {status === 'ready' && fromMock ? <MockBadge label="histórico de exemplo" testID="trip-history-mock-badge" /> : null}

        {status === 'loading' ? (
          <View style={styles.list} testID="trip-history-loading">
            <LoadingSkeleton variant="block" height={64} lines={5} />
          </View>
        ) : status === 'error' ? (
          <ErrorState
            title="Não foi possível carregar suas viagens."
            onRetry={retry}
            retryLabel="Tentar de novo"
            testID="trip-history-error"
          />
        ) : items.length === 0 ? (
          filter === 'all' ? (
            <EmptyState
              title="Nenhuma viagem ainda"
              description="Suas corridas aparecem aqui depois da primeira viagem."
              icon={({ size, color }) => <Car size={size} color={color} strokeWidth={1.75} />}
              action={<PrimaryButton flat label="Pedir uma corrida" onPress={() => router.push('/')} testID="trip-history-empty-cta" />}
              testID="trip-history-empty"
            />
          ) : (
            <EmptyState
              title={emptyCopy[filter].title}
              description={emptyCopy[filter].description}
              action={<SecondaryButton flat label="Ver todas" onPress={() => setFilter('all')} testID="trip-history-empty-filter-cta" />}
              testID="trip-history-empty-filter"
            />
          )
        ) : (
          <FadeIn key={filter} testID="trip-history-list">
            <PanelGroup>
            {items.map((trip) => (
              <TripHistoryCard
                key={trip.tripId}
                destinationLabel={trip.destination.label}
                dateLabel={formatTripHistoryDate(trip.requestedAt)}
                amountLabel={trip.fare ? formatMoneyBRL(trip.fare) : trip.cancellationFee ? formatMoneyBRL(trip.cancellationFee) : '—'}
                status={trip.status === 'completed' ? 'completed' : trip.status === 'cancelled' ? 'cancelled' : 'failed'}
                onPress={() => router.push({ pathname: '/historico-detalhe', params: { id: trip.tripId } })}
                testID={`trip-history-card-${trip.tripId}`}
              />
            ))}
            </PanelGroup>
            {nextCursor !== undefined ? (
              <View style={styles.loadMore} testID="trip-history-load-more">
                {loadMoreError ? (
                  <View style={styles.loadMoreError}>
                    <Text style={styles.loadMoreErrorText}>Não foi possível carregar mais.</Text>
                    <LinkButton label="Tentar de novo" role="button" onPress={loadMore} testID="trip-history-load-more-retry" />
                  </View>
                ) : (
                  <SecondaryButton
                    flat
                    label="Carregar mais"
                    onPress={loadMore}
                    loading={loadingMore}
                    disabled={!online}
                    testID="trip-history-load-more-button"
                  />
                )}
              </View>
            ) : null}
          </FadeIn>
        )}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  list: { gap: theme.spacing['3'] },
  loadMore: { paddingTop: theme.spacing['1'] },
  loadMoreError: { alignItems: 'center', gap: theme.spacing['1'] },
  loadMoreErrorText: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
});
