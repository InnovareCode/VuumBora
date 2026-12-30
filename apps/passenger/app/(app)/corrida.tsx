import { useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { isRideCancellable } from '@vuumbora/domain/passenger';
import { AppShell, ConfirmDialog, DangerButton, FooterActions, InlineAlert, NetworkBanner, theme, textStyle, tokens, useNetworkStatus } from '@vuumbora/ui';
import { EmergencyCallRow } from '../../src/components/ride/EmergencyCallRow';
import { RideMapLayout } from '../../src/components/ride/RideMapLayout';
import { RideRouteMap, type RideRoutePoint } from '../../src/components/ride/RideRouteMap';
import { SearchingPanel } from '../../src/components/ride/SearchingPanel';
import { AssignedDriverPanel, type AssignedDriverSubphase } from '../../src/components/ride/AssignedDriverPanel';
import { InProgressPanel } from '../../src/components/ride/InProgressPanel';
import { useDevRidePhaseOverride, isDevRidePhaseParam } from '../../src/dev/useDevRidePhaseOverride';
import { passengerRide } from '../../src/ride/passengerRideClient';
import { describeRequestProblem } from '../../src/ride/requestProblems';
import { useRideConnectionWarning } from '../../src/ride/useRideConnectionWarning';
import { useElapsedSeconds } from '../../src/utils/useElapsedSeconds';
import { useRideRequestStore } from '../../src/store/useRideRequestStore';

interface MapPoint {
  readonly latitude: number;
  readonly longitude: number;
}

/**
 * Ponto entre `a` e `b` em linha reta, na fração `t` (sem recorte — `t>1` extrapola PASSADO `b`,
 * `t<0` fica ANTES de `a`) — só para o marcador do VEÍCULO em modo `simulated` (A6): não existe
 * `DriverPositionPort` real para o passageiro ainda (`docs/mapbox.md`), então a posição do carro é
 * sempre fabricada enquanto `simulated` for verdade — nunca em `http` (ali o marcador de veículo
 * simplesmente não aparece). Quem chama recorta para `[0,1]` quando o uso pedir (ex. progresso).
 */
function interpolate(a: MapPoint, b: MapPoint, t: number): MapPoint {
  return { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t };
}

/** Origem (verde) + destino (coral) — só os pontos que existirem de verdade. */
function buildPoints(originPoint: MapPoint | undefined, destinationPoint: MapPoint | undefined): RideRoutePoint[] {
  const points: RideRoutePoint[] = [];
  if (originPoint) points.push({ id: 'origin', coordinate: originPoint, color: tokens.color.map.pickup });
  if (destinationPoint) points.push({ id: 'destination', coordinate: destinationPoint, color: tokens.color.map.destination });
  return points;
}

/** Abaixo desta altura, com o mapa inteiro, a placa do carro ficava atrás do rodapé fixo (Íris, 320×568, 30/12/2026). */
const SHORT_WINDOW = 700;

/**
 * `/corrida` — P07 (buscando) + P08 (motorista a caminho/chegou) + P09 (em andamento) numa
 * rota só, com estados (PP-10, `docs/fichas-de-tela/README.md`). Substitui as antigas
 * `buscando.tsx`/`a-caminho.tsx`/`em-andamento.tsx`, que se redirecionavam entre si — o mapa
 * (`RideMapLayout`) não é desmontado nem remontado entre fases, só o conteúdo do painel troca.
 *
 * D-32: sem cabeçalho e sem seta de voltar em NENHUM estado — em corrida ativa não se volta
 * para a escolha de categoria/destino. No Android, o botão físico de voltar MINIMIZA o app
 * (`BackHandler.exitApp`) em vez de navegar para a tela anterior da pilha.
 *
 * Mapa real (A6, 03/12/2026): `RideRouteMap` substitui o fundo ilustrativo nas 3 fases de
 * rastreio (busca/a-caminho/em-andamento) — origem e destino são SEMPRE reais (vêm do pedido);
 * o veículo só aparece quando `simulated` (`interpolate`, acima).
 */
export default function RideScreen() {
  const { devPhase } = useLocalSearchParams<{ devPhase?: string }>();
  useDevRidePhaseOverride();

  const phase = useRideRequestStore((state) => state.phase);
  const tripId = useRideRequestStore((state) => state.tripId);
  const origin = useRideRequestStore((state) => state.origin);
  const destination = useRideRequestStore((state) => state.destination);
  const requestedQuote = useRideRequestStore((state) => state.requestedQuote);
  const categoryInfo = useRideRequestStore((state) => state.categoryInfo);
  const assignedDriver = useRideRequestStore((state) => state.assignedDriver);
  const pickupCode = useRideRequestStore((state) => state.pickupCode);
  const pickupEtaMinutes = useRideRequestStore((state) => state.pickupEtaMinutes);
  const tripEtaMinutes = useRideRequestStore((state) => state.tripEtaMinutes);
  const tripProgressPercent = useRideRequestStore((state) => state.tripProgressPercent);
  const cancelSearch = useRideRequestStore((state) => state.cancelSearch);
  const dismissRide = useRideRequestStore((state) => state.dismissRide);
  const requestError = useRideRequestStore((state) => state.requestError);
  const refreshQuote = useRideRequestStore((state) => state.refreshQuote);

  const [confirmVisible, setConfirmVisible] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);
  const online = useNetworkStatus();
  const { height: windowHeight } = useWindowDimensions();
  // Ponto REAL (vem do pedido) — `undefined` só se alguém chegar aqui sem corrida ativa (o efeito
  // de redirecionamento abaixo já cobre esse caso; aqui é só defesa para o `RideRouteMap`).
  const originPoint: MapPoint | undefined = origin?.point;
  const destinationPoint: MapPoint | undefined = destination?.point;
  // M5/C9: a busca, o motorista atribuído e o progresso só são DE DEMONSTRAÇÃO em modo mock — em
  // `http` a corrida é real e os selos `MockBadge` correspondentes somem.
  const simulated = passengerRide.mode === 'mock';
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

  const searching = phase === 'searching_driver' || phase === 'requested';
  const elapsedSearchSeconds = useElapsedSeconds(searching);
  const arrived = phase === 'driver_arrived';
  const waitingSeconds = useElapsedSeconds(arrived);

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

  if (phase === 'failed' || phase === 'cancelled') {
    return (
      <AppShell padded={false} scroll testID="ride-screen-outcome">
        <RideMapLayout mapAccessibilityLabel="Mapa ilustrativo, corrida encerrada">
          <NetworkBanner testID="ride-network-banner" />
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
        </RideMapLayout>
      </AppShell>
    );
  }

  if (searching) {
    return (
      <AppShell
        padded={false}
        scroll
        testID="ride-screen-searching"
        footer={
          // Mesma solução da P08 (achado da Íris, onda 4): "Cancelar pedido" ficava abaixo da
          // dobra em 320px dentro do conteúdo que rola.
          <FooterActions testID="searching-footer">
            {cancelFailedAlert}
            <DangerButton
              label="Cancelar pedido"
              onPress={handleCancelPress}
              loading={cancelling}
              disabled={!online || cancelling}
              accessibilityLabel={online ? 'Cancelar pedido de corrida' : 'Cancelar pedido de corrida, indisponível: sem conexão'}
              testID="cancel-search-button"
            />
            {!online ? <Text style={footerStyles.offlineHint}>Sem conexão</Text> : null}
          </FooterActions>
        }
      >
        <RideMapLayout
          mapAccessibilityLabel={`Mapa da rota de ${origin?.address ?? 'sua localização atual'} até ${destination?.address ?? 'o destino'}`}
          mapBackground={
            <RideRouteMap
              points={buildPoints(originPoint, destinationPoint)}
              accessibilityLabel={`Mapa da rota de ${origin?.address ?? 'sua localização atual'} até ${destination?.address ?? 'o destino'}`}
              testID="searching-map"
            />
          }
        >
          <NetworkBanner testID="ride-network-banner" forceVisible={connectionWarning} />
          <SearchingPanel
            status="searching"
            origin={origin}
            destination={destination}
            quote={requestedQuote}
            categoryInfo={categoryInfo}
            elapsedSeconds={elapsedSearchSeconds}
            driverCancelledNotice={driverCancelledNotice}
            onRetry={handleRetry}
            onBackHome={handleBackHome}
            simulated={simulated}
            testID="searching-panel"
          />
        </RideMapLayout>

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
      <AppShell
        padded={false}
        scroll
        testID="ride-screen-in-progress"
        footer={
          // "Ligar 190" no MESMO rodapé fixo da P08 (ressalva da Íris, portão da onda 4): dentro do painel que rola, a
          // faixa "Sem conexão" o empurrava para baixo da dobra a 320 — e sem rede é justamente quando ele mais importa.
          <FooterActions testID="in-progress-footer">
            <EmergencyCallRow tripId={tripId} testID="in-progress-emergency-row" />
          </FooterActions>
        }
      >
        <RideMapLayout
          mapAccessibilityLabel={`Rota até ${destination?.address ?? 'o destino'}${simulated ? ' (posição do veículo simulada)' : ''}`}
          mapBackground={
            <RideRouteMap
              points={[
                ...buildPoints(originPoint, destinationPoint),
                ...(simulated && originPoint && destinationPoint
                  ? [
                      {
                        id: 'vehicle',
                        coordinate: interpolate(originPoint, destinationPoint, Math.min(1, Math.max(0, (tripProgressPercent ?? 0) / 100))),
                        color: tokens.color.map.userLocation,
                      },
                    ]
                  : []),
              ]}
              accessibilityLabel={`Rota até ${destination?.address ?? 'o destino'}${simulated ? ' (posição do veículo simulada)' : ''}`}
              testID="in-progress-map"
            />
          }
        >
          <NetworkBanner testID="ride-network-banner" forceVisible={connectionWarning} />
          <InProgressPanel
            driver={assignedDriver}
            destinationAddress={destination?.address}
            tripProgressPercent={tripProgressPercent}
            tripEtaMinutes={tripEtaMinutes}
            testID="in-progress-panel"
          />
        </RideMapLayout>
      </AppShell>
    );
  }

  // driver_assigned | driver_en_route | driver_arrived
  const subphase = phase as AssignedDriverSubphase;
  const cancellable = isRideCancellable(phase);
  return (
    <AppShell
      padded={false}
      scroll
      testID="ride-screen-assigned"
      footer={
        // "Ligar 190" e "Cancelar corrida" num rodapé FIXO (G-11-like, achado da Íris onda 4):
        // com o bloco do código de embarque, os dois ficavam abaixo da dobra em 320-390px no
        // estado "chegou" dentro do conteúdo que rola.
        <FooterActions testID="assigned-driver-footer">
          <EmergencyCallRow tripId={tripId} testID="assigned-driver-emergency-row" />
          {cancellable ? (
            <>
              {cancelFailedAlert}
              <DangerButton
                label="Cancelar corrida"
                onPress={handleCancelPress}
                loading={cancelling}
                disabled={!online || cancelling}
                accessibilityLabel={online ? 'Cancelar corrida com motorista a caminho' : 'Cancelar corrida, indisponível: sem conexão'}
                testID="cancel-ride-button"
              />
              {!online ? <Text style={footerStyles.offlineHint}>Sem conexão</Text> : null}
            </>
          ) : null}
        </FooterActions>
      }
    >
      <RideMapLayout
        mapAccessibilityLabel={
          subphase === 'driver_arrived'
            ? `Mapa: motorista no local de embarque${simulated ? ' (posição simulada)' : ''}`
            : `Mapa: motorista a caminho do embarque${simulated ? ' (posição simulada)' : ''}`
        }
        // Mapa menor no "chegou" (achado da Íris, onda 4): o carro já está parado — o código de
        // embarque vale mais que o mapa aqui, e o painel precisa do espaço pra "Ligar 190" e
        // "Cancelar corrida" (rodapé fixo) não cobrirem o cartão do código em 320-390px.
        compactMap={subphase === 'driver_arrived' || windowHeight < SHORT_WINDOW}
        mapBackground={
          <RideRouteMap
            points={[
              ...buildPoints(originPoint, undefined),
              ...(simulated && originPoint && destinationPoint
                ? [
                    {
                      id: 'vehicle',
                      // "Chegou": o carro É o ponto de embarque. Antes disso: um pouco ANTES da
                      // origem, na direção oposta ao destino (`t` negativo) — só para parecer que
                      // vem de fora, nunca o caminho de verdade (que não existe sem Directions).
                      coordinate: subphase === 'driver_arrived' ? originPoint : interpolate(destinationPoint, originPoint, 1.15),
                      color: tokens.color.map.userLocation,
                    },
                  ]
                : []),
            ]}
            accessibilityLabel={
              subphase === 'driver_arrived'
                ? `Mapa: motorista no local de embarque${simulated ? ' (posição simulada)' : ''}`
                : `Mapa: motorista a caminho do embarque${simulated ? ' (posição simulada)' : ''}`
            }
            testID="assigned-map"
          />
        }
      >
        <NetworkBanner testID="ride-network-banner" forceVisible={connectionWarning} />
        <AssignedDriverPanel
          subphase={subphase}
          driver={assignedDriver}
          pickupEtaMinutes={pickupEtaMinutes}
          embarkCode={pickupCode}
          waitingSeconds={waitingSeconds}
          simulated={simulated}
          testID="assigned-driver-panel"
        />
      </RideMapLayout>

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

const footerStyles = StyleSheet.create({
  offlineHint: { color: theme.role.textMuted, ...textStyle('regular', 'caption'), textAlign: 'center' },
});
