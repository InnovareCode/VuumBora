import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { decodePolyline, type TripId } from '@vuumbora/domain';
import { isRideCancellable } from '@vuumbora/domain/passenger';
import { AppShell, ConfirmDialog, DangerButton, InlineAlert, MARKER_FIT_MARGIN, NetworkBanner, RecenterButton, useMapCamera, theme, textStyle, tokens, useNetworkStatus, MapFrame } from '@vuumbora/ui';
import { EmergencyCallRow } from '../../src/components/ride/EmergencyCallRow';
import { RideRouteMap, type RideRoutePoint } from '../../src/components/ride/RideRouteMap';
import { SafetyAlertNotice } from '../../src/components/ride/SafetyAlertNotice';
import { SearchingPanel } from '../../src/components/ride/SearchingPanel';
import { AssignedDriverPanel, type AssignedDriverSubphase } from '../../src/components/ride/AssignedDriverPanel';
import { InProgressPanel } from '../../src/components/ride/InProgressPanel';
import { useDevRidePhaseOverride, isDevRidePhaseParam } from '../../src/dev/useDevRidePhaseOverride';
import { useNotificationsOff } from '../../src/notifications/useNotificationsOff';
import { useNearbyDrivers } from '../../src/geo/useNearbyDrivers';
import { passengerRide } from '../../src/ride/passengerRideClient';
import { describeRequestProblem } from '../../src/ride/requestProblems';
import { useRideChatContext } from '../../src/ride/rideChat';
import { useSafetyAlert } from '../../src/ride/useSafetyAlert';
import { useRideConnectionWarning } from '../../src/ride/useRideConnectionWarning';
import { useScreenAwake } from '../../src/utils/useScreenAwake';
import { useElapsedSeconds } from '../../src/utils/useElapsedSeconds';
import { useRideRequestStore } from '../../src/store/useRideRequestStore';

interface MapPoint {
  readonly latitude: number;
  readonly longitude: number;
}

/**
 * Ponto entre `a` e `b` em linha reta, na fração `t` (sem recorte — `t>1` extrapola PASSADO `b`,
 * `t<0` fica ANTES de `a`) — só para o marcador do VEÍCULO em modo `simulated` (A6): ali a posição do carro é
 * fabricada só enquanto `simulated` for verdade — em `http` ela é a posição real (`vehiclePoint`). Quem chama recorta para `[0,1]` quando o uso pedir (ex. progresso).
 */
function interpolate(a: MapPoint, b: MapPoint, t: number): MapPoint {
  return { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t };
}

/** "Chegou": motorista e embarque no mesmo ponto — desloca só o DESENHO do carro pra não cobrir a
 *  pessoa (ver `RideRoutePoint.nudge`). Pra direita (a pessoa fica à esquerda, como já era antes
 *  do carro "entrar por cima" dela) e um pouco pra baixo (o carro é mais baixo que a pessoa). */
const ARRIVED_VEHICLE_NUDGE = { x: 58, y: 8 } as const;

/** Ver comentário de `fitPadding` mais abaixo — ausente em `apps/driver` (só 1 marcador lá). */
const NEARBY_SPREAD_BUFFER = theme.spacing['10'];

/** O carro na posição real do motorista. `fit`: entra no enquadramento. `nudge`: só pixel na tela,
 *  nunca a coordenada — ver `RideRoutePoint.nudge`. */
function vehiclePoint(coordinate: MapPoint, fit: boolean, nudge?: { readonly x: number; readonly y: number }): RideRoutePoint {
  return { id: 'vehicle', coordinate, color: tokens.color.map.route, kind: 'driver', fit, ...(nudge ? { nudge } : {}) };
}

/** Origem (verde) + destino (coral) — só os pontos que existirem de verdade. */
function buildPoints(originPoint: MapPoint | undefined, destinationPoint: MapPoint | undefined): RideRoutePoint[] {
  const points: RideRoutePoint[] = [];
  if (originPoint) points.push({ id: 'origin', coordinate: originPoint, color: tokens.color.map.pickup, kind: 'passenger' });
  if (destinationPoint) points.push({ id: 'destination', coordinate: destinationPoint, color: tokens.color.map.destination, kind: 'destination' });
  return points;
}

/**
 * `/corrida` — P07 (buscando) + P08 (motorista a caminho/chegou) + P09 (em andamento) numa
 * rota só, com estados (PP-10, `docs/fichas-de-tela/README.md`), na moldura "mapa e painel"
 * (`docs/layout-mapa-painel.md`, aprovada pelo dono em 30/12/2026): mapa em tela cheia, painel
 * flutuante embaixo — `MapFrame` substitui o antigo `RideMapLayout` (mapa fixo no topo + painel
 * colado nas bordas). O mapa (`RideRouteMap`) não é desmontado nem remontado entre fases, só o
 * conteúdo do painel troca.
 *
 * D-32: sem cabeçalho e sem seta de voltar em NENHUM estado — em corrida ativa não se volta
 * para a escolha de categoria/destino. No Android, o botão físico de voltar MINIMIZA o app
 * (`BackHandler.exitApp`) em vez de navegar para a tela anterior da pilha.
 *
 * "Ligar 190" e "Cancelar corrida" lado a lado (ficha §"Buscando...": ao lado; cor desde
 *   `docs/visual-seis-regras.md` "Botões na cor da marca", 31/12/2026, "Ligar 190" em contorno amarelo): os dois vivem
 * no RODAPÉ do painel (`MapFrame footer`, sempre visível, nunca dentro da rolagem) — mesma razão
 * da versão anterior (`FooterActions`): achado da Íris (onda 4), "abaixo da dobra em 320–390px".
 */
export default function RideScreen() {
  const { devPhase } = useLocalSearchParams<{ devPhase?: string }>();
  useDevRidePhaseOverride();

  const phase = useRideRequestStore((state) => state.phase);
  const tripId = useRideRequestStore((state) => state.tripId);
  const safetyAlert = useSafetyAlert(tripId);
  const origin = useRideRequestStore((state) => state.origin);
  const destination = useRideRequestStore((state) => state.destination);
  const requestedQuote = useRideRequestStore((state) => state.requestedQuote);
  const categoryInfo = useRideRequestStore((state) => state.categoryInfo);
  const assignedDriver = useRideRequestStore((state) => state.assignedDriver);
  const pickupCode = useRideRequestStore((state) => state.pickupCode);
  const pickupEtaMinutes = useRideRequestStore((state) => state.pickupEtaMinutes);
  const pickupDistanceM = useRideRequestStore((state) => state.pickupDistanceM);
  const liveLine = useRideRequestStore((state) => state.routeLine);
  const tripEtaMinutes = useRideRequestStore((state) => state.tripEtaMinutes);
  const tripProgressPercent = useRideRequestStore((state) => state.tripProgressPercent);
  const eta = useRideRequestStore((state) => state.eta);
  const tripDistanceM = useRideRequestStore((state) => state.tripDistanceM);
  const boardedAt = useRideRequestStore((state) => state.boardedAt);
  const tripDurationS = useRideRequestStore((state) => state.quoteRoute?.durationS ?? state.tripDurationS);
  const driverPoint = useRideRequestStore((state) => state.driverPoint);
  const quoteRoute = useRideRequestStore((state) => state.quoteRoute);
  const cancelSearch = useRideRequestStore((state) => state.cancelSearch);
  const dismissRide = useRideRequestStore((state) => state.dismissRide);
  const requestError = useRideRequestStore((state) => state.requestError);
  const refreshQuote = useRideRequestStore((state) => state.refreshQuote);

  const [confirmVisible, setConfirmVisible] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);
  const [panelHeight, setPanelHeight] = useState(0);
  const [topHeight, setTopHeight] = useState(0);
  const online = useNetworkStatus();
  const notificationsOff = useNotificationsOff();
  // Ponto REAL (vem do pedido) — `undefined` só se alguém chegar aqui sem corrida ativa (o efeito
  // de redirecionamento abaixo já cobre esse caso; aqui é só defesa para o `RideRouteMap`).
  const withDriver = phase === 'driver_assigned' || phase === 'driver_en_route' || phase === 'driver_arrived' || phase === 'in_progress';
  useRideChatContext(
    withDriver && assignedDriver && tripId
      ? { tripId: tripId as TripId, title: assignedDriver.name, subtitle: `${assignedDriver.vehicleModel} ${assignedDriver.vehicleColor} · ${assignedDriver.plate}` }
      : null,
  );
  const originPoint: MapPoint | undefined = origin?.point;
  const destinationPoint: MapPoint | undefined = destination?.point;
  // M5/C9: a busca, o motorista atribuído e o progresso só são DE DEMONSTRAÇÃO em modo mock — em
  // `http` a corrida é real e os selos `MockBadge` correspondentes somem.
  const simulated = passengerRide.mode === 'mock';
  // Rota que a cotação já trouxe (só em memória): vale na viagem até a primeira posição do motorista.
  const quoteLine = useMemo(() => (quoteRoute ? decodePolyline(quoteRoute.polyline) : undefined), [quoteRoute]);
  // "Sem conexão" por queda do CANAL de tempo real (servidor reiniciou, sessão substituída) — diferente de
  // `online` (conectividade do aparelho). Nunca dispara em modo mock (sem canal de verdade).
  const connectionWarning = useRideConnectionWarning();

  // "O motorista cancelou, estamos procurando outro" (ficha P07 §5): detectado comparando a
  // fase ANTERIOR (tinha motorista atribuído) com a ATUAL (voltou para `searching_driver`) —
  // é a MESMA transição que `trip-lifecycle.ts` já produz quando o ATOR motorista cancela
  // antes do embarque, só que o simulador local nunca a dispara hoje (ver `rideSimulator.ts`).
  const previousPhaseRef = useRef(phase);
  const [driverCancelledNotice, setDriverCancelledNotice] = useState(false);
  useEffect(() => {
    const previous = previousPhaseRef.current;
    const wasAssigned = previous === 'driver_assigned' || previous === 'driver_en_route' || previous === 'driver_arrived';
    if (wasAssigned && phase === 'searching_driver') setDriverCancelledNotice(true);
    else if (phase !== 'searching_driver') setDriverCancelledNotice(false);
    previousPhaseRef.current = phase;
  }, [phase]);

  // O mapa segue o carro (escolha em Aparência); arrastar solta, "Recentralizar" volta a seguir. Fase nova começa seguindo.
  const followCar = useMapCamera() === 'follow';
  const [cameraReleased, setCameraReleased] = useState(false);
  useEffect(() => setCameraReleased(false), [phase]);
  const handleCameraReleased = () => setCameraReleased(true);
  const following = followCar && !simulated && driverPoint !== undefined;
  const recenterButton = following && cameraReleased ? <RecenterButton onPress={() => setCameraReleased(false)} testID="ride-recenter" /> : undefined;

  const searching = phase === 'searching_driver' || phase === 'requested';
  const elapsedSearchSeconds = useElapsedSeconds(searching);
  const nearby = useNearbyDrivers(originPoint, searching);
  const arrived = phase === 'driver_arrived';
  const waitingSeconds = useElapsedSeconds(arrived);
  useScreenAwake(searching || arrived || phase === 'driver_assigned' || phase === 'driver_en_route' || phase === 'in_progress');

  // Android: minimiza o app em vez de navegar pra tela anterior da pilha (D-32) — nunca
  // registrado no web (react-native-web não suporta `BackHandler`, ver
  // `ConsentReacceptScreen.tsx`).
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      BackHandler.exitApp();
      return true;
    });
    return () => subscription.remove();
  }, []);

  // Pendente de aplicar (devPhase ainda em voo, `useDevRidePhaseOverride`): sem isso, uma tela
  // aberta direto em `/corrida?devPhase=...` (sem passar por `requestRide`) seria mandada pra
  // Home antes do atalho de captura terminar de montar a corrida.
  const devPhasePending = __DEV__ && typeof devPhase === 'string' && isDevRidePhaseParam(devPhase);

  useEffect(() => {
    if (devPhasePending) return;
    if (phase === 'completed') {
      router.replace('/concluida');
      return;
    }
    if (phase === 'draft' || phase === 'quoted') {
      router.replace('/');
      return;
    }
    if ((phase === 'driver_assigned' || phase === 'driver_en_route' || phase === 'driver_arrived' || phase === 'in_progress') && !assignedDriver) {
      router.replace('/');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, assignedDriver, devPhasePending]);

  function handleCancelPress() {
    setConfirmVisible(true);
  }

  function handleConfirmCancel() {
    setConfirmVisible(false);
    if (cancelling) return;
    setCancelling(true);
    setCancelFailed(false);
    void cancelSearch().then((cancelled) => {
      setCancelling(false);
      if (cancelled) router.replace('/');
      else setCancelFailed(true); // a corrida continua valendo: a tela fica onde está e avisa
    });
  }

  const cancelFailedAlert = cancelFailed ? (
    <InlineAlert tone="danger" title="Não conseguimos cancelar." message="Sua corrida continua valendo. Tente de novo." announce testID="cancel-failed-alert" />
  ) : null;

  function handleRetry() {
    dismissRide();
    refreshQuote();
    router.replace('/categoria');
  }

  function handleBackHome() {
    dismissRide();
    router.replace('/');
  }

  // Enquadramento dos pinos (ficha §8: "entre o topo e o painel", longe dele e do topo) — altura
  // REAL medida (`onTopHeightChange`/`onPanelHeightChange` do `MapFrame`, não um chute de spacing)
  // mais `MARKER_FIT_MARGIN`: a folga que falta pra conta de altura de CHROME sozinha não cortar o
  // ícone, que se desenha ACIMA/ABAIXO do ponto geográfico (mesmo padrão já usado em
  // `apps/driver/app/(app)/corrida.tsx`). Achado do dono em zoom, 31/12/2026, 320×568: mesmo com o
  // painel medido, pessoa e carro ainda nasciam atrás do painel.
  //
  // `NEARBY_SPREAD_BUFFER` (mesma ideia de `categoria.tsx`): só a fase "procurando" usa
  // `useNearbyDrivers` (`fit:false` de propósito), mas o MESMO `fitPadding` é reaproveitado nas
  // outras fases deste arquivo — zoom um pouco mais confortável nelas não piora nada, e evita
  // duplicar o objeto só por causa disso.
  const fitPadding = {
    top: topHeight + MARKER_FIT_MARGIN.top,
    bottom: panelHeight + MARKER_FIT_MARGIN.bottom + NEARBY_SPREAD_BUFFER,
    left: MARKER_FIT_MARGIN.left,
    right: MARKER_FIT_MARGIN.right,
  };
  // "Chegou": o veículo e a origem coincidem (mesmo ponto) — sem teto, o enquadramento de 2 pontos
  // iguais vai ao zoom MÁXIMO do mapa e os ladrilhos daquele nível raramente estão em cache
  // ("mapa fica vazio", achado do dono). 17 ainda mostra o quarteirão, não só uma fachada.
  const MAX_ZOOM_ARRIVED = 17;

  if (phase === 'failed' || phase === 'cancelled') {
    return (
      <AppShell padded={false} testID="ride-screen-outcome">
        <MapFrame
          mapAccessibilityLabel="Mapa, corrida encerrada"
          mapBackground={
            <RideRouteMap
              points={buildPoints(originPoint, destinationPoint)}
              accessibilityLabel="Mapa, corrida encerrada"
              attributionOffsetBottom={panelHeight + 8}
              fitPadding={fitPadding}
              testID="outcome-map"
            />
          }
          onPanelHeightChange={setPanelHeight}
          onTopHeightChange={setTopHeight}
          phaseKey={phase}
          testID="ride-outcome-frame"
        >
          <SearchingPanel
            status={phase}
            origin={origin}
            destination={destination}
            quote={requestedQuote}
            categoryInfo={categoryInfo}
            elapsedSeconds={elapsedSearchSeconds}
            requestProblem={requestError ? describeRequestProblem(requestError) : undefined}
            driverCancelledNotice={false}
            onRetry={handleRetry}
            onBackHome={handleBackHome}
            simulated={simulated}
            testID="ride-outcome-panel"
          />
        </MapFrame>
      </AppShell>
    );
  }

  if (searching) {
    return (
      <AppShell padded={false} testID="ride-screen-searching">
        <MapFrame
          mapAccessibilityLabel={`Mapa da rota de ${origin?.address ?? 'sua localização atual'} até ${destination?.address ?? 'o destino'}`}
          mapBackground={
            <RideRouteMap
              points={[...nearby, ...buildPoints(originPoint, destinationPoint)]}
              routeLine={quoteLine}
              accessibilityLabel={`Mapa da rota de ${origin?.address ?? 'sua localização atual'} até ${destination?.address ?? 'o destino'}`}
              attributionOffsetBottom={panelHeight + 8}
              fitPadding={fitPadding}
              testID="searching-map"
            />
          }
          topContent={<NetworkBanner testID="ride-network-banner" forceVisible={connectionWarning} />}
          onPanelHeightChange={setPanelHeight}
          onTopHeightChange={setTopHeight}
          footer={
            <>
              {cancelFailedAlert}
              <DangerButton
                flat
                label="Cancelar pedido"
                onPress={handleCancelPress}
                loading={cancelling}
                disabled={!online || cancelling}
                accessibilityLabel={online ? 'Cancelar pedido de corrida' : 'Cancelar pedido de corrida, indisponível: sem conexão'}
                testID="cancel-search-button"
              />
              {!online ? <Text style={styles.offlineHint}>Sem conexão</Text> : null}
            </>
          }
          phaseKey="searching"
          testID="ride-searching-frame"
        >
          <SearchingPanel
            status="searching"
            origin={origin}
            destination={destination}
            quote={requestedQuote}
            categoryInfo={categoryInfo}
            elapsedSeconds={elapsedSearchSeconds}
            driverCancelledNotice={driverCancelledNotice}
            notificationsOff={notificationsOff}
            onOpenSettings={() => void Linking.openSettings().catch(() => undefined)}
            onRetry={handleRetry}
            onBackHome={handleBackHome}
            simulated={simulated}
            testID="searching-panel"
          />
        </MapFrame>

        <ConfirmDialog
          visible={confirmVisible}
          title="Cancelar o pedido?"
          description="Você ainda não tem motorista. Cancelar não tem custo."
          confirmLabel="Cancelar pedido"
          cancelLabel="Continuar procurando"
          destructive
          onConfirm={handleConfirmCancel}
          onCancel={() => setConfirmVisible(false)}
          testID="cancel-search-dialog"
        />
      </AppShell>
    );
  }

  const assignedSubphase = phase === 'driver_assigned' || phase === 'driver_en_route' || phase === 'driver_arrived';

  if (!((assignedSubphase || phase === 'in_progress') && assignedDriver)) {
    // `draft`/`quoted`/`requested`/`completed`, ou fase de motorista sem motorista atribuído
    // (acesso direto sem corrida real) — o `useEffect` acima já redireciona (Home ou P10).
    return <AppShell padded={false} testID="ride-screen-redirecting">{null}</AppShell>;
  }

  if (phase === 'in_progress') {
    return (
      <AppShell padded={false} testID="ride-screen-in-progress">
        <MapFrame
          mapAccessibilityLabel={`Rota até ${destination?.address ?? 'o destino'}${simulated ? ' (posição do veículo simulada)' : ''}`}
          mapBackground={
            <RideRouteMap
              points={[
                // Com o carro na tela, o embarque já ficou para trás: o mapa mostra dele até o destino.
                ...buildPoints(driverPoint ? undefined : originPoint, destinationPoint),
                ...(simulated && originPoint && destinationPoint
                  ? [
                      vehiclePoint(interpolate(originPoint, destinationPoint, Math.min(1, Math.max(0, (tripProgressPercent ?? 0) / 100))), true),
                    ]
                  : []),
                ...(!simulated && driverPoint ? [vehiclePoint(driverPoint, true)] : []),
              ]}
              routeLine={liveLine ?? quoteLine}
              follow
              carCamera={following ? { point: driverPoint } : undefined}
              cameraReleased={cameraReleased}
              onCameraReleased={handleCameraReleased}
              accessibilityLabel={`Rota até ${destination?.address ?? 'o destino'}${simulated ? ' (posição do veículo simulada)' : ''}`}
              attributionOffsetBottom={panelHeight + 8}
              fitPadding={fitPadding}
              testID="in-progress-map"
            />
          }
          mapFloatingControls={recenterButton}
          topContent={<NetworkBanner testID="ride-network-banner" forceVisible={connectionWarning} />}
          onPanelHeightChange={setPanelHeight}
          onTopHeightChange={setTopHeight}
          // D-33: o domínio não permite cancelar em `in_progress` — só "Ligar 190" sobra no rodapé.
          footer={
            <>
              <SafetyAlertNotice state={safetyAlert.state} />
              <EmergencyCallRow onCall={safetyAlert.raise} compact testID="in-progress-emergency-row" />
            </>
          }
          phaseKey="in_progress"
          testID="ride-in-progress-frame"
        >
          <InProgressPanel
            driver={assignedDriver}
            destinationAddress={destination?.address}
            tripProgressPercent={tripProgressPercent}
            tripEtaMinutes={tripEtaMinutes}
            eta={eta}
            tripDistanceM={tripDistanceM}
            boardedAt={boardedAt}
            simulated={simulated}
            testID="in-progress-panel"
          />
        </MapFrame>
      </AppShell>
    );
  }

  // driver_assigned | driver_en_route | driver_arrived
  const subphase = phase as AssignedDriverSubphase;
  const cancellable = isRideCancellable(phase);
  return (
    <AppShell padded={false} testID="ride-screen-assigned">
      <MapFrame
        mapAccessibilityLabel={
          subphase === 'driver_arrived'
            ? `Mapa: motorista no local de embarque${simulated ? ' (posição simulada)' : ''}`
            : `Mapa: motorista a caminho do embarque${simulated ? ' (posição simulada)' : ''}`
        }
        mapBackground={
          <RideRouteMap
            points={[
              ...buildPoints(originPoint, undefined),
              ...(simulated && originPoint && destinationPoint
                ? [
                    // "Chegou": o carro É o ponto de embarque. Antes disso: um pouco ANTES da
                    // origem, na direção oposta ao destino (`t` negativo) — só para parecer que
                    // vem de fora, nunca o caminho de verdade (que não existe sem Directions).
                    // `nudge` só na chegada: os dois pinos caem no MESMO ponto geográfico (a pessoa
                    // cobria a logo do carro, achado do dono em zoom, 31/12/2026) — desloca só o
                    // carro, só na TELA, pra abrir os dois sem fingir que ele está noutro lugar.
                    vehiclePoint(
                      subphase === 'driver_arrived' ? originPoint : interpolate(destinationPoint, originPoint, 1.15),
                      true,
                      subphase === 'driver_arrived' ? ARRIVED_VEHICLE_NUDGE : undefined,
                    ),
                  ]
                : []),
              // Na chegada o carro fica no mapa, ao lado da pessoa, sem mexer no enquadramento.
              ...(!simulated && driverPoint
                ? [subphase === 'driver_arrived' ? vehiclePoint(driverPoint, false, ARRIVED_VEHICLE_NUDGE) : vehiclePoint(driverPoint, true)]
                : []),
            ]}
            // O caminho por onde o motorista vem; some na chegada.
            routeLine={subphase === 'driver_arrived' ? undefined : liveLine}
            follow={subphase !== 'driver_arrived'}
            // Quem espera precisa ver o carro E onde ele vai chegar: o zoom abre até caber os dois.
            carCamera={following && subphase !== 'driver_arrived' ? { point: driverPoint, target: originPoint } : undefined}
            cameraReleased={cameraReleased}
            onCameraReleased={handleCameraReleased}
            accessibilityLabel={
              subphase === 'driver_arrived'
                ? `Mapa: motorista no local de embarque${simulated ? ' (posição simulada)' : ''}`
                : `Mapa: motorista a caminho do embarque${simulated ? ' (posição simulada)' : ''}`
            }
            attributionOffsetBottom={panelHeight + 8}
            fitPadding={fitPadding}
            {...(subphase === 'driver_arrived' ? { maxZoomLevel: MAX_ZOOM_ARRIVED } : {})}
            testID="assigned-map"
          />
        }
        mapFloatingControls={subphase === 'driver_arrived' ? undefined : recenterButton}
        topContent={<NetworkBanner testID="ride-network-banner" forceVisible={connectionWarning} />}
        onPanelHeightChange={setPanelHeight}
        onTopHeightChange={setTopHeight}
        footer={
          <>
            {cancelFailedAlert}
            <SafetyAlertNotice state={safetyAlert.state} />
            {/* "Ligar 190" e "Cancelar corrida" lado a lado (ficha §"Buscando..."); "Ligar 190" em contorno amarelo (docs/visual-seis-regras.md, 31/12/2026). */}
            <View style={styles.footerRow}>
              <View style={styles.footerHalf}>
                <EmergencyCallRow onCall={safetyAlert.raise} compact testID="assigned-driver-emergency-row" />
              </View>
              {cancellable ? (
                <View style={styles.footerHalf}>
                  <DangerButton
                    label="Cancelar corrida"
                    onPress={handleCancelPress}
                    loading={cancelling}
                    disabled={!online || cancelling}
                    // Fundo neutro + texto vermelho, sem borda (proposta aprovada 30/12/2026) — e
                    // preenchimento reduzido: ao lado de "Ligar 190" numa metade de 320px, o padrão
                    // já não deixava "Cancelar corrida" inteiro numa linha (medido, Playwright).
                    flat
                    compactPadding
                    accessibilityLabel={online ? 'Cancelar corrida com motorista a caminho' : 'Cancelar corrida, indisponível: sem conexão'}
                    testID="cancel-ride-button"
                  />
                </View>
              ) : null}
            </View>
            {!online ? <Text style={styles.offlineHint}>Sem conexão</Text> : null}
          </>
        }
        phaseKey={subphase === 'driver_arrived' ? 'arrived' : 'assigned'}
        testID="ride-assigned-frame"
      >
        <AssignedDriverPanel
          subphase={subphase}
          driver={assignedDriver}
          pickupEtaMinutes={pickupEtaMinutes}
          eta={eta}
          tripDurationS={tripDurationS}
          pickupDistanceM={pickupDistanceM}
          pickupAddress={origin?.address}
          tripId={tripId}
          embarkCode={pickupCode}
          waitingSeconds={waitingSeconds}
          simulated={simulated}
          testID="assigned-driver-panel"
        />
      </MapFrame>

      <ConfirmDialog
        visible={confirmVisible}
        title="Cancelar a corrida?"
        description={
          subphase === 'driver_arrived'
            ? 'O motorista já chegou ao local de embarque. Cancelar não tem custo.'
            : 'O motorista já está a caminho. Cancelar não tem custo.'
        }
        confirmLabel="Cancelar corrida"
        cancelLabel="Manter corrida"
        destructive
        onConfirm={handleConfirmCancel}
        onCancel={() => setConfirmVisible(false)}
        testID="cancel-ride-dialog"
      />
    </AppShell>
  );
}

const styles = StyleSheet.create({
  offlineHint: { color: theme.role.textMuted, ...textStyle('regular', 'caption'), textAlign: 'center' },
  footerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing['2'] },
  // Largura pelo rótulo, não metade a metade: em 320 "Cancelar corrida" não cabe em meia linha.
  footerHalf: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' },
});
