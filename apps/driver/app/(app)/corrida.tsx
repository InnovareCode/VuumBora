import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { BackHandler, Linking, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Check, Circle, MapPin, Navigation } from 'lucide-react-native';
import { DESTINATION_PROXIMITY_METERS, PASSENGER_NO_SHOW_WAIT_SECONDS, PICKUP_PROXIMITY_METERS } from '@vuumbora/domain';
import {
  AppShell,
  Avatar,
  CodeInput,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  InlineAlert,
  LoadingSkeleton,
  MapFrame,
  MockBadge,
  NetworkBanner,
  PanelGroup,
  PanelScreen,
  PrimaryButton,
  SecondaryButton,
  tabularNums,
  textStyle,
  theme,
  tokens,
  type TextInputHandle,
  useNetworkStatus, MARKER_FIT_MARGIN } from '@vuumbora/ui';
import { RideRouteMap } from '../../src/components/map/RideRouteMap';
import { TripPointRow } from '../../src/components/history/TripPointRow';
import { MoreOptionsButton, RideAddress, RideTopBar } from '../../src/components/ride/RideTopBar';
import { MoreOptionsSheet } from '../../src/components/ride/MoreOptionsSheet';
import { NavigationTopBar, type NavigationTopBarState } from '../../src/components/navigation/NavigationTopBar';
import { NavigationFooter } from '../../src/components/navigation/NavigationFooter';
import { RecenterButton } from '../../src/components/navigation/RecenterButton';
import { useElapsedSeconds } from '../../src/components/ride/useElapsedSeconds';
import { openEmergencyCall } from '../../src/support/openSupportChannel';
import { openNavigation } from '../../src/navigation/openNavigation';
import { etaAtMs, instructionsOf } from '../../src/navigation/guidance';
import { isGpsStale } from '../../src/navigation/navigationLocationPolicy';
import { getRideMode, getServerClockOffsetMs, setDriverNavigationActive } from '../../src/ride/driverRideClient';
import { useDriverFix } from '../../src/ride/activeRideStore';
import { straightLineMeters, type RidePhase } from '../../src/ride/rideTripModel';
import { useActiveTrip } from '../../src/ride/useActiveTrip';
import { useDriverRouteNavigation } from '../../src/navigation/useDriverRouteNavigation';
import { formatDistanceKm, formatElapsedClock, formatPickupDistance, formatPickupEta, formatRemainingDistance } from '../../src/utils/offerFormat';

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

/** Até esta distância do traço (m), o desvio é erro de GPS e a câmera anda sobre a rota. */
const ON_ROUTE_CAMERA_M = 25;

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
  const { height } = useWindowDimensions();
  const [panelHeight, setPanelHeight] = useState(0);
  const [topHeight, setTopHeight] = useState(0);
  // Estável entre leituras do GPS: folga nova a cada render faria o mapa reenquadrar e desfazer o arraste do motorista.
  const fitPadding = useMemo(
    () => ({
      top: topHeight + MARKER_FIT_MARGIN.top,
      bottom: panelHeight + MARKER_FIT_MARGIN.bottom,
      left: MARKER_FIT_MARGIN.left,
      right: MARKER_FIT_MARGIN.right,
    }),
    [topHeight, panelHeight],
  );
  const online = useNetworkStatus();
  const offline = devEstado === 'sem-rede' || !online;

  const isMock = getRideMode() === 'mock';
  const { trip, phase, end, loadFailed, reload, arrived, start, complete, cancel } = useActiveTrip(forcedPhase);
  const fix = useDriverFix();
  const position = fix?.point ?? null;
  // F2 (`docs/plano-navegacao-no-app.md`): o trecho com rota é o mesmo que decide o alvo do mapa — embarque
  // em `en_route`, destino em `in_progress`. Fora disso (`arrived`, sem corrida) não há rota (nem tela de mapa).
  const routeLeg = phase === 'en_route' ? 'pickup' : phase === 'in_progress' ? 'destination' : null;
  const { routeLine, remaining, guidance, routeStatus } = useDriverRouteNavigation(trip?.tripId ?? null, routeLeg, fix);

  // F4 (`docs/plano-navegacao-no-app.md` §3): modo navegação — câmera inclinada, faixa de instrução, GPS a 1 s.
  // `navigationMode` nunca sobrevive à troca de trecho (embarque → destino é OUTRA rota, outra navegação).
  const [navigationMode, setNavigationMode] = useState(false);
  const [showRecenter, setShowRecenter] = useState(false);
  const [recenterSignal, setRecenterSignal] = useState(0);
  useEffect(() => {
    setNavigationMode(false);
    setShowRecenter(false);
  }, [routeLeg]);
  useEffect(() => {
    setDriverNavigationActive(navigationMode);
  }, [navigationMode]);
  useEffect(() => () => setDriverNavigationActive(false), []); // sai da tela com o modo ligado: nunca deixa o GPS preso em 1 s.

  // GPS a cada 1 s em modo navegação já faz este componente redesenhar no mesmo ritmo (o `fix` muda); o
  // temporizador aqui é só para "sem leitura nova" aparecer MESMO se o GPS parar de vir (sensor mudo).
  const [navNow, setNavNow] = useState(() => Date.now());
  useEffect(() => {
    if (!navigationMode) return undefined;
    const timer = setInterval(() => setNavNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [navigationMode]);
  const gpsStale = navigationMode && isGpsStale(fix, navNow);
  // Fora do traço, a câmera segue o carro de verdade: presa ao ponto projetado, ele saía da tela até a rota nova chegar.
  const onRoute = guidance !== null && guidance.distanceFromRouteM <= ON_ROUTE_CAMERA_M ? guidance : null;
  const headingDeg = onRoute?.bearingDeg ?? fix?.heading ?? guidance?.bearingDeg ?? 0;
  const navCameraPoint = onRoute?.projected ?? position;
  const navCamera = navigationMode && navCameraPoint ? { point: navCameraPoint, bearingDeg: headingDeg, ...(fix?.speedMps !== undefined ? { speedMps: fix.speedMps } : {}) } : undefined;
  const navTopState: NavigationTopBarState | null =
    routeStatus === 'unavailable'
      ? { tone: 'info', message: 'Sem rota calculada. Siga pelo pino no mapa.' }
      : offline
        ? { tone: 'warning', message: 'Sem internet: a rota não será recalculada.' }
        : gpsStale
          ? { tone: 'warning', message: 'Sem sinal de GPS.' }
          : null;
  const instructions = guidance ? instructionsOf(guidance) : null;
  const navCurrentManeuver = guidance && instructions ? { ...instructions.current, distanceToManeuverM: guidance.distanceToManeuverM } : null;
  const navNextManeuver = instructions?.following ?? null;
  const navEtaMs = remaining !== null ? etaAtMs(Date.now(), remaining.durationRemainingS) : null;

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
  const driverLat = position?.latitude;
  const driverLng = position?.longitude;
  const driverPoints = useMemo(
    () =>
      driverLat !== undefined && driverLng !== undefined
        ? [{ id: 'driver', coordinate: { latitude: driverLat, longitude: driverLng }, color: tokens.color.map.userLocation, kind: 'driver' as const }]
        : [],
    [driverLat, driverLng],
  );
  const pickupPoints = useMemo(
    () =>
      pickupLat !== undefined && pickupLng !== undefined
        ? [{ id: 'pickup', coordinate: { latitude: pickupLat, longitude: pickupLng }, color: tokens.color.map.pickup, kind: 'passenger' as const }]
        : [],
    [pickupLat, pickupLng],
  );
  const enRoutePoints = useMemo(() => [...pickupPoints, ...driverPoints], [pickupPoints, driverPoints]);
  const inProgressPoints = useMemo(
    () =>
      destinationLat !== undefined && destinationLng !== undefined
        ? [
            // Com o passageiro a bordo, o que importa é o carro e o destino; sem GPS, o trajeto combinado.
            ...(driverPoints.length > 0 ? [] : pickupPoints),
            { id: 'destination', coordinate: { latitude: destinationLat, longitude: destinationLng }, color: tokens.color.map.destination, kind: 'destination' as const },
            ...driverPoints,
          ]
        : enRoutePoints,
    [enRoutePoints, driverPoints, pickupPoints, destinationLat, destinationLng],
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

  // F4: "Navegar" entra no modo navegação DENTRO do app — o app externo (`handleNavigateToPickup`/
  // `handleNavigateToDestination`, acima) virou a reserva do "Mais opções" (`docs/plano-navegacao-no-app.md` §3).
  function handleEnterNavigation() {
    setShowRecenter(false);
    setNavigationMode(true);
  }

  function handleExitNavigation() {
    setNavigationMode(false);
    setShowRecenter(false);
  }

  function handleCameraReleased() {
    setShowRecenter(true);
  }

  function handleRecenter() {
    setShowRecenter(false);
    setRecenterSignal((value) => value + 1);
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
      <PanelScreen title="Corrida encerrada" testID="corrida-screen">
        <EmptyState
          title={title}
          action={<PrimaryButton flat label="Voltar ao painel" onPress={() => router.replace('/')} testID="back-to-panel-button" />}
          testID="corrida-passageiro-cancelou"
        />
      </PanelScreen>
    );
  }

  if (trip === null || phase === null) {
    return (
      <PanelScreen title="Corrida" testID="corrida-screen">
        <NetworkBanner testID="corrida-network-banner" />
        {loadFailed ? (
          <ErrorState title="Não foi possível carregar a corrida agora." onRetry={reload} retryLabel="Tentar de novo" testID="corrida-erro" />
        ) : (
          <View style={styles.loading} testID="corrida-carregando">
            <LoadingSkeleton variant="block" height={88} />
            <LoadingSkeleton variant="block" height={88} />
          </View>
        )}
      </PanelScreen>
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

  const navAlert = (address: string) =>
    navError ? (
      <InlineAlert tone="info" title="Não encontramos um app de navegação." message={address} testID="corrida-sem-app-navegacao" />
    ) : null;
  const mockBadge = isMock ? <MockBadge label="corrida de demonstração" testID="corrida-mock-badge" /> : null;
  const passengerRow = (
    <View style={styles.passengerRow}>
      <Avatar plain name={passengerName} size={40} />
      <Text style={styles.passengerName} numberOfLines={2}>
        {passengerName}
      </Text>
    </View>
  );

  if (phase === 'en_route') {
    // F4: "Navegar" entra no modo navegação DENTRO do app (nunca mais abre outro app direto) — mesma posição
    // SEMPRE (achado do dono, 30/12/2026: perto do embarque "Cheguei"/"Navegar" trocavam de lugar e o dedo que
    // ia num acertava o outro). Só o DESTAQUE (cor/tamanho) muda com `nearPickup`, nunca a ordem.
    const navigateButton = nearPickup ? (
      <SecondaryButton flat label="Navegar até o embarque" onPress={handleEnterNavigation} size="prominent" testID="navigate-pickup-button" />
    ) : (
      <PrimaryButton
        flat
        label="Navegar até o embarque"
        icon={<Navigation size={20} color={theme.role.ctaText} strokeWidth={1.75} />}
        onPress={handleEnterNavigation}
        testID="navigate-pickup-button"
      />
    );
    const ArrivedButton = nearPickup ? PrimaryButton : SecondaryButton;
    const arrivedButton = (
      <ArrivedButton
        flat
        label="Cheguei ao embarque"
        onPress={() => void handleArrived()}
        loading={arrivingLoading}
        disabled={offline}
        {...(nearPickup ? {} : { size: 'prominent' as const })}
        accessibilityLabel={offline ? 'Cheguei ao embarque, indisponível: sem conexão' : 'Cheguei ao embarque'}
        testID="arrived-button"
      />
    );
    const mapLabel = `Mapa até o embarque em ${pickupAddress}`;
    const moreOptionsSheet = (
      <MoreOptionsSheet
        visible={moreOptionsVisible}
        onClose={() => setMoreOptionsVisible(false)}
        onCancelRide={handleOpenCancelDialog}
        onSupport={handleSupport}
        onOpenExternalNav={() => void handleNavigateToPickup()}
        testID="corrida-mais-opcoes"
      />
    );
    if (navigationMode) {
      return (
        <AppShell padded={false} testID="corrida-screen">
          <MapFrame
            mapAccessibilityLabel={mapLabel}
            mapBackground={
              <RideRouteMap
                points={enRoutePoints}
                routeLine={routeLine}
                navCamera={navCamera}
                onCameraReleased={handleCameraReleased}
                recenterSignal={recenterSignal}
                accessibilityLabel={mapLabel}
                attributionOffsetBottom={panelHeight + 8}
                testID="corrida-mapa-navegacao"
              />
            }
            mapFloatingControls={showRecenter ? <RecenterButton onPress={handleRecenter} testID="corrida-recentralizar" /> : undefined}
            topContent={
              <>
                <NetworkBanner testID="corrida-network-banner" />
                <NavigationTopBar current={navCurrentManeuver} next={navNextManeuver} state={navTopState} onMore={handleMoreOptions} testID="corrida-navegacao-topo" />
              </>
            }
            onPanelHeightChange={setPanelHeight}
            onTopHeightChange={setTopHeight}
            phaseKey="en_route-navegando"
            footer={
              <NavigationFooter
                etaMs={navEtaMs}
                durationRemainingS={remaining?.durationRemainingS ?? null}
                distanceRemainingM={remaining?.distanceRemainingM ?? null}
                onExit={handleExitNavigation}
                actionButton={arrivedButton}
                testID="corrida-navegacao-rodape"
              />
            }
            testID="corrida-frame"
          >
            <>
              {mockBadge}
            </>
          </MapFrame>
          {moreOptionsSheet}
          {cancelDialogElement}
        </AppShell>
      );
    }
    return (
      <AppShell padded={false} testID="corrida-screen">
        <MapFrame
          mapAccessibilityLabel={mapLabel}
          mapBackground={
            <RideRouteMap
              points={enRoutePoints}
              routeLine={routeLine}
              follow
              accessibilityLabel={mapLabel}
              attributionOffsetBottom={panelHeight + 8}
              fitPadding={fitPadding}
              testID="corrida-mapa-mapbox"
            />
          }
          topContent={
            <>
              <NetworkBanner testID="corrida-network-banner" />
              <RideTopBar label="Embarque" address={pickupAddress} neighborhood={pickupNeighborhood} onMore={handleMoreOptions} testID="corrida-topo" />
            </>
          }
          onPanelHeightChange={setPanelHeight}
          onTopHeightChange={setTopHeight}
          phaseKey="en_route"
          footer={
            loading ? undefined : (
              <>
                {navigateButton}
                {arrivedButton}
              </>
            )
          }
          testID="corrida-frame"
        >
          {loading ? (
            <View style={styles.loading} testID="corrida-carregando">
              <LoadingSkeleton variant="line" width={160} />
              <LoadingSkeleton variant="block" height={44} />
            </View>
          ) : (
            <>
              <Text style={styles.title} accessibilityRole="header" testID="corrida-eta">
                {isMock
                  ? `${formatPickupEta(MOCK_PICKUP_ETA_S)} · ${formatDistanceKm(pickupDistanceM ?? 0)}`
                  : remaining !== null
                    ? `${formatPickupEta(remaining.durationRemainingS)} · ${formatRemainingDistance(remaining.distanceRemainingM)}`
                    : pickupDistanceM === null
                      ? 'Buscando a sua posição…'
                      : `${formatStraightLine(pickupDistanceM)} em linha reta`}
              </Text>
              <RideAddress label="Embarque" address={pickupAddress} neighborhood={pickupNeighborhood} />
              {passengerRow}
              {devEstado === 'sem-permissao' ? (
                <InlineAlert
                  tone="warning"
                  message="Ative a localização em segundo plano para receber corridas."
                  testID="corrida-sem-permissao"
                />
              ) : null}
              {navAlert(pickupAddress)}
              {actionAlert}
              {mockBadge}
            </>
          )}
        </MapFrame>

        {moreOptionsSheet}
        {cancelDialogElement}
      </AppShell>
    );
  }

  if (phase === 'arrived') {
    return (
      <>
        <PanelScreen
          title="Embarque"
          {...(loading ? {} : { support: `Aguardando há ${formatElapsedClock(elapsedSinceArrival)}` })}
          rightSlot={<MoreOptionsButton onPress={handleMoreOptions} />}
          footer={
            <View style={styles.footer} testID="corrida-footer">
              <PrimaryButton
                flat
                label="Iniciar corrida"
                onPress={handleStart}
                loading={startLoading}
                disabled={rateLimited || code.length < 4 || offline}
                accessibilityLabel={offline ? 'Iniciar corrida, indisponível: sem conexão' : 'Iniciar corrida'}
                testID="start-ride-button"
              />
              {showNoShow ? (
                <SecondaryButton
                  flat
                  label="Passageiro não apareceu"
                  onPress={handleOpenNoShowDialog}
                  {...(height < 640 ? {} : { size: 'prominent' as const })}
                  testID="no-show-button"
                />
              ) : null}
            </View>
          }
          testID="corrida-screen"
        >
          <NetworkBanner testID="corrida-network-banner" />
          {loading ? (
            <View style={styles.loading} testID="corrida-carregando">
              <LoadingSkeleton variant="line" width={160} />
              <LoadingSkeleton variant="block" height={88} />
            </View>
          ) : (
            <>
              {passengerRow}

              {/* D-12: o PIN de embarque aparece SEMPRE no estado "chegou" (ficha M08 §2/§5), e antes dos endereços: é o que
                  falta para a corrida começar. `inputRef` é pra onde o foco vai quando a resposta é "código incorreto".
                  `placeholder` próprio (não o padrão "0000" do `CodeInput`): o código simulado TAMBÉM é "0000", e o campo
                  vazio "sugerindo" a resposta certa era um achado real da Íris. */}
              <View testID="corrida-codigo-embarque">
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
                  <SecondaryButton flat label="Ir para o suporte" onPress={handleSupport} testID="corrida-bloqueado-suporte" />
                </InlineAlert>
              ) : null}

              <PanelGroup testID="corrida-cartao-passageira">
                <TripPointRow
                  icon={<Circle size={14} color={tokens.color.map.pickup} fill={tokens.color.map.pickup} />}
                  label="Embarque"
                  value={pickupFull}
                />
                <TripPointRow
                  icon={<MapPin size={18} color={tokens.color.map.destination} strokeWidth={1.75} />}
                  label="Destino"
                  value={destinationLabel}
                />
              </PanelGroup>
              {mockBadge}
            </>
          )}
        </PanelScreen>

        <MoreOptionsSheet
          visible={moreOptionsVisible}
          onClose={() => setMoreOptionsVisible(false)}
          onCancelRide={handleOpenCancelDialog}
          onSupport={handleSupport}
          testID="corrida-mais-opcoes"
        />
        {cancelDialogElement}
      </>
    );
  }

  const tripMapLabel = `Mapa do embarque até ${destinationLabel}`;
  const finishButton = (
    <SecondaryButton
      flat
      label="Finalizar corrida"
      icon={<Check size={20} color={theme.role.textPrimary} strokeWidth={1.75} />}
      onPress={() => setFinishDialogVisible(true)}
      disabled={offline}
      size="prominent"
      accessibilityLabel={offline ? 'Finalizar corrida, indisponível: sem conexão' : 'Finalizar corrida'}
      testID="finish-ride-button"
    />
  );
  const finishDialog = (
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
  );
  if (navigationMode) {
    return (
      <AppShell padded={false} testID="corrida-screen">
        <MapFrame
          mapAccessibilityLabel={tripMapLabel}
          mapBackground={
            <RideRouteMap
              points={inProgressPoints}
              routeLine={routeLine}
              navCamera={navCamera}
              onCameraReleased={handleCameraReleased}
              recenterSignal={recenterSignal}
              accessibilityLabel={tripMapLabel}
              attributionOffsetBottom={panelHeight + 8}
              testID="corrida-mapa-navegacao"
            />
          }
          mapFloatingControls={showRecenter ? <RecenterButton onPress={handleRecenter} testID="corrida-recentralizar" /> : undefined}
          topContent={
            <>
              <NetworkBanner testID="corrida-network-banner" />
              <NavigationTopBar current={navCurrentManeuver} next={navNextManeuver} state={navTopState} onMore={handleMoreOptions} testID="corrida-navegacao-topo" />
            </>
          }
          onPanelHeightChange={setPanelHeight}
          onTopHeightChange={setTopHeight}
          phaseKey="in_progress-navegando"
          footer={
            <NavigationFooter
              etaMs={navEtaMs}
              durationRemainingS={remaining?.durationRemainingS ?? null}
              distanceRemainingM={remaining?.distanceRemainingM ?? null}
              onExit={handleExitNavigation}
              actionButton={finishButton}
              testID="corrida-navegacao-rodape"
            />
          }
          testID="corrida-frame"
        >
          <>{mockBadge}</>
        </MapFrame>
        <MoreOptionsSheet
          visible={moreOptionsVisible}
          onClose={() => setMoreOptionsVisible(false)}
          onEmergencyCall={handleEmergencyCall}
          onSupport={handleSupport}
          onOpenExternalNav={() => void handleNavigateToDestination()}
          testID="corrida-mais-opcoes"
        />
        {finishDialog}
      </AppShell>
    );
  }
  return (
    <AppShell padded={false} testID="corrida-screen">
      <MapFrame
        mapAccessibilityLabel={tripMapLabel}
        mapBackground={
          <RideRouteMap
            points={inProgressPoints}
            routeLine={routeLine}
            follow
            accessibilityLabel={tripMapLabel}
            attributionOffsetBottom={panelHeight + 8}
            fitPadding={fitPadding}
            testID="corrida-mapa-mapbox"
          />
        }
        topContent={
          <>
            <NetworkBanner testID="corrida-network-banner" />
            <RideTopBar label="Destino" address={destinationLabel} onMore={handleMoreOptions} testID="corrida-topo" />
          </>
        }
        onPanelHeightChange={setPanelHeight}
        onTopHeightChange={setTopHeight}
        phaseKey="in_progress"
        footer={
          <>
            <PrimaryButton
              flat
              label="Navegar até o destino"
              icon={<Navigation size={20} color={theme.role.ctaText} strokeWidth={1.75} />}
              onPress={handleEnterNavigation}
              testID="navigate-destination-button"
            />
            {finishButton}
          </>
        }
        testID="corrida-frame"
      >
        {loading ? (
          <View style={styles.loading} testID="corrida-carregando">
            <LoadingSkeleton variant="line" width={160} />
            <LoadingSkeleton variant="block" height={44} />
          </View>
        ) : (
          <>
            <View style={styles.headline}>
              <Text style={styles.support}>{isMock ? 'Corrida em andamento' : remaining !== null ? 'Até o destino' : 'Até o destino, em linha reta'}</Text>
              <Text style={styles.title} accessibilityRole="header" testID="corrida-distancia-destino">
                {isMock
                  ? `${formatPickupEta(MOCK_TRIP_DURATION_S)} · ${formatDistanceKm(MOCK_TRIP_DISTANCE_M)}`
                  : remaining !== null
                    ? `${formatPickupEta(remaining.durationRemainingS)} · ${formatRemainingDistance(remaining.distanceRemainingM)}`
                    : destinationDistanceM === null
                      ? 'Buscando a sua posição…'
                      : formatStraightLine(destinationDistanceM)}
              </Text>
            </View>
            <RideAddress label="Destino" address={destinationLabel} />
            {passengerRow}
            {devEstado === 'sem-permissao' ? (
              <InlineAlert tone="warning" message="Sem a sua localização, o passageiro não acompanha a corrida." testID="corrida-sem-permissao">
                <SecondaryButton flat label="Abrir ajustes" onPress={handleOpenSettings} testID="corrida-abrir-ajustes" />
              </InlineAlert>
            ) : null}
            {actionAlert}
            {navAlert(destinationLabel)}
            {mockBadge}
          </>
        )}
      </MapFrame>

      <MoreOptionsSheet
        visible={moreOptionsVisible}
        onClose={() => setMoreOptionsVisible(false)}
        onEmergencyCall={handleEmergencyCall}
        onSupport={handleSupport}
        onOpenExternalNav={() => void handleNavigateToDestination()}
        testID="corrida-mais-opcoes"
      />
      {finishDialog}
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

const styles = StyleSheet.create({
  loading: { gap: theme.spacing['3'] },
  footer: { gap: theme.spacing['3'] },
  headline: { gap: 2 },
  support: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  title: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), ...tabularNums, letterSpacing: -0.4 },
  passengerRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  passengerName: { flex: 1, color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
});
