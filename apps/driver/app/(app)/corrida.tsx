import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { BackHandler, Linking, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Check, Navigation } from 'lucide-react-native';
import { DESTINATION_PROXIMITY_METERS, PASSENGER_NO_SHOW_WAIT_SECONDS, PICKUP_PROXIMITY_METERS, isAtPickup } from '@vuumbora/domain';
import {
  AppShell,
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  EtaMetric,
  HeroMetric,
  InlineAlert,
  LoadingSkeleton,
  MapFrame,
  MockBadge,
  NetworkBanner,
  PanelScreen,
  PrimaryButton,
  RouteProgressBar,
  SecondaryButton,
  SuccessButton,
  tabularNums,
  textStyle,
  theme,
  tokens,
  type TextInputHandle,
  useNetworkStatus, useRouteProgress, MARKER_FIT_MARGIN, RecenterButton, useMapCamera } from '@vuumbora/ui';
import { RideRouteMap } from '../../src/components/map/RideRouteMap';
import { RideAddress, RideTopBar } from '../../src/components/ride/RideTopBar';
import { RideEndedScreen } from '../../src/components/ride/RideEndedScreen';
import { RideActionRow } from '../../src/components/ride/RideActionRow';
import { MoreOptionsSheet } from '../../src/components/ride/MoreOptionsSheet';
import { PickupCodeField } from '../../src/components/ride/PickupCodeField';
import { NavigationTopBar, type NavigationTopBarState } from '../../src/components/navigation/NavigationTopBar';
import { NavigationFooter } from '../../src/components/navigation/NavigationFooter';
import { VoiceToggleButton } from '../../src/components/navigation/VoiceToggleButton';
import { useNavigationVoice } from '../../src/navigation/useNavigationVoice';
import { useElapsedSeconds } from '../../src/components/ride/useElapsedSeconds';
import { openEmergencyCall } from '../../src/support/openSupportChannel';
import { openNavigation } from '../../src/navigation/openNavigation';
import { arrivalAwareBannerPrimary, etaAtMs, instructionsOf, navigationCameraPadding, navigationZoom, NAVIGATION_PITCH_DEG } from '../../src/navigation/guidance';
import { isGpsStale } from '../../src/navigation/navigationLocationPolicy';
import { getRideMode, getServerClockOffsetMs, setDriverNavigationActive, syncAvailabilityFromServer } from '../../src/ride/driverRideClient';
import { useDriverFix, setDriverFix } from '../../src/ride/activeRideStore';
import { straightLineMeters, type RidePhase } from '../../src/ride/rideTripModel';
import { RideChatButton, useRideChatContext } from '../../src/ride/rideChat';
import { useActiveTrip } from '../../src/ride/useActiveTrip';
import { useSafetyAlert } from '../../src/ride/useSafetyAlert';
import { useDriverRouteNavigation } from '../../src/navigation/useDriverRouteNavigation';
import { formatDistanceKm, formatElapsedClock, formatPickupDistance, formatRemainingDistance } from '../../src/utils/offerFormat';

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
 * do GPS do aparelho; sem posição, não aparece número. `?devFase=`/`?devEstado=`/`?devPerto=`/`?devNavegando=1`
 * (`__DEV__`) continuam forçando os estados para a ferramenta de qualidade-tela, no modo simulado.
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
  const params = useLocalSearchParams<{ devFase?: string; devEstado?: string; devPerto?: string; devNavegando?: string; devSimularGps?: string }>();
  const forcedPhase = __DEV__ && isPhase(params.devFase) ? params.devFase : undefined;
  const devEstado = __DEV__ ? params.devEstado : undefined;
  // Só para a ferramenta de qualidade-tela fotografar o modo navegação sem precisar tocar "Navegar"
  // (que é gesto do usuário, não um estado do servidor) — nunca liga nada de navegação de verdade sozinho.
  const forcedNavigation = __DEV__ && params.devNavegando === '1';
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

  // Só para a ferramenta de qualidade-tela fotografar mapa/rota/trajeto de verdade (ruas, ícones, barra
  // com o carrinho) sem precisar de GPS real: alimenta `activeRideStore` com um FIX simulado perto do
  // alvo (nunca em cima dele — "chegou" tem suas próprias fotos). Em mock, `getDriverTripPort().route()`
  // já devolve uma rota PLAUSÍVEL a partir desse ponto (mock-adapter.ts) — não é uma rota inventada aqui, é a
  // MESMA que o GPS real acionaria. `mocked: true` no fix, honesto sobre a origem. Nunca roda fora de `__DEV__`.
  const devSimularGps = __DEV__ && params.devSimularGps === '1';
  const simulationTarget =
    routeLeg === 'pickup' ? trip?.pickup.point : routeLeg === 'destination' ? trip?.destination.point : undefined;
  // "Chegou" não tem `routeLeg` (não há mais rota a seguir) — sem isto o mapa do embarque nunca
  // mostrava o carrinho, só o passageiro (achado da conferência, 31/12/2026: "embarque: carrinho e
  // passageiro"). Um ponto fixo PERTO do embarque (não em cima — os dois ícones precisam dar pra
  // distinguir), parado (sem `fraction`/intervalo: o motorista já chegou, não tem "andando" aqui).
  const arrivedSimulationTarget = phase === 'arrived' ? trip?.pickup.point : undefined;
  useEffect(() => {
    if (!devSimularGps || !isMock || !arrivedSimulationTarget) return undefined;
    setDriverFix({
      point: { latitude: arrivedSimulationTarget.latitude + 0.0018, longitude: arrivedSimulationTarget.longitude - 0.0012 },
      heading: 35,
      speedMps: 0,
      accuracyM: 12,
      at: new Date().toISOString(),
      mocked: true,
    });
    return () => setDriverFix(null);
  }, [devSimularGps, isMock, arrivedSimulationTarget]);
  useEffect(() => {
    if (!devSimularGps || !isMock || !simulationTarget) return undefined;
    // Primeira leitura ~1 km do alvo (vira a "distância total" da barra, `useRouteProgress`); cada
    // leitura seguinte encolhe o deslocamento — a barra ganha fração > 0 e o carrinho anda de verdade
    // na captura, nunca parado em 0% (prova pedida pelo dono) e nunca "chegando" (fração nunca some).
    // Piso em 0,65 (não 0,15): a rota mock tem só 2 passos, "depart" (1ª metade) e "arrive" (2ª
    // metade) — `buildPlausibleDriverRoute`, mock-adapter.ts. Abaixo de 0,5 a posição já cai dentro do
    // passo "arrive", e a faixa de navegação mostra "Você chegou" ao lado de uma distância que ainda
    // falta (achado da conferência, 31/12/2026: "não 'Você chegou' a 170 m, que se contradiz"). Em 0,65 a
    // posição fica na 1ª metade ("Siga em frente", ~150 m até o passo seguinte) — manobra de verdade,
    // sem contradição, e ainda prova a barra andando (~35%).
    let fraction = 1;
    const tick = () => {
      const simulated = { latitude: simulationTarget.latitude + 0.009 * fraction, longitude: simulationTarget.longitude - 0.0047 * fraction };
      setDriverFix({ point: simulated, heading: 35, speedMps: 8, accuracyM: 12, at: new Date().toISOString(), mocked: true });
      fraction = Math.max(0.65, fraction - 0.15);
    };
    tick();
    const timer = setInterval(tick, 1200); // mantém o fix "fresco" (`isGpsStale`) e avança a simulação
    return () => {
      clearInterval(timer);
      setDriverFix(null);
    };
  }, [devSimularGps, isMock, simulationTarget]);

  // F4 (`docs/plano-navegacao-no-app.md` §3): modo navegação — câmera inclinada, faixa de instrução, GPS a 1 s.
  // `navigationMode` nunca sobrevive à troca de trecho (embarque → destino é OUTRA rota, outra navegação).
  const [navigationMode, setNavigationMode] = useState(forcedNavigation);
  const [showRecenter, setShowRecenter] = useState(false);
  const followCar = useMapCamera() === 'follow';
  const { width: mapWidth, height: mapHeight } = useWindowDimensions();
  useEffect(() => {
    if (forcedNavigation) return; // a ferramenta de qualidade-tela força o modo antes do trecho carregar — não desliga sozinho
    setNavigationMode(false);
    setShowRecenter(false);
  }, [routeLeg, forcedNavigation]);
  useEffect(() => {
    // Com o mapa seguindo o carro, a leitura a cada 1 s é o que deixa o movimento contínuo (o envio ao servidor não aumenta).
    setDriverNavigationActive(navigationMode || (followCar && routeLeg !== null));
  }, [navigationMode, followCar, routeLeg]);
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
  const carReading = position ? { point: position, headingDeg: fix?.heading, speedMps: fix?.speedMps } : undefined;
  const navPadding = useMemo(() => navigationCameraPadding({ width: mapWidth, height: mapHeight }), [mapWidth, mapHeight]);
  // No modo navegação o mapa SEMPRE segue o carro; na tela da corrida vale a escolha em Aparência.
  const carCamera =
    carReading && routeLeg !== null && navigationMode
      ? { ...carReading, zoom: navigationZoom(fix?.speedMps), pitchDeg: NAVIGATION_PITCH_DEG, padding: navPadding }
      : carReading && routeLeg !== null && followCar
        ? carReading
        : undefined;
  const recenterButton = showRecenter && carCamera ? <RecenterButton onPress={handleRecenter} testID="corrida-recentralizar" /> : null;
  const navTopState: NavigationTopBarState | null =
    routeStatus === 'unavailable'
      ? { tone: 'info', message: 'Sem rota calculada. Siga pelo pino no mapa.' }
      : offline
        ? { tone: 'warning', message: 'Sem internet: a rota não será recalculada.' }
        : gpsStale
          ? { tone: 'warning', message: 'Sem sinal de GPS.' }
          : null;
  const instructions = guidance ? instructionsOf(guidance) : null;
  const navCurrentManeuver =
    guidance && instructions
      ? {
          ...instructions.current,
          distanceToManeuverM: guidance.distanceToManeuverM,
          bannerPrimary: arrivalAwareBannerPrimary(instructions.current.maneuver, instructions.current.bannerPrimary, guidance.arrived, routeLeg),
        }
      : null;
  const navNextManeuver = instructions?.following ?? null;

  // Voz da navegação (pedido do dono, 31/12/2026): muda de trecho (embarque → destino) É outra fala, por isso a
  // chave leva a corrida E o trecho; fora do trecho com rota (`routeLeg === null`), a voz fica muda e sem guia.
  const voiceLegKey = trip && routeLeg ? `${trip.tripId}:${routeLeg}` : null;
  const { muted: voiceMuted, toggleMuted: toggleVoiceMuted } = useNavigationVoice(voiceLegKey, routeLeg, guidance, fix?.speedMps ?? 0);
  // Objeto novo a cada leitura do GPS (`remaining`): é o que acerta a contagem do card.
  const estimate = useMemo(
    () => (isMock ? { seconds: phase === 'in_progress' ? MOCK_TRIP_DURATION_S : MOCK_PICKUP_ETA_S } : remaining && { seconds: remaining.durationRemainingS }),
    [isMock, phase, remaining],
  );
  const navEtaMs = remaining !== null ? etaAtMs(Date.now(), remaining.durationRemainingS) : null;
  // "Trajeto em uma linha" (docs/visual-seis-regras.md): fração andada do MESMO trecho que a voz usa
  // (`voiceLegKey`) — sem posição real (`remaining` null: mock, sem GPS, sem rota), a barra fica
  // parada e sem carrinho, nunca progresso inventado.
  const routeProgress = useRouteProgress(remaining?.distanceRemainingM ?? null, voiceLegKey);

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
  const [dialerFailed, setDialerFailed] = useState(false);
  const safetyAlert = useSafetyAlert(trip?.tripId);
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
  useRideChatContext(trip && phase !== null ? { tripId: trip.tripId, title: passengerName, subtitle: 'Passageiro desta corrida' } : null);
  const destinationLabel = textoLongo ? LONG_DESTINATION_LABEL : (trip?.destination.label ?? '');
  const nearPickupForced = __DEV__ && params.devPerto === '1';
  const pickupDistanceM = nearPickupForced
    ? PICKUP_PROXIMITY_METERS - 50
    : isMock
      ? MOCK_PICKUP_DISTANCE_M
      : trip && position
        ? straightLineMeters(position, trip.pickup.point)
        : null;
  const nearPickup = pickupDistanceM !== null && isAtPickup(pickupDistanceM, isMock ? null : fix?.accuracyM);
  /** O servidor confere de novo, com a última posição que ele tem. No simulado não há GPS a conferir. */
  const canMarkArrived = nearPickup || isMock;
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
    else if (end === 'gone' && !hadTrip) router.dismissTo('/'); // chegou aqui sem corrida nenhuma
  }, [end, finishedTripId, hadTrip]);

  function handleMoreOptions() {
    setMoreOptionsVisible(true);
  }

  function handleEmergencyCall() {
    setDialerFailed(false);
    void openEmergencyCall().then((result) => setDialerFailed(!result.ok));
    safetyAlert.raise(); // depois do discador e sem esperar por ele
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
      void syncAvailabilityFromServer(); // o cancelamento pode ter colocado o motorista em pausa: o painel já abre dizendo
      router.dismissTo('/'); // volta ao painel ONLINE (o motorista não perde o turno)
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
  }

  async function handleArrived() {
    if (arrivingLoading || offline || !canMarkArrived) return;
    setActionError(null);
    setArrivingLoading(true);
    const result = await arrived();
    setArrivingLoading(false);
    if (result.ok) return;
    const tooFar = result.error.kind === 'conflict' && result.error.reason === 'too_far_from_pickup';
    setActionError(tooFar ? 'Você ainda não está no local do embarque. Chegue mais perto e tente de novo.' : actionErrorMessage(result.error.kind));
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
    return <RideEndedScreen title={title} autoReturn={!forcedCancelled} />;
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

  const emergencyProps = { onEmergencyCall: handleEmergencyCall, safetyAlert: safetyAlert.state, dialerFailed };
  const actionAlert = actionError ? <InlineAlert tone="warning" message={actionError} testID="corrida-acao-erro" /> : null;
  const noShow = cancelDialog === 'no_show';
  const cancelDialogElement = (
    <ConfirmDialog
      visible={cancelDialog !== null}
      title={noShow ? 'O passageiro não apareceu?' : 'Cancelar a corrida?'}
      description={
        (phase === 'arrived' ? 'A corrida termina e o passageiro precisa pedir outra.' : 'O passageiro volta para a fila e outro motorista é chamado.') +
        (noShow ? '' : ' Cancelar várias corridas no mesmo dia pausa seus chamados por um tempo.')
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
      <RideChatButton testID="corrida-conversa" />
    </View>
  );

  if (phase === 'en_route') {
    // F4: "Navegar" entra no modo navegação DENTRO do app (nunca mais abre outro app direto) — mesma posição
    // SEMPRE (achado da conferência, 30/12/2026: perto do embarque "Cheguei"/"Navegar" trocavam de lugar e o dedo que
    // ia num acertava o outro). Só o DESTAQUE (cor/tamanho) muda com `nearPickup`, nunca a ordem.
    const navigateButton = nearPickup ? (
      <SecondaryButton
        flat
        compactPadding
        label="Navegar"
        accessibilityLabel="Navegar até o embarque"
        icon={<Navigation size={20} color={theme.role.accentText} strokeWidth={1.75} />}
        onPress={handleEnterNavigation}
        size="prominent"
        testID="navigate-pickup-button"
      />
    ) : (
      <PrimaryButton
        flat
        compactPadding
        label="Navegar"
        accessibilityLabel="Navegar até o embarque"
        icon={<Navigation size={20} color={theme.role.ctaText} strokeWidth={1.75} />}
        onPress={handleEnterNavigation}
        testID="navigate-pickup-button"
      />
    );
    const arrivedButtonProps = {
      flat: true as const,
      label: 'Cheguei ao embarque',
      onPress: () => void handleArrived(),
      loading: arrivingLoading,
      disabled: offline || !canMarkArrived,
      accessibilityLabel: offline
        ? 'Cheguei ao embarque, indisponível: sem conexão'
        : canMarkArrived
          ? 'Cheguei ao embarque'
          : 'Cheguei ao embarque, indisponível: você ainda não está no local',
      testID: 'arrived-button',
    };
    // Par com "Navegar" (rodapé fora do modo navegação): cheia é sempre a ação esperada NAQUELE
    // instante (docs/visual-seis-regras.md, "Botões na cor da marca") — perto, "Cheguei"; longe,
    // "Navegar". Sozinho no rodapé do modo navegação (nada ao lado para contrastar): sempre cheia.
    const ArrivedButton = nearPickup ? PrimaryButton : SecondaryButton;
    const arrivedButton = <ArrivedButton {...arrivedButtonProps} compactPadding label="Cheguei" {...(nearPickup ? {} : { size: 'prominent' as const })} />;
    const arrivedButtonStandalone = <PrimaryButton {...arrivedButtonProps} />;
    const arrivalHint = canMarkArrived || offline ? null : (
      <Text style={styles.arrivalHint} testID="corrida-chegada-dica">
        {pickupDistanceM === null ? 'Buscando a sua posição…' : 'Cheguei libera no local do embarque.'}
      </Text>
    );
    const mapLabel = `Mapa até o embarque em ${pickupAddress}`;
    // O número que manda na tela (docs/visual-seis-regras.md §1): minutos até o ponto, em 48 — a
    // distância some pro rótulo de cima (16/14), nunca disputa tamanho com o minuto.
    const pickupDistanceLabel = isMock
      ? formatDistanceKm(pickupDistanceM ?? 0)
      : remaining !== null
        ? formatRemainingDistance(remaining.distanceRemainingM)
        : null;
    const moreOptionsSheet = (
      <MoreOptionsSheet
        visible={moreOptionsVisible}
        onClose={() => setMoreOptionsVisible(false)}
        onCancelRide={handleOpenCancelDialog}
        {...emergencyProps}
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
                carCamera={carCamera}
                cameraReleased={showRecenter}
                onCameraReleased={handleCameraReleased}
                accessibilityLabel={mapLabel}
                attributionOffsetBottom={panelHeight + 8}
                // Sem isto o web (sem câmera de navegação própria, só fallback ao enquadrar todos os
                // pontos) caía na folga fixa de 56 — menor que a pílula/painel reais, carrinho debaixo
                // da pílula e destino atrás do painel (achado da conferência, 31/12/2026).
                fitPadding={fitPadding}
                testID="corrida-mapa-navegacao"
              />
            }
            mapFloatingControls={
              <View style={styles.navFloatingControls}>
                <RideChatButton testID="corrida-conversa" />
                <VoiceToggleButton muted={voiceMuted} onPress={toggleVoiceMuted} testID="corrida-voz" />
                {recenterButton}
              </View>
            }
            topContent={
              <>
                <NetworkBanner testID="corrida-network-banner" />
                <NavigationTopBar current={navCurrentManeuver} next={navNextManeuver} state={navTopState} onMore={handleMoreOptions} testID="corrida-navegacao-topo" />
              </>
            }
            onPanelHeightChange={setPanelHeight}
            onTopHeightChange={setTopHeight}
            phaseKey="en_route-navegando"
            testID="corrida-frame"
          >
            {/* Sem `footer` separado aqui de propósito (achado da conferência, 31/12/2026): o `MapFrame`
                sempre desenha a peça principal do painel, mesmo vazia — com o selo de demonstração
                morando só no rodapé, a peça principal ficava uma faixa de vidro sem nada. O
                `NavigationFooter` (etapa+botão+selo) vira o ÚNICO conteúdo, direto em `children`: sem
                nada mais para rolar em modo navegação, uma peça só em vez de duas (uma vazia). */}
            <NavigationFooter
              etaMs={navEtaMs}
              durationRemainingS={remaining?.durationRemainingS ?? null}
              distanceRemainingM={remaining?.distanceRemainingM ?? null}
              onExit={handleExitNavigation}
              actionButton={
                <>
                  {arrivalHint}
                  {arrivedButtonStandalone}
                  {actionAlert}
                </>
              }
              badge={mockBadge}
              testID="corrida-navegacao-rodape"
            />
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
              carCamera={carCamera}
              cameraReleased={showRecenter}
              onCameraReleased={handleCameraReleased}
              accessibilityLabel={mapLabel}
              attributionOffsetBottom={panelHeight + 8}
              fitPadding={fitPadding}
              testID="corrida-mapa-mapbox"
            />
          }
          mapFloatingControls={recenterButton}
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
                <RideActionRow testID="corrida-acoes">
                  {navigateButton}
                  {arrivedButton}
                </RideActionRow>
                {arrivalHint}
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
              {estimate !== null ? (
                <EtaMetric
                  key="embarque"
                  label="Até o embarque"
                  distance={pickupDistanceLabel ?? undefined}
                  estimate={estimate}
                  unknown="—"
                  leg="pickup"
                  tripDurationS={trip?.tripDurationS}
                  testID="corrida-eta"
                />
              ) : (
                <HeroMetric
                  label="Até o embarque"
                  value={pickupDistanceM === null ? 'Buscando a sua posição…' : `${formatStraightLine(pickupDistanceM)} em linha reta`}
                  testID="corrida-eta"
                />
              )}
              {/* Some em janela baixa (320x568): o painel já fica alto (hero + trajeto + endereço + passageira) e a
                  atribuição do Mapbox (ancorada acima do painel) passava a colidir com a pílula do topo — medido
                  ao vivo (ver bug_mapboxgl_corner_empilha_logo_atribuicao). Mesmo limiar que o botão "Passageiro
                  não apareceu" já usa nesta tela. */}
              {height >= 640 ? (
                <RouteProgressBar
                  originLabel="Você"
                  destinationLabel="Embarque"
                  destinationKind="passenger"
                  progress={routeProgress}
                  testID="corrida-trajeto"
                />
              ) : null}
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
    // Mesma composição de "a caminho"/"em corrida" (já aprovada, docs/visual-seis-regras.md): mapa de
    // verdade no topo com os pontos que a tela já tem (carrinho + passageiro, `enRoutePoints`) e painel
    // embaixo na altura do CONTEÚDO — nunca esticado (`MapFrame`/`PANEL_SCROLL_MAX_RATIO`). Corrige a
    // reprovação da conferência em 31/12/2026: "centralizar o bloco só mudou o vazio de lugar" — o vazio era
    // a ausência do mapa, não a posição do conteúdo. Sem coordenada (carregando), o painel fica no
    // topo, com a altura do próprio esqueleto, do jeito que `MapFrame` já faz por padrão.
    const arrivedMapLabel = `Mapa do embarque em ${pickupAddress}`;
    return (
      <AppShell padded={false} testID="corrida-screen">
        <MapFrame
          mapAccessibilityLabel={arrivedMapLabel}
          mapBackground={
            <RideRouteMap
              points={enRoutePoints}
              accessibilityLabel={arrivedMapLabel}
              attributionOffsetBottom={panelHeight + 8}
              fitPadding={fitPadding}
              testID="corrida-mapa-mapbox"
            />
          }
          mapFloatingControls={recenterButton}
          topContent={
            <>
              <NetworkBanner testID="corrida-network-banner" />
              <RideTopBar label="Embarque" address={pickupAddress} neighborhood={pickupNeighborhood} onMore={handleMoreOptions} testID="corrida-topo" />
            </>
          }
          onPanelHeightChange={setPanelHeight}
          onTopHeightChange={setTopHeight}
          phaseKey="arrived"
          footer={
            loading ? undefined : (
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
            )
          }
          testID="corrida-frame"
        >
          {loading ? (
            <View style={styles.loading} testID="corrida-carregando">
              <LoadingSkeleton variant="line" width={160} />
              <LoadingSkeleton variant="block" height={88} />
            </View>
          ) : (
            <>
              {/* "Aguardando há X" vivia no `support` do `PanelScreen` — some junto com ele na troca pro
                  `MapFrame` (sem título/apoio próprio); vira uma legenda normal aqui dentro do painel. */}
              <Text style={styles.arrivedWaiting} testID="corrida-aguardando">
                Aguardando há {formatElapsedClock(elapsedSinceArrival)}
              </Text>
              {/* D-12: o PIN de embarque aparece SEMPRE no estado "chegou" (ficha M08 §2/§5), e antes dos endereços: é o que
                  falta para a corrida começar. Destaque da tela (docs/visual-seis-regras.md §1, "Embarque → código
                  digitado"): `PickupCodeField` mostra os dígitos em 48, nunca com um "0000" sugerindo a resposta certa
                  (achado real da Íris) — os espaços vazios ficam com "-" (nunca "·": vira tofu na Plus Jakarta Sans,
                  fora do charset — ver `licoes-tipografia-plus-jakarta-sans.md`), nunca um dígito. `inputRef` é pra onde o
                  foco vai quando a resposta é "código incorreto". */}
              <View testID="corrida-codigo-embarque">
                <PickupCodeField
                  length={4}
                  value={code}
                  onChangeText={(text) => {
                    setCode(text);
                    setCodeError(undefined); // qualquer edição nova limpa o erro anterior, como um campo normal
                  }}
                  error={Boolean(codeError)}
                  inputRef={codeInputRef}
                  testID="corrida-codigo"
                  {...(codeError ? { errorMessage: codeError } : { helperText: 'Peça o código ao passageiro.' })}
                />
              </View>

              {passengerRow}

              {actionAlert}
              {rateLimited ? (
                <InlineAlert tone="danger" message="Muitas tentativas. Fale com o suporte." testID="corrida-bloqueado">
                  <SecondaryButton flat label="Ir para o suporte" onPress={handleSupport} testID="corrida-bloqueado-suporte" />
                </InlineAlert>
              ) : null}
              {mockBadge}
            </>
          )}
        </MapFrame>

        <MoreOptionsSheet
          visible={moreOptionsVisible}
          onClose={() => setMoreOptionsVisible(false)}
          onCancelRide={handleOpenCancelDialog}
          {...emergencyProps}
          onSupport={handleSupport}
          testID="corrida-mais-opcoes"
        />
        {cancelDialogElement}
      </AppShell>
    );
  }

  const tripMapLabel = `Mapa do embarque até ${destinationLabel}`;
  // O número que manda na tela (docs/visual-seis-regras.md §1): minutos até o ponto, em 48 — mesma
  // ideia do trecho até o embarque, acima.
  const tripDistanceLabel = isMock
    ? formatDistanceKm(MOCK_TRIP_DISTANCE_M)
    : remaining !== null
      ? formatRemainingDistance(remaining.distanceRemainingM)
      : null;
  const tripHeroLabel = isMock ? 'Corrida em andamento' : remaining !== null ? 'Até o destino' : 'Até o destino, em linha reta';
  // Verde com texto branco (pedido do dono, 31/12/2026), igual com ou sem o modo navegação.
  const finishButtonProps = {
    label: 'Finalizar corrida',
    onPress: () => setFinishDialogVisible(true),
    disabled: offline,
    size: 'prominent' as const,
    accessibilityLabel: offline ? 'Finalizar corrida, indisponível: sem conexão' : 'Finalizar corrida',
    testID: 'finish-ride-button',
  };
  const finishButton = (
    <SuccessButton icon={<Check size={20} color={theme.role.onFill} strokeWidth={1.75} />} {...finishButtonProps} />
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
      success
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
              carCamera={carCamera}
              cameraReleased={showRecenter}
              onCameraReleased={handleCameraReleased}
              accessibilityLabel={tripMapLabel}
              attributionOffsetBottom={panelHeight + 8}
              fitPadding={fitPadding}
              testID="corrida-mapa-navegacao"
            />
          }
          mapFloatingControls={
            <View style={styles.navFloatingControls}>
              <RideChatButton testID="corrida-conversa" />
              <VoiceToggleButton muted={voiceMuted} onPress={toggleVoiceMuted} testID="corrida-voz" />
              {recenterButton}
            </View>
          }
          topContent={
            <>
              <NetworkBanner testID="corrida-network-banner" />
              <NavigationTopBar current={navCurrentManeuver} next={navNextManeuver} state={navTopState} onMore={handleMoreOptions} testID="corrida-navegacao-topo" />
            </>
          }
          onPanelHeightChange={setPanelHeight}
          onTopHeightChange={setTopHeight}
          phaseKey="in_progress-navegando"
          testID="corrida-frame"
        >
          {/* Mesma razão do bloco en_route-navegando acima: sem `footer` separado, `NavigationFooter`
              é o único `children` — evita a peça principal do `MapFrame` nascer vazia. */}
          <NavigationFooter
            etaMs={navEtaMs}
            durationRemainingS={remaining?.durationRemainingS ?? null}
            distanceRemainingM={remaining?.distanceRemainingM ?? null}
            onExit={handleExitNavigation}
            actionButton={finishButton}
            badge={mockBadge}
            testID="corrida-navegacao-rodape"
          />
        </MapFrame>
        <MoreOptionsSheet
          visible={moreOptionsVisible}
          onClose={() => setMoreOptionsVisible(false)}
          {...emergencyProps}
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
            carCamera={carCamera}
            cameraReleased={showRecenter}
            onCameraReleased={handleCameraReleased}
            accessibilityLabel={tripMapLabel}
            attributionOffsetBottom={panelHeight + 8}
            fitPadding={fitPadding}
            testID="corrida-mapa-mapbox"
          />
        }
        mapFloatingControls={recenterButton}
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
            <RideActionRow testID="corrida-acoes">
              <PrimaryButton
                flat
                compactPadding
                label="Navegar"
                accessibilityLabel="Navegar até o destino"
                icon={<Navigation size={20} color={theme.role.ctaText} strokeWidth={1.75} />}
                onPress={handleEnterNavigation}
                testID="navigate-destination-button"
              />
              <SuccessButton
                icon={<Check size={20} color={theme.role.onFill} strokeWidth={1.75} />}
                {...finishButtonProps}
                compactPadding
                label="Finalizar"
              />
            </RideActionRow>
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
            {estimate !== null ? (
              <EtaMetric
                key="destino"
                label={tripHeroLabel}
                distance={tripDistanceLabel ?? undefined}
                estimate={estimate}
                unknown="—"
                leg="trip"
                boardedAt={trip?.startedAt}
                testID="corrida-distancia-destino"
              />
            ) : (
              <HeroMetric
                label={tripHeroLabel}
                value={destinationDistanceM === null ? 'Buscando a sua posição…' : formatStraightLine(destinationDistanceM)}
                testID="corrida-distancia-destino"
              />
            )}
            {/* Mesmo limiar do trecho "en_route" acima — mesma colisão com a atribuição do Mapbox em janela baixa. */}
            {height >= 640 ? (
              <RouteProgressBar
                originLabel="Embarque"
                originKind="passenger"
                destinationLabel={destinationLabel}
                destinationKind="destination"
                progress={routeProgress}
                testID="corrida-trajeto"
              />
            ) : null}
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
        {...emergencyProps}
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
  // Grade de 8 (docs/visual-seis-regras.md §2) — era 12.
  loading: { gap: theme.spacing['4'] },
  footer: { gap: theme.spacing['4'] },
  arrivalHint: { color: theme.role.textSecondary, ...textStyle('regular', 'small'), textAlign: 'center' },
  arrivedWaiting: { color: theme.role.textSecondary, ...textStyle('regular', 'small'), ...tabularNums },
  navFloatingControls: { alignItems: 'flex-end', gap: theme.spacing['2'] },
  passengerRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'] },
  passengerName: { flex: 1, color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
});
