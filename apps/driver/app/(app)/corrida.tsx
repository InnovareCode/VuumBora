import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { BackHandler, Linking, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Check, MapPin, MoreHorizontal, Navigation } from 'lucide-react-native';
import { DESTINATION_PROXIMITY_METERS, PASSENGER_NO_SHOW_WAIT_SECONDS, PICKUP_PROXIMITY_METERS } from '@vuumbora/domain';
import {
  AppShell,
  Avatar,
  CodeInput,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FooterActions,
  InlineAlert,
  LoadingSkeleton,
  MockBadge,
  NetworkBanner,
  PrimaryButton,
  ScreenHeader,
  SecondaryButton,
  SurfaceRaised,
  focusRingStyle,
  tabularNums,
  textStyle,
  theme,
  tokens,
  useKeyboardFocusRing,
  type TextInputHandle,
  useNetworkStatus,
} from '@vuumbora/ui';
import { RideRouteMap } from '../../src/components/map/RideRouteMap';
import { MoreOptionsSheet } from '../../src/components/ride/MoreOptionsSheet';
import { useElapsedSeconds } from '../../src/components/ride/useElapsedSeconds';
import { openEmergencyCall } from '../../src/support/openSupportChannel';
import { openNavigation } from '../../src/navigation/openNavigation';
import { getRideMode, getServerClockOffsetMs } from '../../src/ride/driverRideClient';
import { useDriverPosition } from '../../src/ride/activeRideStore';
import { straightLineMeters, type RidePhase } from '../../src/ride/rideTripModel';
import { useActiveTrip } from '../../src/ride/useActiveTrip';
import { formatDistanceKm, formatElapsedClock, formatPickupDistance, formatPickupEta } from '../../src/utils/offerFormat';

const COMPACT_WIDTH_BREAKPOINT = 375;
/** Código deliberadamente ERRADO (≠ do que `driverRideClient` configura), só para as simulações de dev abaixo. */
const DEV_WRONG_PICKUP_CODE = '1111';

function isPhase(value: string | undefined): value is RidePhase {
  return value === 'en_route' || value === 'arrived' || value === 'in_progress';
}

/** Só no modo simulado: em http a distância vem do GPS e nenhum tempo é inventado. */
const MOCK_PICKUP_ETA_S = 360; // 6 min
const MOCK_PICKUP_DISTANCE_M = 1800; // 1,8 km
const MOCK_TRIP_DURATION_S = 12 * 60;
const MOCK_TRIP_DISTANCE_M = 4800;

/** Pior caso de texto (ficha §5 "texto longo") — endereço com complemento e nome de 20+ caracteres. */
const LONG_PASSENGER_NAME = 'Maria Aparecida dos Santos Costa';
const LONG_PICKUP_ADDRESS = 'Rua Doutor José Gonçalves, 1580, Bloco B, Apto 302';
const LONG_DESTINATION_LABEL = 'Shopping Midway Mall, Av. Bernardo Vieira';

/**
 * M07+M08+M09 — a corrida depois do aceite, numa rota só com estados (PP-10, decidido pelo Atlas
 * em 22/11/2026, `docs/fichas-de-tela/README.md`): `phase` troca a tela sem remontar o mapa nem
 * trocar de rota. M06 (`oferta.tsx`) chega aqui com `router.replace('/corrida')`; ao finalizar
 * (M09 → M10), `router.replace('/finalizada')` — M10 fica À PARTE (PP-10 só junta M07/M08/M09).
 *
 * **Ligada ao servidor:** embarque, destino, nome e fase vêm do snapshot da corrida (`useActiveTrip`, os dois modos);
 * "Cheguei", "Iniciar", "Finalizar" e "Cancelar" só mudam a tela depois da resposta. A distância é em LINHA RETA, medida
 * do GPS do aparelho; sem posição, não aparece número. `?devFase=`/`?devEstado=`/`?devPerto=` (`__DEV__`) continuam
 * forçando os estados para a ferramenta de qualidade-tela, no modo simulado.
 *
 * Mapa real (A6, 03/12/2026, ampliado no bloco 3 do mesmo dia): M07 (`en_route`) e M09
 * (`in_progress`) usam `RideRouteMap` de verdade — a ficha M07 já previa isto ("até o C-12",
 * `docs/fichas-de-tela/M07-a-caminho-do-embarque.md:61`, e o C-12 é exatamente este componente).
 * M08 (`arrived`) continua **sem** mapa de propósito (D-35, ficha M08 §"sem mapa": o motorista está
 * parado no ponto, o mapa não acrescenta nada) — nenhuma tela nova aqui. M06 (`oferta.tsx`) também
 * continua sem mapa (decisão explícita na própria ficha: o ponto da oferta é arredondado demais e
 * induziria o motorista a erro; "o mapa entra na M07, com o endereço exato"). C-02
 * (`BottomSheet` arrastável) também não existe em `packages/ui` ainda: o painel de baixo é um
 * `SurfaceRaised` fixo (sem gesto), mesmo substituto local já usado em `categoria.tsx` do
 * passageiro (`role.surface` + `elevation.3` + `radius.xxl` + `layout.sheetHandle{Width,Height}`).
 */
export default function RideInProgressScreen() {
  const params = useLocalSearchParams<{ devFase?: string; devEstado?: string; devPerto?: string }>();
  const forcedPhase = __DEV__ && isPhase(params.devFase) ? params.devFase : undefined;
  const devEstado = __DEV__ ? params.devEstado : undefined;
  const { width, height } = useWindowDimensions();
  const compact = width < COMPACT_WIDTH_BREAKPOINT;
  const narrowAddress = width < 360;
  const panelPadding = compact ? theme.layout.screenPaddingCompact : theme.layout.screenPadding;
  const online = useNetworkStatus();
  const offline = devEstado === 'sem-rede' || !online;

  const isMock = getRideMode() === 'mock';
  const { trip, phase, end, loadFailed, reload, arrived, start, complete, cancel } = useActiveTrip(forcedPhase);
  const position = useDriverPosition();

  const [moreOptionsVisible, setMoreOptionsVisible] = useState(false);
  const [cancelDialog, setCancelDialog] = useState<'cancel' | 'no_show' | null>(devEstado === 'cancelando' ? 'cancel' : null);
  const [cancelling, setCancelling] = useState(devEstado === 'cancelando');
  const [arrivingLoading, setArrivingLoading] = useState(devEstado === 'chegando');
  const [navError, setNavError] = useState(devEstado === 'sem-app-navegacao');
  const [startLoading, setStartLoading] = useState(devEstado === 'iniciando');
  const [code, setCode] = useState('');
  // M08 (D-12): quem confere o PIN é o servidor (ou o mock) — estes dois só refletem a RESPOSTA do `start`.
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [rateLimited, setRateLimited] = useState(false);
  const [finishDialogVisible, setFinishDialogVisible] = useState(devEstado === 'confirmar' || devEstado === 'confirmar-longe');
  const [finishLoading, setFinishLoading] = useState(devEstado === 'finalizando');
  /** Falha da última ação (chegar, iniciar, finalizar, cancelar) — some ao tentar de novo ou ao mudar de fase. */
  const [actionError, setActionError] = useState<string | null>(null);
  const codeInputRef = useRef<TextInputHandle>(null);
  const handledArrivalRef = useRef<string | null>(null);

  // O instante da chegada é do SERVIDOR, corrigido pelo desvio do relógio: reabrir o app não zera a espera.
  const [mountedAtMs] = useState(() => Date.now());
  const arrivedAtMs =
    devEstado === 'espera-longa'
      ? mountedAtMs - 6 * 60 * 1000
      : trip?.arrivedAt !== undefined
        ? Date.parse(trip.arrivedAt) - getServerClockOffsetMs()
        : mountedAtMs;
  const elapsedSinceArrival = useElapsedSeconds(arrivedAtMs);
  const loading = devEstado === 'carregando' || trip === null;
  const textoLongo = devEstado === 'texto-longo';
  const passengerName = textoLongo ? LONG_PASSENGER_NAME : (trip?.passenger?.firstName ?? 'Passageiro');
  const pickupAddress = textoLongo ? LONG_PICKUP_ADDRESS : (trip?.pickup.address ?? '');
  const pickupNeighborhood = trip?.pickup.neighborhood;
  const pickupFull = pickupNeighborhood ? `${pickupAddress} · ${pickupNeighborhood}` : pickupAddress;
  const destinationLabel = textoLongo ? LONG_DESTINATION_LABEL : (trip?.destination.label ?? '');
  const nearPickupForced = __DEV__ && params.devPerto === '1';
  const pickupDistanceM = nearPickupForced
    ? PICKUP_PROXIMITY_METERS - 50
    : isMock
      ? MOCK_PICKUP_DISTANCE_M
      : trip && position
        ? straightLineMeters(position, trip.pickup.point)
        : null;
  const nearPickup = pickupDistanceM !== null && pickupDistanceM <= PICKUP_PROXIMITY_METERS;
  const showNoShow = devEstado === 'espera-longa' || (trip?.arrivedAt !== undefined && elapsedSinceArrival >= PASSENGER_NO_SHOW_WAIT_SECONDS);
  const destinationDistanceM =
    devEstado === 'confirmar-longe'
      ? DESTINATION_PROXIMITY_METERS + 150
      : trip && position
        ? straightLineMeters(position, trip.destination.point)
        : null;
  // Lista ESTÁVEL enquanto os lugares não mudam: esta tela redesenha a cada segundo e a cada leitura do GPS, e uma lista
  // nova faria o mapa reenquadrar sozinho, desfazendo o arraste do motorista.
  const pickupLat = trip?.pickup.point.latitude;
  const pickupLng = trip?.pickup.point.longitude;
  const destinationLat = trip?.destination.point.latitude;
  const destinationLng = trip?.destination.point.longitude;
  const enRoutePoints = useMemo(
    () =>
      pickupLat !== undefined && pickupLng !== undefined
        ? [{ id: 'pickup', coordinate: { latitude: pickupLat, longitude: pickupLng }, color: tokens.color.map.pickup }]
        : [],
    [pickupLat, pickupLng],
  );
  const inProgressPoints = useMemo(
    () =>
      destinationLat !== undefined && destinationLng !== undefined
        ? [
            ...enRoutePoints,
            { id: 'destination', coordinate: { latitude: destinationLat, longitude: destinationLng }, color: tokens.color.map.destination },
          ]
        : enRoutePoints,
    [enRoutePoints, destinationLat, destinationLng],
  );
  const farFromDestination = destinationDistanceM !== null && destinationDistanceM > DESTINATION_PROXIMITY_METERS;

  // Em corrida, o voltar do Android não leva à Home (que devolveria para cá): a saída é cancelar ou finalizar.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return undefined;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => end === null);
      return () => subscription.remove();
    }, [end]),
  );

  useEffect(() => {
    setActionError(null);
    setCancelDialog((open) => (devEstado === 'cancelando' ? open : null));
  }, [phase, devEstado]);

  const hadTrip = trip !== null;
  const finishedTripId = trip?.tripId;
  useEffect(() => {
    if (end === 'completed' && finishedTripId !== undefined) router.replace({ pathname: '/finalizada', params: { tripId: finishedTripId } });
    else if (end === 'gone' && !hadTrip) router.replace('/'); // chegou aqui sem corrida nenhuma
  }, [end, finishedTripId, hadTrip]);

  function handleMoreOptions() {
    setMoreOptionsVisible(true);
  }

  function handleEmergencyCall() {
    setMoreOptionsVisible(false);
    void openEmergencyCall();
  }

  function handleSupport() {
    setMoreOptionsVisible(false);
router.push('/suporte'); // sem código de corrida: o servidor ainda não tem um código público para citar
  }

  function handleOpenCancelDialog() {
    setMoreOptionsVisible(false);
    setActionError(null);
    setCancelDialog('cancel');
  }

  function handleOpenNoShowDialog() {
    setActionError(null);
    setCancelDialog('no_show');
  }

  async function handleConfirmCancel() {
    if (cancelling || cancelDialog === null) return;
    setCancelling(true);
    const result = await cancel(cancelDialog === 'no_show' ? 'passenger_no_show' : undefined);
    if (result.ok) {
      router.replace('/'); // volta ao painel ONLINE (o motorista não perde o turno)
      return;
    }
    setCancelling(false);
    setCancelDialog(null);
    setActionError(result.error.kind === 'validation' ? 'Ainda não deu 5 minutos de espera. Aguarde mais um pouco.' : actionErrorMessage(result.error.kind));
  }

  async function handleNavigateToPickup() {
    if (devEstado === 'sem-app-navegacao') {
      setNavError(true);
      return;
    }
    if (!trip) return;
    const result = await openNavigation(trip.pickup.point, pickupAddress);
    setNavError(!result.ok);
  }

  async function handleNavigateToDestination() {
    if (!trip) return;
    const result = await openNavigation(trip.destination.point, destinationLabel);
    setNavError(!result.ok);
  }

  async function handleArrived() {
    if (arrivingLoading || offline) return;
    setActionError(null);
    setArrivingLoading(true);
    const result = await arrived();
    setArrivingLoading(false);
    if (!result.ok) setActionError(actionErrorMessage(result.error.kind));
  }

  /** M08 (D-12). `409`/`404` já releram a corrida em `useActiveTrip`: a fase mostrada passa a ser a do servidor. */
  async function attemptStart(pickupCode: string): Promise<void> {
    setActionError(null);
    setStartLoading(true);
    const result = await start(pickupCode);
    setStartLoading(false);
    if (result.ok) {
      setCodeError(undefined);
      return;
    }
    if (result.error.kind === 'rate_limited') {
      setCodeError(undefined); // o aviso de bloqueio substitui o do campo, não soma a ele
      setRateLimited(true);
      return;
    }
    if (result.error.kind === 'validation') {
      // Copy da FICHA (M08 §7), não a mensagem literal do servidor.
      setCodeError('Código incorreto. Confira com o passageiro.');
      setCode('');
      codeInputRef.current?.focus();
      return;
    }
    setActionError(actionErrorMessage(result.error.kind));
  }

  function handleStart() {
    if (startLoading || rateLimited || code.length < 4 || offline) return;
    void attemptStart(code);
  }

  // Só em DEV: `?devEstado=codigo-errado`/`bloqueado` fazem as tentativas erradas de verdade no mock, para fotografar
  // sem digitar. A guarda é por CHAVE (fase + devEstado): a ferramenta troca o `devEstado` sem remontar a tela.
  useEffect(() => {
    const key = `${phase}:${devEstado ?? ''}`;
    if (phase !== 'arrived' || handledArrivalRef.current === key) return;
    handledArrivalRef.current = key;
    const attempts = devEstado === 'codigo-errado' ? 1 : devEstado === 'bloqueado' ? 6 : 0; // teto do mock: 5
    void (async () => {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        // eslint-disable-next-line no-await-in-loop -- sequencial de propósito: cada tentativa depende do contador da anterior.
        await attemptStart(DEV_WRONG_PICKUP_CODE);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `attemptStart` fecha sobre estado que muda a cada chamada; só `phase`/`devEstado` decidem se o efeito roda.
  }, [phase, devEstado]);

  async function handleConfirmFinish() {
    if (finishLoading) return;
    setActionError(null);
    setFinishLoading(true);
    const result = await complete(); // em sucesso, `end` vira 'completed' e o efeito acima leva ao resumo
    if (result.ok) return;
    setFinishLoading(false);
    setFinishDialogVisible(false);
    setActionError(actionErrorMessage(result.error.kind));
  }

  function handleOpenSettings() {
    try {
      void Linking.openSettings?.();
    } catch {
      // nativo sem suporte, ou web (sem ajustes de SO) — nada a fazer.
    }
  }

  const forcedCancelled = devEstado === 'passageiro-cancelou' && phase !== 'in_progress';

  if (forcedCancelled || end === 'cancelled' || (end === 'gone' && hadTrip)) {
    const title = forcedCancelled
      ? 'O passageiro cancelou a corrida.'
      : end === 'cancelled'
        ? 'A corrida foi cancelada.'
        : 'Esta corrida não está mais com você.';
    return (
      <AppShell scroll glow testID="corrida-screen">
        <View style={styles.content}>
          <EmptyState
            title={title}
            action={<PrimaryButton label="Voltar ao painel" onPress={() => router.replace('/')} testID="back-to-panel-button" />}
            testID="corrida-passageiro-cancelou"
          />
        </View>
      </AppShell>
    );
  }

  if (trip === null || phase === null) {
    return (
      <AppShell scroll testID="corrida-screen">
        <View style={styles.content}>
          <NetworkBanner testID="corrida-network-banner" />
          {loadFailed ? (
            <ErrorState title="Não foi possível carregar a corrida agora." onRetry={reload} retryLabel="Tentar de novo" testID="corrida-erro" />
          ) : (
            <View style={styles.cardLoading} testID="corrida-carregando">
              <LoadingSkeleton variant="block" height={88} />
              <LoadingSkeleton variant="block" height={88} />
            </View>
          )}
        </View>
      </AppShell>
    );
  }

  const actionAlert = actionError ? <InlineAlert tone="warning" message={actionError} testID="corrida-acao-erro" /> : null;
  const noShow = cancelDialog === 'no_show';
  const cancelDialogElement = (
    <ConfirmDialog
      visible={cancelDialog !== null}
      title={noShow ? 'O passageiro não apareceu?' : 'Cancelar a corrida?'}
      description={
        phase === 'arrived' ? 'A corrida termina e o passageiro precisa pedir outra.' : 'O passageiro volta para a fila e outro motorista é chamado.'
      }
      confirmLabel={noShow ? 'Encerrar corrida' : 'Cancelar corrida'}
      cancelLabel="Continuar"
      destructive
      loading={cancelling}
      onConfirm={() => void handleConfirmCancel()}
      onCancel={() => setCancelDialog(null)}
      testID="corrida-cancelar-dialog"
    />
  );

  if (phase === 'en_route') {
    return (
      <AppShell padded={false} scroll testID="corrida-screen">
        <View style={styles.enRouteContent}>
          <NetworkBanner testID="corrida-network-banner" />
          <View style={styles.mapBlock}>
            {/* A6/bloco 3 (03/12/2026): mapa real — só o embarque (a M07 é "a caminho do
                embarque", o destino nem entrou no mock ainda nesta fase). 1 ponto só: câmera
                centrada, sem `fitBounds` (a ressalva de altura do cartão do topo só importa
                quando há 2+ pontos a enquadrar). */}
            <View style={styles.mapFill} testID="corrida-mapa">
              <RideRouteMap
                points={enRoutePoints}
                accessibilityLabel={`Mapa até o embarque em ${pickupAddress}`}
                testID="corrida-mapa-mapbox"
              />
            </View>
            <View style={styles.topCard} testID="corrida-topo">
              <Text style={styles.topCardLabel}>Embarque</Text>
              <View style={styles.topCardRow}>
                {/* Só 320×568 (ficha §2, ao pé da letra: "endereço em 1 linha + bairro"; o corte de
                    375 usado no resto da tela é largo demais aqui — medido: a 360px o texto
                    COMBINADO ("endereço · bairro") já cabe em 2 linhas sem cortar, só 320 não cabe,
                    nem combinado nem só o endereço sozinho). 1 linha + reticências em 320 é o que a
                    própria ficha pede (mesma classe do corte aceito no M12: endereço real pode ser
                    mais longo que a largura, "1 linha" já assume isso). */}
                <View style={styles.topCardTextBlock}>
                  <Text style={styles.topCardAddress} numberOfLines={narrowAddress ? 1 : 2}>
                    {narrowAddress ? pickupAddress : pickupFull}
                  </Text>
                  {narrowAddress && pickupNeighborhood ? (
                    <Text style={styles.topCardNeighborhood} numberOfLines={1}>
                      {pickupNeighborhood}
                    </Text>
                  ) : null}
                </View>
                <MoreOptionsButton onPress={handleMoreOptions} />
              </View>
            </View>
          </View>

          <View style={[styles.panel, { paddingHorizontal: panelPadding }]}>
            <View style={styles.handle} accessibilityElementsHidden importantForAccessibility="no" />
            {loading ? (
              <View style={styles.panelLoading} testID="corrida-carregando">
                <LoadingSkeleton variant="line" width={160} />
                <LoadingSkeleton variant="block" height={44} />
              </View>
            ) : (
              <>
                <Text style={styles.panelTitle} testID="corrida-eta">
                  {isMock
                    ? `${formatPickupEta(MOCK_PICKUP_ETA_S)} · ${formatDistanceKm(pickupDistanceM ?? 0)}`
                    : pickupDistanceM === null
                      ? 'Buscando a sua posição…'
                      : `${formatStraightLine(pickupDistanceM)} em linha reta`}
                </Text>
                <View style={styles.passengerRow}>
                  <Avatar name={passengerName} size="md" />
                  <Text style={styles.passengerName} numberOfLines={1}>
                    {passengerName}
                  </Text>
                </View>
                {devEstado === 'sem-permissao' ? (
                  <InlineAlert
                    tone="warning"
                    message="Ative a localização em segundo plano para receber corridas."
                    testID="corrida-sem-permissao"
                  />
                ) : null}
                {navError ? (
                  <InlineAlert tone="info" title="Não encontramos um app de navegação." message={pickupAddress} testID="corrida-sem-app-navegacao" />
                ) : null}
                {isMock ? <MockBadge label="corrida de demonstração" testID="corrida-mock-badge" /> : null}
                {actionAlert}
                <View style={styles.actionsColumn}>
                  {nearPickup ? (
                    <>
                      <PrimaryButton
                        label="Cheguei ao embarque"
                        onPress={() => void handleArrived()}
                        loading={arrivingLoading}
                        disabled={offline}
                        accessibilityLabel={offline ? 'Cheguei ao embarque, indisponível: sem conexão' : 'Cheguei ao embarque'}
                        testID="arrived-button"
                      />
                      <SecondaryButton label="Navegar até o embarque" onPress={() => void handleNavigateToPickup()} size="prominent" testID="navigate-pickup-button" />
                    </>
                  ) : (
                    <>
                      <PrimaryButton
                        label="Navegar até o embarque"
                        icon={<Navigation size={20} color={theme.role.ctaText} strokeWidth={2.25} />}
                        onPress={() => void handleNavigateToPickup()}
                        testID="navigate-pickup-button"
                      />
                      <SecondaryButton
                        label="Cheguei ao embarque"
                        onPress={() => void handleArrived()}
                        loading={arrivingLoading}
                        disabled={offline}
                        size="prominent"
                        accessibilityLabel={offline ? 'Cheguei ao embarque, indisponível: sem conexão' : 'Cheguei ao embarque'}
                        testID="arrived-button"
                      />
                    </>
                  )}
                </View>
              </>
            )}
          </View>
        </View>

        <MoreOptionsSheet
          visible={moreOptionsVisible}
          onClose={() => setMoreOptionsVisible(false)}
          onCancelRide={handleOpenCancelDialog}
          onSupport={handleSupport}
          testID="corrida-mais-opcoes"
        />
        {cancelDialogElement}
      </AppShell>
    );
  }

  if (phase === 'arrived') {
    const compactHeight = height < 640;
    return (
      <AppShell
        scroll
        glow
        footer={
          <FooterActions testID="corrida-footer">
            <PrimaryButton
              label="Iniciar corrida"
              onPress={handleStart}
              loading={startLoading}
              disabled={rateLimited || code.length < 4 || offline}
              accessibilityLabel={offline ? 'Iniciar corrida, indisponível: sem conexão' : 'Iniciar corrida'}
              testID="start-ride-button"
            />
            {showNoShow ? (
              <SecondaryButton
                label="Passageiro não apareceu"
                onPress={handleOpenNoShowDialog}
                {...(compactHeight ? {} : { size: 'prominent' as const })}
                testID="no-show-button"
              />
            ) : null}
          </FooterActions>
        }
        testID="corrida-screen"
      >
        <View style={styles.content}>
          <NetworkBanner testID="corrida-network-banner" />
          <ScreenHeader title="Embarque" rightSlot={<MoreOptionsButton onPress={handleMoreOptions} />} testID="corrida-header" />

          {loading ? (
            <View style={styles.cardLoading} testID="corrida-carregando">
              <LoadingSkeleton variant="circle" height={56} />
              <LoadingSkeleton variant="line" width={160} />
              <LoadingSkeleton variant="block" height={88} />
            </View>
          ) : (
            <>
              <SurfaceRaised style={styles.card} testID="corrida-cartao-passageira">
                <View style={styles.passengerHeaderRow}>
                  <Avatar name={passengerName} size="lg" />
                  <View style={styles.passengerHeaderText}>
                    <Text style={styles.passengerNameLarge} numberOfLines={2}>
                      {passengerName}
                    </Text>
                    <Text style={styles.waitingText} testID="corrida-tempo-espera">
                      Aguardando há {formatElapsedClock(elapsedSinceArrival)}
                    </Text>
                  </View>
                </View>
                <View style={styles.cardDivider} />
                <View style={styles.routeRow}>
                  <View style={[styles.dot, { backgroundColor: tokens.color.map.pickup }]} />
                  <View style={styles.routeTextBlock}>
                    <Text style={styles.routeLabel}>Embarque</Text>
                    <Text style={styles.routeValue} numberOfLines={2}>
                      {pickupFull}
                    </Text>
                  </View>
                </View>
                <View style={styles.routeRow}>
                  <MapPin size={16} color={tokens.color.map.destination} strokeWidth={2} />
                  <View style={styles.routeTextBlock}>
                    <Text style={styles.routeLabel}>Destino</Text>
                    <Text style={styles.routeValue} numberOfLines={2}>
                      {destinationLabel}
                    </Text>
                  </View>
                </View>
              </SurfaceRaised>

              {/* D-12: o PIN de embarque aparece SEMPRE no estado "chegou" (ficha M08 §2/§5) — nunca só
                  num estado de dev. `inputRef` é pra onde o foco vai quando o mock responde "código
                  incorreto" (campo limpo + foco, igual a um formulário real). `placeholder` próprio
                  (não o padrão do `CodeInput`, "0000" = `'0'.repeat(length)`): o código simulado
                  TAMBÉM é "0000" (`driverRideClient.ts`), e o campo vazio "sugerindo" a resposta
                  certa era um achado real da Íris. */}
              <View style={styles.codeBlock} testID="corrida-codigo-embarque">
                <CodeInput
                  label="Código de embarque"
                  length={4}
                  value={code}
                  onChangeText={(text) => {
                    setCode(text);
                    setCodeError(undefined); // qualquer edição nova limpa o erro anterior, como um campo normal
                  }}
                  placeholder="••••"
                  error={Boolean(codeError)}
                  inputRef={codeInputRef}
                  testID="corrida-codigo-input"
                  {...(codeError ? { errorMessage: codeError } : { helperText: 'Peça o código ao passageiro.' })}
                />
              </View>

              {actionAlert}
              {rateLimited ? (
                <InlineAlert tone="danger" message="Muitas tentativas. Fale com o suporte." testID="corrida-bloqueado">
                  <PrimaryButton label="Ir para o suporte" onPress={handleSupport} testID="corrida-bloqueado-suporte" />
                </InlineAlert>
              ) : null}

              {isMock ? <MockBadge label="corrida de demonstração" testID="corrida-mock-badge" /> : null}
            </>
          )}
        </View>

        <MoreOptionsSheet
          visible={moreOptionsVisible}
          onClose={() => setMoreOptionsVisible(false)}
          onCancelRide={handleOpenCancelDialog}
          onSupport={handleSupport}
          testID="corrida-mais-opcoes"
        />
        {cancelDialogElement}
      </AppShell>
    );
  }

  return (
    <AppShell
      scroll
      glow
      footer={
        <FooterActions testID="corrida-footer">
          <PrimaryButton
            label="Navegar até o destino"
            icon={<Navigation size={20} color={theme.role.ctaText} strokeWidth={2.25} />}
            onPress={() => void handleNavigateToDestination()}
            testID="navigate-destination-button"
          />
          <SecondaryButton
            label="Finalizar corrida"
            icon={<Check size={20} color={theme.role.textPrimary} strokeWidth={2.25} />}
            onPress={() => setFinishDialogVisible(true)}
            disabled={offline}
            size="prominent"
            accessibilityLabel={offline ? 'Finalizar corrida, indisponível: sem conexão' : 'Finalizar corrida'}
            testID="finish-ride-button"
          />
        </FooterActions>
      }
      testID="corrida-screen"
    >
      <View style={styles.content}>
        <NetworkBanner testID="corrida-network-banner" />
        <ScreenHeader title="Corrida em andamento" rightSlot={<MoreOptionsButton onPress={handleMoreOptions} />} testID="corrida-header" />

        {/* A6 (03/12/2026): mapa real — a fase "em andamento" não tinha NENHUM mapa antes (só o
            cartão de texto abaixo). Embarque e destino vêm do MESMO par mock do resto da tela
            (o snapshot da corrida). */}
        {!loading ? (
          <View style={styles.inProgressMapBlock} testID="corrida-mapa">
            <RideRouteMap
              points={inProgressPoints}
              accessibilityLabel={`Mapa do embarque até ${destinationLabel}`}
              testID="corrida-mapa-mapbox"
            />
          </View>
        ) : null}

        {devEstado === 'sem-permissao' ? (
          <InlineAlert tone="warning" message="Sem a sua localização, o passageiro não acompanha a corrida." testID="corrida-sem-permissao">
            <SecondaryButton label="Abrir ajustes" onPress={handleOpenSettings} testID="corrida-abrir-ajustes" />
          </InlineAlert>
        ) : null}

        {loading ? (
          <View style={styles.cardLoading} testID="corrida-carregando">
            <LoadingSkeleton variant="circle" height={48} />
            <LoadingSkeleton variant="block" height={88} />
            <LoadingSkeleton variant="block" height={56} />
          </View>
        ) : (
          <>
            <SurfaceRaised style={styles.card} testID="corrida-cartao-destino">
              <View style={styles.passengerHeaderRow}>
                <Avatar name={passengerName} size="md" />
                <Text style={styles.passengerName} numberOfLines={1}>
                  {passengerName}
                </Text>
              </View>
              <View style={styles.cardDivider} />
              <View style={styles.routeRow}>
                <View style={[styles.dot, { backgroundColor: tokens.color.map.pickup, opacity: 0.5 }]} />
                <Text style={styles.routeMuted} numberOfLines={1}>
                  Embarque: {pickupNeighborhood ?? pickupAddress}
                </Text>
              </View>
              <View style={styles.routeRow}>
                <MapPin size={16} color={tokens.color.map.destination} strokeWidth={2} />
                <Text style={styles.routeValue} numberOfLines={2}>
                  {destinationLabel}
                </Text>
              </View>
              <View style={styles.cardDivider} />
              {isMock ? (
                <View style={styles.valueRow}>
                  <Text style={styles.valueLabel}>Tempo estimado</Text>
                  <Text style={styles.valueAmount}>{formatPickupEta(MOCK_TRIP_DURATION_S)}</Text>
                </View>
              ) : null}
              <View style={styles.valueRow}>
                <Text style={styles.valueLabel}>{isMock ? 'Distância' : 'Até o destino, em linha reta'}</Text>
                <Text style={styles.valueAmount} testID="corrida-distancia-destino">
                  {isMock ? formatDistanceKm(MOCK_TRIP_DISTANCE_M) : destinationDistanceM === null ? '—' : formatStraightLine(destinationDistanceM)}
                </Text>
              </View>
            </SurfaceRaised>

            {actionAlert}
            {navError ? (
              <InlineAlert tone="info" title="Não encontramos um app de navegação." message={destinationLabel} testID="corrida-sem-app-navegacao" />
            ) : null}

            {isMock ? <MockBadge label="corrida de demonstração" testID="corrida-mock-badge" /> : null}
          </>
        )}
      </View>

      <MoreOptionsSheet
        visible={moreOptionsVisible}
        onClose={() => setMoreOptionsVisible(false)}
        onEmergencyCall={handleEmergencyCall}
        onSupport={handleSupport}
        testID="corrida-mais-opcoes"
      />
      <ConfirmDialog
        visible={finishDialogVisible}
        title="Finalizar a corrida?"
        description={
          farFromDestination && destinationDistanceM !== null
            ? `Confirme a chegada ao destino. Você está a ${formatStraightLine(destinationDistanceM)} do destino, em linha reta.`
            : 'Confirme a chegada ao destino.'
        }
        confirmLabel="Finalizar"
        cancelLabel="Voltar"
        loading={finishLoading}
        onConfirm={() => void handleConfirmFinish()}
        onCancel={() => setFinishDialogVisible(false)}
        testID="corrida-finalizar-dialog"
      />
    </AppShell>
  );
}

/** Metros arredondados à dezena: a leitura do GPS oscila, e "437 m" fingiria uma precisão que não existe. */
function formatStraightLine(distanceM: number): string {
  return formatPickupDistance(Math.round(distanceM / 10) * 10);
}

function actionErrorMessage(kind: string): string {
  if (kind === 'conflict' || kind === 'not_found') return 'A corrida mudou de situação. Confira a tela.';
  return kind === 'network' ? 'Sem conexão. Tente de novo.' : 'Não foi possível concluir agora. Tente de novo.';
}

const FOCUS_RING = focusRingStyle('inside', theme.radius.md);

const MoreOptionsButton = memo(function MoreOptionsButton({ onPress }: { readonly onPress: () => void }) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  return (
    <Pressable
      {...focusProps}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Mais opções"
      hitSlop={8}
      style={[styles.moreButton, focusVisible && FOCUS_RING]}
    >
      <MoreHorizontal size={24} color={theme.role.textPrimary} strokeWidth={1.75} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  content: { gap: theme.spacing['4'] },
  enRouteContent: { flex: 1 },
  mapBlock: { flex: 1, position: 'relative', overflow: 'hidden' },
  mapFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  topCard: {
    position: 'absolute',
    top: theme.spacing['4'],
    left: theme.layout.screenPadding,
    right: theme.layout.screenPadding,
    backgroundColor: theme.role.glassOnMap,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderTopColor: tokens.color.map.balloonBorderTop,
    borderColor: tokens.color.map.balloonBorderBase,
    boxShadow: theme.elevation['2'],
    padding: theme.spacing['3'],
    gap: 2,
  },
  topCardLabel: { color: theme.role.textMuted, ...textStyle('medium', 'caption') },
  topCardRow: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing['2'] },
  topCardTextBlock: { flex: 1, gap: 2 },
  topCardAddress: { color: theme.role.textPrimary, ...textStyle('semibold', 'subtitle') },
  topCardNeighborhood: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  moreButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  panel: {
    backgroundColor: theme.role.surface,
    borderTopLeftRadius: theme.radius.xxl,
    borderTopRightRadius: theme.radius.xxl,
    boxShadow: theme.elevation['3'],
    paddingTop: theme.spacing['3'],
    paddingBottom: theme.spacing['5'],
    gap: theme.spacing['3'],
  },
  handle: {
    alignSelf: 'center',
    width: theme.layout.sheetHandleWidth,
    height: theme.layout.sheetHandleHeight,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.role.borderControl,
    marginBottom: theme.spacing['1'],
  },
  panelLoading: { gap: theme.spacing['3'] },
  panelTitle: { color: theme.role.textPrimary, ...textStyle('bold', 'title'), ...tabularNums },
  passengerRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  passengerName: { flex: 1, color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  actionsColumn: { gap: theme.spacing['3'] },
  inProgressMapBlock: { height: 200, borderRadius: theme.radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: theme.role.border },
  cardLoading: { gap: theme.spacing['3'] },
  card: {
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderTopColor: theme.role.edgeTop,
    borderColor: theme.role.edgeBottom,
    padding: theme.spacing['4'],
    gap: theme.spacing['3'],
  },
  cardDivider: { height: 1, backgroundColor: theme.role.edgeBottom },
  passengerHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  passengerHeaderText: { flex: 1, gap: 2 },
  passengerNameLarge: { color: theme.role.textPrimary, ...textStyle('bold', 'subtitle') },
  waitingText: { color: theme.role.textSecondary, ...textStyle('medium', 'caption'), ...tabularNums },
  routeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing['2'] },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  routeTextBlock: { flex: 1, gap: 2 },
  routeLabel: { color: theme.role.textMuted, ...textStyle('medium', 'caption') },
  routeValue: { flex: 1, color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  routeMuted: { flex: 1, color: theme.role.textMuted, ...textStyle('regular', 'small') },
  codeBlock: { gap: theme.spacing['2'] },
  valueRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  valueLabel: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  valueAmount: { color: theme.role.textPrimary, ...textStyle('bold', 'body'), ...tabularNums },
});
