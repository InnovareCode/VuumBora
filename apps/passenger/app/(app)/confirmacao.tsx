import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Car, ChevronLeft, CreditCard, MapPinned } from 'lucide-react-native';
import { decodePolyline } from '@vuumbora/domain';
import type { ApiError } from '@vuumbora/api-client';
import { canRequestRide } from '@vuumbora/domain/passenger';
import {
  GlassIconButton,
  AppShell,
  InlineAlert,
  LinkButton,
  LoadingSkeleton,
  MapboxAttribution,
  MockBadge,
  MoneyText,
  NetworkBanner,
  PrimaryButton,
  RouteMarkerIcon,
  SectionHeader,
  theme,
  textStyle,
  tokens,
  useNetworkStatus,
  MapFrame,
} from '@vuumbora/ui';
import { RideRouteMap, type RideRouteLinePoint, type RideRoutePoint } from '../../src/components/ride/RideRouteMap';
import { RouteSummaryRow } from '../../src/components/confirmation/RouteSummaryRow';
import { PaymentMethodOption } from '../../src/components/confirmation/PaymentMethodOption';
import { PAYMENT_METHODS } from '../../src/data/paymentMethods';
import { useDevGeoParams } from '../../src/dev/devGeo';
import { useDevRideSeed } from '../../src/dev/useDevRideSeed';
import { passengerRide } from '../../src/ride/passengerRideClient';
import { formatDistanceM, formatDurationS, placePoint } from '../../src/geo/geoFormat';
import { describeGeoProblem, type GeoProblemView } from '../../src/geo/geoProblems';
import { goBackOr } from '../../src/navigation/goBack';
import { useSession } from '../../src/session/SessionProvider';
import { selectedFareQuote, toRideDraft, useRideRequestStore } from '../../src/store/useRideRequestStore';
import { formatClockTime } from '../../src/utils/time';
import { categoryName } from '../../src/utils/rideQuoteFormatting';

/**
 * P06 — Confirmação da corrida (`docs/fichas-de-tela/P06-confirmacao.md`), na MESMA moldura "mapa e
 * painel" da P05/P07-P09 (`docs/layout-mapa-painel.md`, aprovada 30/12/2026, "confirmação segue a
 * mesma moldura para o fluxo não quebrar no meio" — não há prancha própria para esta tela; a
 * disposição segue o mesmo padrão título(28)/apoio(16) das demais). PP-3 (P05+P06 num painel só)
 * continua não adotado: tela separada.
 *
 * Fatia G6:
 * - categoria, preço e rota vêm da cotação ASSINADA escolhida na P05 (nunca de texto local, aceite D2);
 * - o preço é FECHADO na cotação (D-06): rótulo "Preço" e, no rodapé, até quando ele vale (`expiresAt`, 5 min, N9). A
 *   frase "o valor final pode mudar" saiu, como a própria ficha §7 previa para preço fechado;
 * - selo "tarifa de teste" quando a versão da tarifa é de teste (`isTestFare`, N8);
 * - antes de pedir, confere a cotação no servidor (`confirmSelectedQuote` → `getQuote`, a checagem que o
 *   `POST /v1/trips` fará no M5): vencida ou sumida, cota de novo, avisa "O preço foi atualizado" e pede o segundo toque.
 */
export default function ConfirmationScreen() {
  useDevGeoParams('getQuote'); // antes do seed: o cenário de erro vale para a conferência do "Solicitar"
  useDevRideSeed();

  const { signOut } = useSession();
  const online = useNetworkStatus();
  const origin = useRideRequestStore((state) => state.origin);
  const destination = useRideRequestStore((state) => state.destination);
  const categoryId = useRideRequestStore((state) => state.categoryId);
  const paymentMethodId = useRideRequestStore((state) => state.paymentMethodId);
  const fareQuotes = useRideRequestStore((state) => state.fareQuotes);
  const quoteRoute = useRideRequestStore((state) => state.quoteRoute);
  const quoteStatus = useRideRequestStore((state) => state.quoteStatus);
  const quoteError = useRideRequestStore((state) => state.quoteError);
  const priceUpdated = useRideRequestStore((state) => state.priceUpdated);
  const categoryUnavailable = useRideRequestStore((state) => state.categoryUnavailable);
  const categoryInfo = useRideRequestStore((state) => state.categoryInfo);
  const setPaymentMethod = useRideRequestStore((state) => state.setPaymentMethod);
  const confirmSelectedQuote = useRideRequestStore((state) => state.confirmSelectedQuote);
  const acknowledgePriceUpdate = useRideRequestStore((state) => state.acknowledgePriceUpdate);
  const requestRide = useRideRequestStore((state) => state.requestRide);

  const [submitting, setSubmitting] = useState(false);
  const [sendError, setSendError] = useState<ApiError | undefined>(undefined);
  const [panelHeight, setPanelHeight] = useState(0);

  const quote = selectedFareQuote({ fareQuotes, categoryId });
  const quoting = quoteStatus === 'loading';
  const canRequest = canRequestRide(toRideDraft({ origin, destination, categoryId, paymentMethodId })) && quote !== undefined && !quoting;

  const missing: string[] = [];
  if (!origin) missing.push('origem');
  if (!destination) missing.push('destino');
  // Categoria que SUMIU da cotação nova tem aviso próprio (abaixo); não é "falta escolher".
  if (!categoryId && !categoryUnavailable) missing.push('categoria');
  if (!paymentMethodId) missing.push('forma de pagamento');

  const problem: GeoProblemView | undefined = sendError
    ? describeGeoProblem(sendError, 'confirm')
    : quoteStatus === 'error' && quoteError
      ? describeGeoProblem(quoteError, 'quote')
      : undefined;

  async function handleRequest() {
    // Segundo toque durante o envio é ignorado (ficha §5, "Carregando ação").
    if (!canRequest || submitting || !online) return;
    setSubmitting(true);
    setSendError(undefined);
    const outcome = await confirmSelectedQuote();
    if (outcome.status === 'ok') {
      acknowledgePriceUpdate();
      requestRide();
      router.replace('/corrida');
      return;
    }
    setSubmitting(false);
    if (outcome.status === 'error') setSendError(outcome.error);
    // A categoria escolhida sumiu da cotação nova: nada foi trocado; volta à P05, que mostra o aviso, para escolher outra
    // (achado da Íris na G6: antes o app pedia a 1ª categoria da lista, com outro preço).
    if (outcome.status === 'category_unavailable') goBackOr('/categoria');
    // `price_updated`: a store já cotou de novo e marcou o aviso; o próximo toque segue com o preço novo.
  }

  function handleProblemAction() {
    if (!problem) return;
    switch (problem.action) {
      case 'retry':
        setSendError(undefined);
        if (quoteStatus === 'error') useRideRequestStore.getState().refreshQuote();
        return;
      case 'requote':
        setSendError(undefined);
        useRideRequestStore.getState().refreshQuote({ priceUpdated: true });
        return;
      case 'change_route':
        goBackOr('/destino');
        return;
      case 'home':
        router.replace('/');
        return;
      case 'sign_in':
        void signOut();
        return;
    }
  }

  // O leitor de tela ouve o motivo REAL do botão desligado (achado da Íris: com 503 ele dizia "falta escolher a categoria").
  const blockedReason = !online
    ? 'sem conexão'
    : quoting
      ? 'atualizando o preço'
      : problem
        ? problem.title.replace(/\.$/, '').toLowerCase()
        : categoryUnavailable
          ? 'a categoria escolhida não está mais disponível'
          : missing.length > 0
            ? `falta escolher ${missing.join(', ')}`
            : 'escolha uma categoria';
  // M5/C9: só é "demonstração" em modo mock. Em `http` com tarifa de homologação (N8), o selo é
  // "tarifa de teste" — real, mas sem cobrança de verdade; em produção (tarifa real), nenhum selo.
  const selo = passengerRide.mode === 'mock' ? 'corrida de demonstração' : quote?.isTestFare ? 'tarifa de teste' : undefined;

  const originPoint = origin ? placePoint(origin) : undefined;
  const destinationPoint = destination ? placePoint(destination) : undefined;
  const pins: RideRoutePoint[] = [];
  if (originPoint) pins.push({ id: 'origin', coordinate: { latitude: originPoint.lat, longitude: originPoint.lng }, color: tokens.color.map.pickup, kind: 'passenger' });
  if (destinationPoint) {
    pins.push({ id: 'destination', coordinate: { latitude: destinationPoint.lat, longitude: destinationPoint.lng }, color: tokens.color.map.destination, kind: 'destination' });
  }
  const routeLineAll: RideRouteLinePoint[] = quoteRoute?.polyline ? decodePolyline(quoteRoute.polyline) : [];
  const routeLine = routeLineAll.length > 1 ? routeLineAll : undefined;
  const mapAccessibilityLabel = `Mapa. Rota de ${origin?.address ?? 'Origem não definida'} até ${destination?.address ?? 'Destino não definido'}.`;
  // Enquadramento dos pinos (ficha §8: "entre o topo e o painel", longe dele e do topo) — a altura
  // REAL do painel, medida por `MapFrame`, mais a margem dela até a borda (`PANEL_EDGE`=8) e uma
  // folga extra: medido (Playwright, 320×568) que sem essa folga o "i" do Mapbox batia no botão de
  // voltar e um pino encostava no painel (achado do dono, 30/12/2026).
  const fitPadding = {
    top: theme.spacing['10'],
    bottom: panelHeight + theme.spacing['2'] + theme.spacing['10'],
    left: theme.spacing['8'],
    right: theme.spacing['8'],
  };

  return (
    <AppShell padded={false} testID="confirmation-screen">
      <MapFrame
        mapAccessibilityLabel={mapAccessibilityLabel}
        mapBackground={
          <RideRouteMap
            points={pins}
            routeLine={routeLine}
            accessibilityLabel={mapAccessibilityLabel}
            attributionOffsetBottom={panelHeight + 8}
            fitPadding={fitPadding}
            testID="confirmation-map"
          />
        }
        onPanelHeightChange={setPanelHeight}
        topContent={
          <GlassIconButton onPress={() => goBackOr('/categoria')} accessibilityLabel="Voltar para escolher a categoria" testID="confirmation-back-button">
            <ChevronLeft size={22} color={theme.role.textPrimary} strokeWidth={2.25} />
          </GlassIconButton>
        }
        footer={
          <>
            {missing.length > 0 ? (
              <InlineAlert tone="warning" message={`Falta escolher: ${missing.join(', ')}.`} testID="confirmation-missing-alert" />
            ) : null}
            {categoryUnavailable && !quoting ? (
              <View style={styles.problem}>
                <InlineAlert tone="warning" message="Essa categoria não está mais disponível. Escolha outra." announce testID="confirmation-category-unavailable" />
                <LinkButton label="Escolher outra categoria" onPress={() => goBackOr('/categoria')} role="button" align="flex-start" testID="confirmation-choose-category" />
              </View>
            ) : null}
            {priceUpdated && !quoting && quote ? (
              <InlineAlert tone="info" title="O preço foi atualizado." message="Confira o valor novo antes de solicitar." announce testID="confirmation-price-updated" />
            ) : null}
            {problem ? (
              <View style={styles.problem}>
                <InlineAlert tone="danger" title={problem.title} message={problem.description} announce testID={`confirmation-problem-${problem.key}`} />
                <LinkButton label={problem.actionLabel} onPress={handleProblemAction} role="button" align="flex-start" testID="confirmation-problem-action" />
              </View>
            ) : null}
            <PrimaryButton
              flat
              label="Solicitar corrida"
              icon={<Car size={20} color={theme.role.ctaText} strokeWidth={2.25} />}
              onPress={() => void handleRequest()}
              disabled={!canRequest || !online}
              loading={submitting}
              accessibilityLabel={canRequest && online ? 'Solicitar corrida' : `Solicitar corrida, indisponível: ${blockedReason}`}
              testID="request-ride-button"
            />
            <Text style={styles.footerNote} testID="confirmation-footer-note">
              {!online ? 'Sem conexão' : quote ? `Preço fechado: vale até ${formatClockTime(new Date(quote.expiresAt))}.` : ' '}
            </Text>
          </>
        }
        testID="confirmation-frame"
      >
        <NetworkBanner testID="confirmation-network-banner" />

        <View style={styles.titleBlock}>
          {/* "Confirmar corrida" (não "Confirme sua corrida"): em 320px o título de 28 quebrava em
              duas linhas (achado do dono, 31/12/2026) — mais curto, cabe numa linha só. */}
          <Text style={styles.title} accessibilityRole="header">
            Confirmar corrida
          </Text>
          <Text style={styles.support}>Confira antes de solicitar</Text>
        </View>

        {/* Sem cartão aninhado (proposta aprovada 30/12/2026, "tirar o cartão... enxugar, mantendo
            todos os dados") — o painel de vidro já é a superfície; estas linhas vivem direto nele,
            separadas por traços finos, não por outra caixa dentro da caixa. */}
        <View style={styles.routeList}>
          {/* Preço primeiro: em 320x568 ele ficava abaixo da dobra, com o "Solicitar" já à mão. */}
          {quoting ? (
            <View testID="confirmation-quoting" accessibilityLabel="Atualizando o preço">
              <LoadingSkeleton variant="block" height={56} lines={1} />
            </View>
          ) : quote ? (
            <View style={styles.categoryRow}>
              <Car size={24} color={theme.role.textSecondary} strokeWidth={1.75} style={styles.categoryIcon} />
              <View style={styles.categoryTextBlock}>
                <Text style={styles.categoryName}>{categoryName(quote.categorySlug, categoryInfo)}</Text>
                {/* O número que manda na tela (docs/visual-seis-regras.md §1): o preço, em 48 — fechado (D-06). */}
                <MoneyText value={quote.priceCents / 100} label="Preço" size="hero" testID="confirmation-price" />
              </View>
            </View>
          ) : (
            <Text style={styles.helperText}>Nenhuma categoria selecionada. Volte e escolha uma na tela anterior.</Text>
          )}
          <View style={styles.divider} />
          <RouteSummaryRow
            icon={<RouteMarkerIcon kind="passenger" size={18} />}
            label="Origem"
            value={origin?.address ?? 'Não definida'}
            testID="confirmation-origin"
          />
          <View style={styles.divider} />
          <RouteSummaryRow
            icon={<RouteMarkerIcon kind="destination" size={18} />}
            label="Destino"
            value={destination?.address ?? 'Não definido'}
            testID="confirmation-destination"
          />
          {quoteRoute && !quoting ? (
            <View style={styles.routeRow} testID="confirmation-route-summary">
              <MapPinned size={14} color={theme.role.textSecondary} strokeWidth={2} />
              <Text style={styles.routeText}>
                {formatDistanceM(quoteRoute.distanceM)} · cerca de {formatDurationS(quoteRoute.durationS)} de viagem
              </Text>
            </View>
          ) : null}
          <View style={styles.divider} />
          <RouteSummaryRow
            icon={<CreditCard size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Pagamento"
            value={PAYMENT_METHODS.find((m) => m.id === paymentMethodId)?.label ?? 'Não escolhida'}
            testID="confirmation-payment"
          />
        </View>
        {/* Um selo só, embaixo do cartão (ficha §2). Com tarifa de teste, é ELA que precisa ficar clara.
            Sem selo (`undefined`): modo `http` com tarifa real — nada fabricado para sinalizar. */}
        {selo ? <MockBadge label={selo} testID={quote?.isTestFare ? 'confirmation-test-fare-badge' : 'confirmation-mock-badge'} /> : null}

        <View style={styles.section}>
          <SectionHeader title="Forma de pagamento" testID="payment-section-header" />
          <View style={styles.paymentList} accessibilityRole="radiogroup" accessibilityLabel="Forma de pagamento">
            {PAYMENT_METHODS.map((method) => (
              <PaymentMethodOption
                key={method.id}
                label={method.label}
                description={method.description}
                selected={paymentMethodId === method.id}
                onPress={() => setPaymentMethod(method.id)}
                testID={`payment-method-${method.id}`}
              />
            ))}
          </View>
        </View>

        {/* Mapbox exige o logo sempre que a Directions API dele participa do que a tela mostra (preço/rota da
            cotação, `docs/mapbox.md`) — o mapa agora É real e já traz o logo/atribuição por cima dele, mas o
            texto "Directions powered by" segue obrigatório. Fim do conteúdo do painel. */}
        <MapboxAttribution testID="confirmation-mapbox-attribution" />
      </MapFrame>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  titleBlock: { gap: theme.spacing['1'] },
  title: { color: theme.role.textPrimary, ...textStyle('bold', 'heading') },
  support: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  routeList: { gap: theme.spacing['3'] },
  divider: { height: 1, backgroundColor: theme.role.border },
  section: { gap: theme.spacing['2'] },
  routeRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['1'] },
  routeText: { flexShrink: 1, color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  // `flex-start`, não `center`: com o preço em hero (48) o bloco de texto ficou bem mais alto que o
  // ícone (24) — centralizado contra a altura toda, ele flutuava solto na metade do bloco, longe do
  // nome da categoria que ele representa (achado do dono em zoom, 31/12/2026). `marginTop` alinha o
  // topo do ícone com a PRIMEIRA linha de texto (que tem mais altura que o ícone por causa da fonte).
  categoryRow: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing['3'] },
  categoryIcon: { marginTop: 2 },
  categoryTextBlock: { flex: 1 },
  categoryName: { color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  paymentList: { gap: theme.spacing['2'] },
  problem: { gap: theme.spacing['1'] },
  helperText: { color: theme.role.textSecondary, ...textStyle('regular', 'small'), textAlign: 'center' },
  footerNote: { color: theme.role.textMuted, ...textStyle('regular', 'caption'), textAlign: 'center' },
});
