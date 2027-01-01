import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { AlertTriangle, Check } from 'lucide-react-native';
import {
  AppShell,
  ErrorState,
  FadeIn,
  ListRow,
  LoadingSkeleton,
  MapFrame,
  MARKER_FIT_MARGIN,
  MockBadge,
  MoneyText,
  NetworkBanner,
  PrimaryButton,
  RouteProgressBar,
  formatBRL,
  tabularNums,
  textStyle,
  theme,
  tokens,
  withAlpha,
} from '@vuumbora/ui';
import type { DriverTripSnapshot } from '@vuumbora/api-client/driver';
import type { TripId } from '@vuumbora/domain';
import { RideRouteMap } from '../../src/components/map/RideRouteMap';
import { getDriverTripPort, getRideMode } from '../../src/ride/driverRideClient';
import { useAutoReturn } from '../../src/utils/useAutoReturn';
import { formatDistanceKm, formatPickupEta } from '../../src/utils/offerFormat';

const MOCK_PICKUP_NEIGHBORHOOD = 'Lagoa Nova';
const MOCK_DESTINATION_NEIGHBORHOOD = 'Tirol';
const MOCK_LONG_PICKUP_NEIGHBORHOOD = 'Parque das Nações, Parnamirim';
const MOCK_LONG_DESTINATION_NEIGHBORHOOD = 'Cidade da Esperança';
const MOCK_ENDED_AT_LABEL = '10:36';
const MOCK_ESTIMATED_PAYOUT_CENTS = 1890;
const MOCK_LONG_ESTIMATED_PAYOUT_CENTS = 123456;
const MOCK_TRIP_DISTANCE_M = 4800;
const MOCK_TRIP_DURATION_S = 14 * 60;
// Mesmo ponto demonstração do resto do app (`driverRideClient.ts`, MOCK_PICKUP/MOCK_DESTINATION) —
// copiado, não inventado: o caminho de exemplo (sem `tripId`, só a ferramenta de tela) não tem
// `trip` nenhum, então não existe coordenada de verdade para o mapa. Reaproveitar o MESMO par que
// toda a demonstração do app já usa evita um ponto novo e sem relação com o resto.
const MOCK_PICKUP_POINT = { latitude: -5.796, longitude: -35.211 };
const MOCK_DESTINATION_POINT = { latitude: -5.805, longitude: -35.205 };
// Mesmo ponto de corte de `MapFrame`/`PanelScreen` (`SHORT_WINDOW_HEIGHT`) — em janela baixa (320x568)
// "Corrida finalizada" em `heading` (28) quebra em duas linhas e empurra o valor para baixo, cortado
// pelo rodapé (achado da conferência, 31/12/2026). Título menor só na janela baixa, igual ao resto do
// app já faz para outros textos.
const SHORT_WINDOW_HEIGHT = 700;
const AUTO_RETURN_S = 10;

type DevState = 'carregando' | 'valor-pendente' | 'erro' | 'sem-rede' | 'texto-longo';

function isDevState(value: string | undefined): value is DevState {
  return value === 'carregando' || value === 'valor-pendente' || value === 'erro' || value === 'sem-rede' || value === 'texto-longo';
}

/**
 * M10 — Corrida finalizada (resumo do motorista), à parte da rota `/corrida` (PP-10 só junta
 * M07/M08/M09) sobre `docs/fichas-de-tela/M10-corrida-finalizada.md`. Chega aqui por
 * `router.replace('/finalizada')` vindo do diálogo de finalizar da M09 (`corrida.tsx`).
 *
 * **"Ganho estimado" até o S5** (D-23/decisão 7 em aberto): nenhuma linha de "Taxa da
 * plataforma"/"Você recebe" — a ficha PROÍBE detalhar enquanto a decisão 7 não existir (D-38).
 * **Nenhum prazo de repasse** em texto nenhum (G-26). PP-13 (decidido): o motorista continua
 * ONLINE depois de finalizar — "Voltar ao painel" não chama nenhum endpoint para ficar offline.
 *
 * Composição igual a "a caminho"/"em corrida" (`corrida.tsx`, já aprovada, docs/visual-seis-regras.md):
 * mapa de verdade no topo com os pontos que a tela já tem (passageiro + bandeira do destino) e painel
 * embaixo na altura do conteúdo — corrige a reprovação da conferência em 31/12/2026 ("centralizar o bloco só
 * mudou o vazio de lugar": o vazio era a ausência do mapa, não a posição do conteúdo).
 */
export default function RideCompletedScreen() {
  const { devEstado, tripId } = useLocalSearchParams<{ devEstado?: string; tripId?: string }>();
  const forcedState = __DEV__ && isDevState(devEstado) ? devEstado : undefined;
  const isMock = getRideMode() === 'mock';
  const [trip, setTrip] = useState<DriverTripSnapshot | null>(null);
  const [failed, setFailed] = useState(forcedState === 'erro');
  const [attempt, setAttempt] = useState(0);
  const [panelHeight, setPanelHeight] = useState(0);
  const { height: windowHeight } = useWindowDimensions();
  const compactTitle = windowHeight < SHORT_WINDOW_HEIGHT;

  // O resumo é o que o SERVIDOR gravou desta corrida. No simulado, sem `tripId` (ferramenta de tela), valem os exemplos.
  const needsServer = !isMock && forcedState === undefined;
  useEffect(() => {
    if (!needsServer) return undefined;
    if (tripId === undefined) {
      router.dismissTo('/');
      return undefined;
    }
    let active = true;
    void getDriverTripPort()
      .status(tripId as TripId)
      .then((result) => {
        if (!active) return;
        if (result.ok) setTrip(result.data);
        else setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [needsServer, tripId, attempt]);

  function handleRetry() {
    setFailed(false);
    setAttempt((count) => count + 1);
  }

  const erro = failed;
  const loading = forcedState === 'carregando' || (needsServer && trip === null && !erro);
  const valuePending = forcedState === 'valor-pendente';
  const textoLongo = forcedState === 'texto-longo';

  const pickupLabel = trip ? (trip.pickup.neighborhood ?? trip.pickup.label) : textoLongo ? MOCK_LONG_PICKUP_NEIGHBORHOOD : MOCK_PICKUP_NEIGHBORHOOD;
  const destinationLabel = trip
    ? (trip.destination.neighborhood ?? trip.destination.label)
    : textoLongo
      ? MOCK_LONG_DESTINATION_NEIGHBORHOOD
      : MOCK_DESTINATION_NEIGHBORHOOD;
  const estimatedPayoutCents = trip ? trip.estimatedPayout.amountCents : textoLongo ? MOCK_LONG_ESTIMATED_PAYOUT_CENTS : MOCK_ESTIMATED_PAYOUT_CENTS;
  const showExamples = isMock || forcedState !== undefined;
  const pickupPoint = trip ? trip.pickup.point : MOCK_PICKUP_POINT;
  const destinationPoint = trip ? trip.destination.point : MOCK_DESTINATION_POINT;
  const mapLabel = `Mapa da corrida: ${pickupLabel} até ${destinationLabel}`;
  // Sem isto o enquadramento usava a folga fixa de 56 (não a altura REAL do painel) — o ponto do
  // destino nascia atrás do painel, sem aparecer (achado da conferência, 31/12/2026, mesma causa do modo
  // navegação). Sem `topContent` aqui, só a folga de cima do próprio ícone (`MARKER_FIT_MARGIN.top`).
  const fitPadding = {
    top: MARKER_FIT_MARGIN.top,
    bottom: panelHeight + MARKER_FIT_MARGIN.bottom,
    left: MARKER_FIT_MARGIN.left,
    right: MARKER_FIT_MARGIN.right,
  };

  const backToPanel = () => router.dismissTo('/');
  const returnIn = useAutoReturn(!loading && forcedState === undefined, AUTO_RETURN_S, backToPanel);

  function handleReportProblem() {
    router.push('/suporte'); // sem código de corrida: o servidor ainda não tem um código público para citar
  }

  return (
    <AppShell padded={false} testID="finalizada-screen">
      <MapFrame
        mapAccessibilityLabel={mapLabel}
        mapBackground={
          <RideRouteMap
            points={[
              { id: 'pickup', coordinate: pickupPoint, color: tokens.color.map.pickup, kind: 'passenger' },
              { id: 'destination', coordinate: destinationPoint, color: tokens.color.map.destination, kind: 'destination' },
            ]}
            accessibilityLabel={mapLabel}
            attributionOffsetBottom={panelHeight + 8}
            fitPadding={fitPadding}
            testID="finalizada-mapa-mapbox"
          />
        }
        onPanelHeightChange={setPanelHeight}
        phaseKey="finalizada"
        footer={
          // PP-13: continua online — nenhuma chamada aqui, só navegação.
          // Sem toque, volta sozinha: parado aqui, o motorista ficaria sem ver o painel (pedido do dono, 01/01/2027).
          <PrimaryButton
            flat
            label={returnIn === null ? 'Voltar ao painel' : `Voltar ao painel (${returnIn}s)`}
            accessibilityLabel="Voltar ao painel"
            onPress={backToPanel}
            testID="back-to-panel-button"
          />
        }
        testID="finalizada-frame"
      >
        <NetworkBanner testID="finalizada-network-banner" />

        <View style={styles.titleRow}>
          <FadeIn>
            <View style={styles.successBadge} accessibilityElementsHidden importantForAccessibility="no">
              <Check size={22} color={theme.role.success} strokeWidth={2} />
            </View>
          </FadeIn>
          <View style={styles.titleText}>
            <Text style={[styles.title, compactTitle && styles.titleCompact]} accessibilityRole="header">
              Corrida finalizada
            </Text>
            {loading ? null : (
              <Text style={styles.support}>
                {erro && !showExamples ? 'O servidor registrou o fim da corrida.' : `${pickupLabel} → ${destinationLabel}${showExamples ? ` · ${MOCK_ENDED_AT_LABEL}` : ''}`}
              </Text>
            )}
          </View>
        </View>

        {loading ? (
          <View style={styles.value} testID="finalizada-carregando">
            <LoadingSkeleton variant="line" width={120} />
            <LoadingSkeleton variant="line" width={160} />
          </View>
        ) : erro ? (
          <ErrorState
            title="Não foi possível carregar o resumo agora."
            onRetry={handleRetry}
            retryLabel="Tentar de novo"
            testID="finalizada-erro"
          />
        ) : (
          <FadeIn style={styles.value} testID="finalizada-cartao-valor">
            {valuePending ? (
              <>
                <Text style={styles.valueLabel}>Ganho estimado</Text>
                <LoadingSkeleton variant="line" width={120} />
                <Text style={styles.valueLabel}>O valor aparece no histórico em instantes.</Text>
              </>
            ) : (
              // O número que manda na tela (docs/visual-seis-regras.md §1, "Finalizada → ganho da corrida") —
              // era `Text` em `display` (34, fora da escala). `HeroMetric` documenta "em dinheiro, use
              // `MoneyText` hero" — e resolve sozinho o mesmo achado do item 3 da oferta: valor alto
              // ("R$ 1.234,56") quebra linha em 48px num telão de 320px; cai pra `heading` (28) só quando
              // o texto formatado não cabe numa linha.
              <MoneyText
                estimated
                label="Ganho estimado"
                value={estimatedPayoutCents / 100}
                size={formatBRL(estimatedPayoutCents / 100).length > 9 ? 'heading' : 'hero'}
                testID="finalizada-valor"
              />
            )}
          </FadeIn>
        )}

        {/* O trajeto some nada que não exista: a corrida TERMINOU, então `progress={1}` é um fato
            (chegou no destino), não um dado inventado — mesmo componente/ícones de `corrida.tsx`.
            Distância/duração continuam só em `showExamples` (mock/dev): o contrato real
            (`DriverTripSnapshot`) ainda não os tem (decisão 15 em aberto). */}
        {!loading && !erro && !valuePending ? (
          <View style={styles.trajeto} testID="finalizada-trajeto">
            <RouteProgressBar originLabel={pickupLabel} originKind="passenger" destinationLabel={destinationLabel} destinationKind="destination" progress={1} />
            {showExamples ? (
              <Text style={styles.detailText}>
                {formatDistanceKm(MOCK_TRIP_DISTANCE_M)} · {formatPickupEta(MOCK_TRIP_DURATION_S)} · VuumBora
              </Text>
            ) : null}
          </View>
        ) : null}

        {showExamples && !loading && !erro ? <MockBadge label="valor de demonstração" testID="finalizada-mock-badge" /> : null}

        {!loading && !erro ? (
          <ListRow
            bare
            icon={<AlertTriangle size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Relatar um problema"
            onPress={handleReportProblem}
            testID="finalizada-relatar-problema"
          />
        ) : null}
      </MapFrame>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  titleText: { flex: 1, gap: 2 },
  title: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), letterSpacing: -0.4 },
  titleCompact: { ...textStyle('bold', 'body'), letterSpacing: -0.2 },
  support: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  successBadge: {
    width: theme.layout.touchTarget,
    height: theme.layout.touchTarget,
    borderRadius: theme.layout.touchTarget / 2,
    backgroundColor: withAlpha(theme.role.success, 0.14),
    alignItems: 'center',
    justifyContent: 'center',
  },
  value: { gap: theme.spacing['1'], paddingTop: theme.spacing['2'] },
  valueLabel: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  trajeto: { gap: theme.spacing['2'], marginTop: theme.spacing['4'] },
  detailText: { color: theme.role.textSecondary, ...textStyle('regular', 'body'), ...tabularNums },
});
