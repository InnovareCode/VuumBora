import { useState } from 'react';
import { router } from 'expo-router';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ArrowRight, ChevronLeft, CreditCard, MapPinned } from 'lucide-react-native';
import { isQuoteExpired } from '@vuumbora/domain';
import {
  GlassIconButton,
  AppShell,
  InlineAlert,
  ListRow,
  LoadingSkeleton,
  MapboxAttribution,
  MARKER_FIT_MARGIN,
  MockBadge,
  MoneyText,
  NetworkBanner,
  PrimaryButton,
  RouteMarkerIcon,
  SectionHeader,
  VehicleIllustration,
  theme,
  textStyle,
  tokens,
  useNetworkStatus,
  MapFrame,
  useLargeText,
} from '@vuumbora/ui';
import { RideRouteMap, type RideRouteLinePoint, type RideRoutePoint } from '../../src/components/ride/RideRouteMap';
import { RideCategoryCard } from '../../src/components/categoria/RideCategoryCard';
import { categoryVisual } from '../../src/components/categoria/categoryVisuals';
import { PaymentMethodOption } from '../../src/components/confirmation/PaymentMethodOption';
import { PAYMENT_METHODS } from '../../src/data/paymentMethods';
import { passengerRide } from '../../src/ride/passengerRideClient';
import { useDevGeoParams } from '../../src/dev/devGeo';
import { useDevRideSeed } from '../../src/dev/useDevRideSeed';
import { decodePolyline } from '@vuumbora/domain';
import { describeRouteForReader, formatDistanceM, formatDurationS, placePoint } from '../../src/geo/geoFormat';
import { useNearbyDrivers } from '../../src/geo/useNearbyDrivers';
import { describeGeoProblem } from '../../src/geo/geoProblems';
import { goBackOr } from '../../src/navigation/goBack';
import { useSession } from '../../src/session/SessionProvider';
import { selectedFareQuote, useRideRequestStore } from '../../src/store/useRideRequestStore';
import { categoryDescription, categoryName, formatQuotePrice } from '../../src/utils/rideQuoteFormatting';

/** Ver comentário de `fitPadding` mais abaixo — ausente em `apps/driver` (só 1 marcador lá). */
const NEARBY_SPREAD_BUFFER = theme.spacing['10'];

/**
 * P05 — Categoria e preço (`docs/fichas-de-tela/P05-categoria-e-orcamento.md`), na moldura "mapa e
 * painel" (`docs/layout-mapa-painel.md`, aprovada pelo dono em 30/12/2026): `MapFrame` substitui o
 * antigo `RouteMapBanner` (mapa fixo em cima + painel colado nas bordas) — voltar e o destino agora
 * vivem num balão só, flutuando no topo sobre o mapa cheio.
 *
 * Fatia G6: tudo o que esta tela mostra de número vem da COTAÇÃO ASSINADA do contrato do M4 (`FareQuotePort`, via store):
 * quais categorias existem para o trajeto, o preço FECHADO de cada uma (D-06; por isso "Preço", não "Preço estimado") e
 * a rota (polilinha desenhada no mapa, distância e tempo). Nome e legenda vêm de `GET /v1/categories`. O "chega em N min"
 * saiu: o contrato do M4 não tem tempo até o embarque (é do despacho, M5).
 *
 * Erros, pelo catálogo `GEO_QUOTE_ERRORS` (`src/geo/geoProblems.ts`): fora da área e trajeto curto levam a trocar o
 * destino; rota/servidor indisponível e limite de tentativas, a tentar de novo; `503 fare_not_configured` é "ainda não
 * operamos" e leva ao início (NÃO "tente de novo"). Preço vencido no "Continuar": cota de novo, avisa "O preço foi
 * atualizado" e pede um segundo toque (ficha §5).
 */
export default function CategoryScreen() {
  useDevGeoParams('createQuotes'); // antes do seed: o cenário de erro precisa valer para a 1ª cotação
  useDevRideSeed();

  const { signOut } = useSession();
  const online = useNetworkStatus();
  // "Certo em qualquer celular" (docs/visual-seis-regras.md): em 320×568 o painel sozinho (preço +
  // carro + categorias + rodapé) passa de 400px — alto demais pra também sobrar área de mapa visível
  // pro enquadramento (câmera não tem como abrir espaço que o painel ocupa). O selo da categoria
  // (carro OU ícone de fallback) é decoração — a categoria já tem nome por extenso ali do lado;
  // sacrificá-lo SÓ na janela curta devolve espaço pro mapa sem perder informação. Tirar os DOIS (não
  // só o carro): achado de medição — o ícone de 56px sozinho cabe ao lado do preço sem o "carro desce
  // de linha" (comentário de `priceRow` mais abaixo) entrar em ação, e aí sobra só 204px pro preço
  // de 48px, estreito demais pra "R$ 20,40" e o número quebra NO MEIO do algarismo.
  const { height: windowHeight } = useWindowDimensions();
  const shortWindow = windowHeight < 700;
  const { large, lines } = useLargeText();
  const origin = useRideRequestStore((state) => state.origin);
  const destination = useRideRequestStore((state) => state.destination);
  const categoryId = useRideRequestStore((state) => state.categoryId);
  const setCategory = useRideRequestStore((state) => state.setCategory);
  const quoteStatus = useRideRequestStore((state) => state.quoteStatus);
  const fareQuotes = useRideRequestStore((state) => state.fareQuotes);
  const quoteRoute = useRideRequestStore((state) => state.quoteRoute);
  const quoteError = useRideRequestStore((state) => state.quoteError);
  const priceUpdated = useRideRequestStore((state) => state.priceUpdated);
  const categoryUnavailable = useRideRequestStore((state) => state.categoryUnavailable);
  const categoryInfo = useRideRequestStore((state) => state.categoryInfo);
  const refreshQuote = useRideRequestStore((state) => state.refreshQuote);
  const acknowledgePriceUpdate = useRideRequestStore((state) => state.acknowledgePriceUpdate);
  const paymentMethodId = useRideRequestStore((state) => state.paymentMethodId);
  const setPaymentMethod = useRideRequestStore((state) => state.setPaymentMethod);

  const [paymentPickerOpen, setPaymentPickerOpen] = useState(false);
  /** Quantas vezes "Continuar" foi tocado sem categoria: cada toque remonta o aviso, e o leitor de tela o anuncia de novo. */
  const [chooseNudges, setChooseNudges] = useState(0);
  const [panelHeight, setPanelHeight] = useState(0);
  const [topHeight, setTopHeight] = useState(0);

  const selectedQuote = selectedFareQuote({ fareQuotes, categoryId });
  const selectedPayment = PAYMENT_METHODS.find((method) => method.id === paymentMethodId);
  const anyTestFare = fareQuotes.some((quote) => quote.isTestFare);
  // Sem categoria escolhida o "Continuar" NÃO desliga: tocar nele explica o que falta (o aviso é anunciado), em vez de um
  // botão morto sem motivo. Desliga só sem rede, cotando, sem cotação ou sem pagamento.
  const canContinue = online && quoteStatus === 'ready' && fareQuotes.length > 0 && selectedPayment !== undefined;
  const showChooseAlert = quoteStatus === 'ready' && !selectedQuote && (categoryUnavailable || chooseNudges > 0);
  const problem = quoteStatus === 'error' ? describeGeoProblem(quoteError ?? { kind: 'network', retryable: true }, 'quote') : undefined;

  const continueBlockedReason = !online
    ? 'sem conexão'
    : quoteStatus === 'loading'
      ? 'calculando o preço'
      : 'escolha a forma de pagamento';

  function handleChangeRoute() {
    goBackOr('/destino');
  }

  function handleProblemAction() {
    if (!problem) return;
    switch (problem.action) {
      case 'retry':
        refreshQuote();
        return;
      case 'requote':
        refreshQuote({ priceUpdated: true });
        return;
      case 'change_route':
        handleChangeRoute();
        return;
      case 'home':
        router.replace('/');
        return;
      case 'sign_in':
        void signOut();
        return;
    }
  }

  /**
   * Sem cotação para mostrar (erro, trajeto não atendido, sem trajeto), a ação que resolve vai para o RODAPÉ no lugar do
   * "Continuar" desabilitado: em 320×568 o painel rola, e a saída ("Voltar ao início", "Trocar destino", "Tentar de
   * novo") ficava abaixo da dobra (G-11), medido na captura da `fare_not_configured`.
   */
  const recovery: { readonly label: string; readonly onPress: () => void; readonly testID: string } | undefined = problem
    ? { label: problem.actionLabel, onPress: handleProblemAction, testID: 'category-problem-action' }
    : quoteStatus === 'idle'
      ? { label: 'Escolher destino', onPress: () => router.push('/destino'), testID: 'pick-destination-button' }
      : quoteStatus === 'ready' && fareQuotes.length === 0
        ? { label: 'Trocar destino', onPress: handleChangeRoute, testID: 'change-destination-button' }
        : undefined;

  function handleContinue() {
    if (!canContinue) return;
    if (!selectedQuote) {
      // NUNCA escolhe por ela (achado da Íris na G6): avisa de novo e espera a escolha.
      setChooseNudges((value) => value + 1);
      return;
    }
    // Regra do domínio (sem rede): preço vencido cota de novo e pede o segundo toque, com o valor novo à vista.
    if (isQuoteExpired(selectedQuote.expiresAt, Date.now())) {
      refreshQuote({ priceUpdated: true });
      return;
    }
    if (priceUpdated) acknowledgePriceUpdate();
    router.push('/confirmacao');
  }

  const originPoint = origin ? placePoint(origin) : undefined;
  const destinationPoint = destination ? placePoint(destination) : undefined;
  const nearby = useNearbyDrivers(origin?.point);
  const pins: RideRoutePoint[] = [...nearby];
  if (originPoint) pins.push({ id: 'origin', coordinate: { latitude: originPoint.lat, longitude: originPoint.lng }, color: tokens.color.map.pickup, kind: 'passenger' });
  if (destinationPoint) {
    pins.push({ id: 'destination', coordinate: { latitude: destinationPoint.lat, longitude: destinationPoint.lng }, color: tokens.color.map.destination, kind: 'destination' });
  }
  const routeDescription = quoteStatus === 'ready' && quoteRoute ? describeRouteForReader(quoteRoute.distanceM, quoteRoute.durationS) : undefined;
  const mapAccessibilityLabel = `Mapa. Rota de ${origin?.address ?? 'Origem não definida'} até ${destination?.address ?? 'Destino não definido'}${routeDescription ? `, ${routeDescription}` : ''}.`;
  const routeLine: readonly RideRouteLinePoint[] | undefined =
    quoteStatus === 'ready' && quoteRoute?.polyline ? decodePolyline(quoteRoute.polyline).filter((_, index, arr) => arr.length > 1) : undefined;
  // Enquadramento dos pinos (ficha §8: "entre o topo e o painel", longe dele e do topo) — altura
  // REAL medida (`onTopHeightChange`/`onPanelHeightChange` do `MapFrame`, não um chute de spacing)
  // mais `MARKER_FIT_MARGIN`: a folga que falta pra conta de altura de CHROME sozinha não cortar o
  // ícone, que se desenha ACIMA/ABAIXO do ponto geográfico (mesmo padrão já usado em
  // `apps/driver/app/(app)/corrida.tsx`). Achado do dono em zoom, 31/12/2026, 320×568: mesmo com o
  // painel/balão medidos, pessoa e carro ainda nasciam atrás do painel.
  //
  // `NEARBY_SPREAD_BUFFER`: diferença real pro `corrida.tsx` do motorista — lá só existe UM
  // marcador (o próprio veículo), com posição EXATA. Aqui `nearby` (`useNearbyDrivers`, `fit:false`
  // de propósito — não pode mandar no zoom) são carros reais a até ~1km da origem, fora da conta de
  // enquadramento. `MARKER_FIT_MARGIN` sozinho não garante espaço pra eles: dá folga pro TAMANHO do
  // desenho, não pro RAIO em que a decoração pode cair. Mais zoom-out (padding extra) encolhe em
  // pixel qualquer distância real, inclusive a desse raio — é a única alavanca disponível sem tirar
  // o `fit:false` deles (decisão de 30/12/2026, carro não pode sacudir o enquadramento).
  const fitPadding = {
    top: topHeight + MARKER_FIT_MARGIN.top,
    bottom: panelHeight + MARKER_FIT_MARGIN.bottom + NEARBY_SPREAD_BUFFER,
    left: MARKER_FIT_MARGIN.left,
    right: MARKER_FIT_MARGIN.right,
  };
  const selectedVisual = selectedQuote ? categoryVisual(selectedQuote.categorySlug) : undefined;

  return (
    <AppShell padded={false} testID="category-screen">
      <MapFrame
        mapAccessibilityLabel={mapAccessibilityLabel}
        mapBackground={
          <RideRouteMap
            points={pins}
            routeLine={routeLine && routeLine.length > 1 ? routeLine : undefined}
            accessibilityLabel={mapAccessibilityLabel}
            attributionOffsetBottom={panelHeight + 8}
            fitPadding={fitPadding}
            testID="category-map"
          />
        }
        onPanelHeightChange={setPanelHeight}
        onTopHeightChange={setTopHeight}
        topContent={
          // Voltar e destino NUM balão só (proposta aprovada 30/12/2026: "destino em pílula no
          // topo, ao lado do voltar") — antes eram 2 elementos separados (botão flutuante + pílula
          // dentro do painel); agora os dois vivem na mesma linha flutuante sobre o mapa.
          <View style={styles.topRow}>
            <GlassIconButton
              onPress={handleChangeRoute}
              accessibilityLabel={`Voltar e editar o trajeto. Destino: ${destination?.address ?? 'não definido'}`}
              testID="category-back-button"
            >
              <ChevronLeft size={22} color={theme.role.textPrimary} strokeWidth={2.25} />
            </GlassIconButton>
            <View style={[styles.destinationPill, shortWindow ? undefined : styles.destinationPillWrap]}>
              {/* Bandeira, não ponto solto (ordem do dono, 31/12/2026: destino é SEMPRE a bandeira
                  — achado dele mesmo na captura, a pílula ainda tinha o pontinho vermelho antigo).
                  3 linhas fora da janela curta (achado da varredura responsiva, 31/12/2026): endereço
                  de verdade corta em 1 linha em TODOS os 7 tamanhos da regra, até no dobrável de 673.
                  Em janela curta (achado do dono, mesma data): o endereço some pra 1 linha de novo —
                  aqui o espaço do topo é mais crítico que o texto inteiro do destino, que também
                  aparece por extenso no cartão "Confirmar corrida" (P06) logo depois.
                  `alignItems:'flex-start'` (`destinationPillWrap`) só entra com múltiplas linhas, pra
                  bandeira acompanhar a 1ª linha, não o centro do bloco. */}
              <View style={styles.destinationPillIcon}>
                <RouteMarkerIcon kind="destination" size={16} />
              </View>
              <Text style={styles.destinationText} numberOfLines={shortWindow ? lines(1) : 3}>
                {destination?.address ?? 'Destino não definido'}
              </Text>
            </View>
          </View>
        }
        footer={
          <>
            {recovery ? (
              <PrimaryButton flat label={recovery.label} onPress={recovery.onPress} testID={recovery.testID} />
            ) : (
              <PrimaryButton
                flat
                label="Continuar"
                icon={<ArrowRight size={20} color={theme.role.ctaText} strokeWidth={2.25} />}
                onPress={handleContinue}
                disabled={!canContinue}
                accessibilityLabel={canContinue ? 'Continuar' : `Continuar, indisponível: ${continueBlockedReason}`}
                testID="continue-to-confirmation-button"
              />
            )}
            {!online ? (
              <Text style={styles.footerNote} testID="category-offline-note">
                Sem conexão
              </Text>
            ) : null}
          </>
        }
        testID="category-frame"
      >
        <NetworkBanner testID="category-network-banner" />

        {/* Preço grande, distância/tempo/pagamento em linha, carro da categoria ESCOLHIDA ao lado
            (proposta aprovada 30/12/2026) — só quando já existe uma categoria escolhida; sem isso,
            cai na hierarquia padrão ("Escolha uma categoria") logo abaixo. */}
        {quoteStatus === 'ready' && selectedQuote ? (
          <View style={styles.priceRow}>
            <View style={styles.priceBlock}>
              {/* O número que manda na tela (docs/visual-seis-regras.md §1): o preço, em 48 — exceto
                  em janela curta (achado do dono, 31/12/2026, 320×568): com as 2 opções de categoria
                  já mostrando nome+preço cada uma, repetir em 48 só pra decidir o carro era luxo que
                  empurrava as próprias opções pra fora da 1ª vista. "Preço grande sem repetir... ou
                  menor" — fica em `heading` (28, ainda um degrau da escala de 4, não hero) e perde a
                  descrição da categoria embaixo dele (também já está no nome do cartão). */}
              <MoneyText
                value={selectedQuote.priceCents / 100}
                label="Preço"
                size={shortWindow ? 'heading' : 'hero'}
                testID="category-selected-price"
              />
              {shortWindow ? null : (
                <Text style={styles.priceCategoryName}>{categoryDescription(selectedQuote.categorySlug, categoryInfo) ?? categoryName(selectedQuote.categorySlug, categoryInfo)}</Text>
              )}
              {quoteRoute ? (
                <View style={styles.metaRow}>
                  <View style={styles.metaItem}>
                    <MapPinned size={14} color={theme.role.textSecondary} strokeWidth={2} />
                    <Text style={styles.metaText}>
                      {formatDistanceM(quoteRoute.distanceM)} · {formatDurationS(quoteRoute.durationS)}
                    </Text>
                  </View>
                  <View style={styles.metaItem}>
                    <CreditCard size={14} color={theme.role.textSecondary} strokeWidth={2} />
                    <Text style={styles.metaText} numberOfLines={lines(1)}>
                      {selectedPayment?.label ?? 'Escolher pagamento'}
                    </Text>
                  </View>
                </View>
              ) : null}
            </View>
            {/* Letra grande: a ilustração cede a largura ao preço, que quebrava no meio ("R$ 11,3 / 3"). */}
            {shortWindow || large ? null : selectedVisual?.vehicleVariant ? (
              <View style={styles.vehicleStage}>
                <VehicleIllustration variant={selectedVisual.vehicleVariant} width={96} style={styles.vehicleImage} />
              </View>
            ) : selectedVisual ? (
              <View style={styles.priceIconBox}>
                <selectedVisual.icon size={24} color={theme.role.textSecondary} strokeWidth={1.75} />
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={styles.titleBlock}>
          <SectionHeader title="Escolha uma categoria" mock={quoteStatus === 'ready' && anyTestFare} mockLabel="tarifa de teste" testID="category-section-header" />
          {quoteStatus === 'ready' && quoteRoute && !selectedQuote ? (
            <View style={styles.routeRow} testID="category-route-summary">
              <MapPinned size={14} color={theme.role.textSecondary} strokeWidth={2} />
              <Text style={styles.routeText}>
                {formatDistanceM(quoteRoute.distanceM)} · cerca de {formatDurationS(quoteRoute.durationS)} de viagem
              </Text>
            </View>
          ) : null}
        </View>

        {showChooseAlert ? (
          <InlineAlert
            key={`escolha-${chooseNudges}`}
            tone="warning"
            message={categoryUnavailable ? 'Essa categoria não está mais disponível. Escolha outra.' : 'Escolha uma categoria para continuar.'}
            announce
            testID={categoryUnavailable ? 'category-unavailable' : 'category-choose-alert'}
          />
        ) : null}

        {priceUpdated && quoteStatus === 'ready' && !categoryUnavailable ? (
          <InlineAlert tone="info" title="O preço foi atualizado." message="Confira o valor novo antes de continuar." announce testID="category-price-updated" />
        ) : null}

        {/* Sem cotação para mostrar, o motivo vem num aviso COMPACTO (não no `EmptyState` de ícone grande): a 320×568 o
            texto do "ainda não operamos" ficava atrás do rodapé em repouso (achado da Íris na G6). A ação fica no rodapé. */}
        {quoteStatus === 'idle' ? (
          // Defensivo: na navegação real esta tela só é alcançada com origem e destino definidos.
          <InlineAlert
            tone="info"
            title="Defina seu trajeto"
            message="Escolha de onde sai e para onde vai para ver as opções de viagem."
            testID="category-idle-state"
          />
        ) : quoteStatus === 'loading' ? (
          <View style={styles.loadingColumn} testID="category-loading-state" accessibilityLabel="Calculando o preço">
            <LoadingSkeleton variant="block" height={66} lines={2} />
          </View>
        ) : problem ? (
          // A ação mora no rodapé (`recovery`), visível sem rolar. "Não operamos" não é falha: tom informativo.
          <InlineAlert
            tone={problem.action === 'home' ? 'info' : problem.action === 'retry' || problem.action === 'requote' ? 'danger' : 'warning'}
            title={problem.title}
            message={problem.description}
            announce
            testID={`category-problem-${problem.key}`}
          />
        ) : fareQuotes.length === 0 ? (
          <InlineAlert
            tone="warning"
            title="Ainda não atendemos este trajeto."
            message="Nenhuma categoria atende esta rota agora. Escolha outro destino."
            testID="category-empty-state"
          />
        ) : (
          // Lado a lado (proposta aprovada 30/12/2026, substitui a linha cheia decidida em
          // 20/11/2026 — a mais nova vale): 2 colunas, nome + preço, sem miniatura.
          <View style={styles.categoryGrid} accessibilityRole="radiogroup" accessibilityLabel="Categoria">
            {fareQuotes.map((quote) => (
              <RideCategoryCard
                key={quote.quoteId}
                name={categoryName(quote.categorySlug, categoryInfo)}
                priceLabel={formatQuotePrice(quote)}
                selected={categoryId === quote.categorySlug}
                onPress={() => setCategory(quote.categorySlug)}
                testID={`ride-category-${quote.categorySlug}`}
              />
            ))}
          </View>
        )}

        {/* Pagamento só quando há o que pagar: sem cotação, ele só empurrava o motivo para baixo do rodapé. */}
        {recovery ? null : (
          <View style={styles.paymentSection}>
            <ListRow
              icon={<CreditCard size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
              label="Pagamento"
              value={selectedPayment?.label ?? 'Escolher forma de pagamento'}
              onPress={() => setPaymentPickerOpen((prev) => !prev)}
              accessibilityLabel={`Pagamento: ${selectedPayment?.label ?? 'nenhuma forma escolhida'}`}
              testID="payment-row"
            />
            {paymentPickerOpen ? (
              <View style={styles.paymentList} accessibilityRole="radiogroup" accessibilityLabel="Forma de pagamento">
                {passengerRide.mode === 'mock' ? <MockBadge label="formas de pagamento fictícias" /> : null}
                {PAYMENT_METHODS.map((method) => (
                  <PaymentMethodOption
                    key={method.id}
                    label={method.label}
                    description={method.description}
                    selected={paymentMethodId === method.id}
                    onPress={() => {
                      setPaymentMethod(method.id);
                      setPaymentPickerOpen(false);
                    }}
                    testID={`payment-method-${method.id}`}
                  />
                ))}
              </View>
            ) : null}
          </View>
        )}

        {/* Mapbox exige o logo sempre que a Directions API dele participa do que a tela mostra (preço/rota da
            cotação, `docs/mapbox.md`) — mesmo sem exibir o mapa deles aqui (agora o mapa É real e já traz o
            próprio logo/atribuição por cima dele — mas o texto "Directions powered by" segue obrigatório,
            exigência do provedor para quem usa a Directions na cotação). Fim do conteúdo do painel. */}
        <MapboxAttribution testID="category-mapbox-attribution" />
      </MapFrame>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  topRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'] },
  destinationPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['2'],
    minHeight: theme.layout.touchTarget,
    borderRadius: theme.radius.xl,
    paddingHorizontal: theme.spacing['3'],
    backgroundColor: tokens.color.overlay.glassOnMap,
    paddingVertical: theme.spacing['2'],
    borderWidth: 1,
    borderColor: theme.role.border,
  },
  destinationText: { flex: 1, color: theme.role.textPrimary, ...textStyle('medium', 'small') },
  // Com o endereço em 2 linhas, a bandeira acompanha a 1ª linha (centralizar no bloco todo ficaria
  // flutuando no meio do texto). `marginTop` pequeno: ícone de 16 contra uma linha de ~18-20 de
  // altura, pra alinhar com o topo do GLIFO (não da caixa de linha, que tem um pouco de leading).
  destinationPillWrap: { alignItems: 'flex-start' },
  destinationPillIcon: { marginTop: 2 },
  // Quebra: com letra de 200% o carro desce para a linha de baixo em vez de espremer o preço.
  priceRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing['3'] },
  priceIconBox: {
    width: 56,
    height: 56,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.role.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // O PNG do carro tem fundo preto opaco: `screen` sobre um fundo da cor do painel apaga o preto sem precisar de imagem nova.
  vehicleStage: { backgroundColor: theme.role.surface, isolation: 'isolate' },
  vehicleImage: { mixBlendMode: 'screen' },
  // flexBasis/minWidth em 190 (não mais 140): o preço virou hero (48, era heading/28 quando os
  // 140 foram medidos) — sem o piso, o flexShrink espremia o "R$ 20,40" até quebrar no meio do
  // número (achado real na captura 320x568). O comentário do priceRow ainda vale: é o carro que
  // desce de linha quando não cabe, nunca o preço que encolhe abaixo do piso.
  priceBlock: { flexGrow: 1, flexShrink: 1, flexBasis: 190, minWidth: 190, gap: theme.spacing['1'] },
  priceCategoryName: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing['4'], marginTop: theme.spacing['1'] },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['1'], maxWidth: '100%' },
  metaText: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  titleBlock: { gap: theme.spacing['2'] },
  routeRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['1'] },
  routeText: { flexShrink: 1, color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing['2'] },
  loadingColumn: { gap: theme.spacing['2'] },
  paymentSection: { gap: theme.spacing['2'] },
  paymentList: { gap: theme.spacing['2'], marginTop: theme.spacing['1'] },
  footerNote: { color: theme.role.textMuted, ...textStyle('regular', 'caption'), textAlign: 'center' },
});
