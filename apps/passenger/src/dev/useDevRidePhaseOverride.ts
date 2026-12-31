import { useEffect } from 'react';
import { useLocalSearchParams } from 'expo-router';
import type { GeoPoint, TripStatus } from '@vuumbora/domain';
import { MOCK_SAVED_PLACES } from '../data/mockPlaces';
import { MOCK_ASSIGNED_DRIVER } from '../data/mockDriverAssignment';
import { buildMockReceipt } from '../data/mockTripReceipt';
import { passengerRide } from '../ride/passengerRideClient';
import { useRideRequestStore } from '../store/useRideRequestStore';
import { stopRideSimulation } from '../sim/rideSimulator';
import { devSampleOrigin } from './devGeo';

/**
 * Fases que a captura de tela (`tools/qualidade-tela`) consegue pedir por `?devPhase=` — SÓ
 * `__DEV__`, nunca lido em produção (mesmo padrão de `useDevRideSeed`/`?devAprovado` da M05).
 *
 * Existe porque o simulador real (`rideSimulator.ts`) nunca produz `failed` nem a volta do
 * motorista para a busca (ficha P07 §14: "para a Íris fotografar esses estados, a Lyra precisa
 * de um parâmetro de teste só de desenvolvimento") — sem isto, as capturas de "nenhum
 * motorista", "cancelada por terceiros" e "o motorista cancelou" não existem.
 */
const DEV_RIDE_PHASES = [
  'searching_driver',
  'driver_assigned',
  'driver_en_route',
  'driver_arrived',
  'in_progress',
  'completed',
  'failed',
  'cancelled',
  'driver_cancelled', // sintético: não é uma fase real, ver `applyDevPhase`
] as const;

export type DevRidePhaseParam = (typeof DEV_RIDE_PHASES)[number];

export function isDevRidePhaseParam(value: string): value is DevRidePhaseParam {
  return (DEV_RIDE_PHASES as readonly string[]).includes(value);
}

const MOCK_ASSIGNED_DRIVER_PICKUP_ETA: Record<'driver_assigned' | 'driver_en_route' | 'driver_arrived', number> = {
  driver_assigned: 6,
  driver_en_route: 3,
  driver_arrived: 0,
};

/** Aplica a fase pedida DEPOIS que a corrida real já existe (`requestRide` já rodou e o
 *  simulador já foi parado) — nunca decide por conta própria se a transição "valeria" no
 *  domínio: isto é um atalho de CAPTURA, não uma simulação de regra de negócio. */
const DEV_PICKUP_CODE = '4821';

/** Ponto entre `a` e `b` em linha reta, na fração `t` (sem recorte) — mesma ideia de
 *  `interpolate` em `corrida.tsx` (ali é local ao arquivo, não exportada); duplicada aqui
 *  de propósito, é 2 linhas e só serve a este atalho de captura. */
function devInterpolate(a: GeoPoint, b: GeoPoint, t: number): GeoPoint {
  return { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t };
}

function applyDevPhase(phase: DevRidePhaseParam): void {
  // SÓ existe `control` em modo mock (M5/C9) — `useDevRidePhaseOverride` já devolve antes de chamar
  // isto em `http` (ver o `useEffect` abaixo), este `return` é só o cinto-e-suspensório do TS.
  if (passengerRide.mode !== 'mock') return;
  switch (phase) {
    case 'searching_driver':
      return; // já é o estado logo depois de `requestRide()` + `stopRideSimulation()`
    case 'driver_assigned':
    case 'driver_en_route':
    case 'driver_arrived': {
      // `driverPoint`/`routeLine`: sem isto o mapa mostrava só os ícones, sem a linha até o
      // embarque (achado do dono, 31/12/2026 — "falta a linha da rota do motorista até o
      // passageiro"). O simulador REAL (`rideSimulator.ts`) preenche os dois juntos a cada posição
      // nova (`driverLocationUpdate`); este atalho pula os timers dele e por isso precisa fabricar
      // os dois aqui — mesma extrapolação "vem de fora" que `corrida.tsx` já usa pro ÍCONE do carro
      // (`interpolate(destino, origem, 1.15)`), só que agora também vira a `routeLine` exibida.
      const { origin, destination } = useRideRequestStore.getState();
      const originPoint = origin?.point;
      const destinationPoint = destination?.point;
      const driverPoint =
        phase !== 'driver_arrived' && originPoint && destinationPoint ? devInterpolate(destinationPoint, originPoint, 1.15) : originPoint;
      useRideRequestStore.setState({
        phase,
        assignedDriver: MOCK_ASSIGNED_DRIVER,
        // Atalho de captura: código fixo no formato do contrato (D-12, 4 algarismos).
        pickupCode: DEV_PICKUP_CODE,
        pickupEtaMinutes: MOCK_ASSIGNED_DRIVER_PICKUP_ETA[phase],
        driverPoint,
        routeLine: phase !== 'driver_arrived' && driverPoint && originPoint ? [driverPoint, originPoint] : undefined,
      });
      return;
    }
    case 'in_progress':
      useRideRequestStore.setState({
        phase: 'in_progress',
        assignedDriver: MOCK_ASSIGNED_DRIVER,
        pickupCode: undefined,
        tripProgressPercent: 40,
        tripEtaMinutes: 7,
      });
      return;
    case 'completed': {
      // P10 (`concluida.tsx`) chama este MESMO hook — precisa do recibo que `onCompleted` da
      // store monta de verdade (`buildMockReceipt` a partir da cotação REALMENTE pedida).
      const { requestedQuote, tripId } = useRideRequestStore.getState();
      if (tripId) {
        // `?devRated=1` chama `submitRating` de verdade (M5 §9) — só funciona se a MESMA corrida
        // do mock também estiver em `completed` (senão `rate()` devolve `not_completed`). Anda a
        // cadeia real do grafo (`trip-lifecycle.ts`) em vez de pular — `control.advance` recusa
        // qualquer passo fora dela, igual faria o domínio.
        const path: readonly TripStatus[] = ['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress', 'completed'];
        for (const to of path) {
          passengerRide.control.advance(tripId, to, to === 'driver_assigned' ? MOCK_ASSIGNED_DRIVER.driverId : undefined);
          if (to === 'driver_assigned') {
            // Achado da Íris: sem isto, `historyEntries` fecha SEM `driver` (o mock só anexa o
            // resumo por este chamado, nunca sozinho) — `rate({favorite:true})` acha a corrida,
            // mas não acha QUEM favoritar, e o atalho de captura "mentia" (no fluxo real, com os
            // timers de `rideSimulator.ts` rodando, `setDriverSummary` já era chamado e funcionava).
            passengerRide.control.setDriverSummary(tripId, {
              driverId: MOCK_ASSIGNED_DRIVER.driverId,
              firstName: MOCK_ASSIGNED_DRIVER.name.split(' ')[0] ?? MOCK_ASSIGNED_DRIVER.name,
              plate: MOCK_ASSIGNED_DRIVER.plate,
              vehicleModel: MOCK_ASSIGNED_DRIVER.vehicleModel,
              vehicleColor: MOCK_ASSIGNED_DRIVER.vehicleColor,
              rating: MOCK_ASSIGNED_DRIVER.rating,
            });
          }
        }
      }
      useRideRequestStore.setState({
        phase: 'completed',
        assignedDriver: MOCK_ASSIGNED_DRIVER,
        receipt: requestedQuote ? buildMockReceipt(requestedQuote.priceCents) : undefined,
      });
      return;
    }
    case 'failed': {
      // M5 §9/N14: hoje só existe este motivo (busca esgotada sem motorista). Achado da Íris: sem
      // `control.fail` a corrida do MOCK ficava presa em `searching_driver` enquanto a tela
      // mostrava `failed` só localmente — "Cotar outra categoria" então batia em `409
      // active_trip_exists` (I4: só uma corrida não-terminal por passageiro), porque pro mock a
      // corrida antiga ainda estava viva. `control.fail` termina ELA de verdade (mesma validação
      // de `search_timeout`), e só então `currentTripId` do mock conta como terminal.
      const { tripId } = useRideRequestStore.getState();
      if (tripId) passengerRide.control.fail(tripId, 'no_driver_found');
      useRideRequestStore.setState({ phase: 'failed', assignedDriver: undefined, failureReason: 'no_driver_found' });
      return;
    }
    case 'cancelled':
      useRideRequestStore.setState({ phase: 'cancelled' });
      return;
    case 'driver_cancelled':
      // A MESMA transição real de "motorista cancelou, devolvendo a busca" (`trip-lifecycle.ts`,
      // ator motorista em `driver_assigned`/`driver_en_route` → `searching_driver`) — aplicada em
      // dois passos pra `corrida.tsx` detectar a transição (o efeito que mostra o aviso compara a
      // fase ANTERIOR com a atual) e não achar que é uma busca nova.
      useRideRequestStore.setState({ phase: 'driver_assigned', assignedDriver: MOCK_ASSIGNED_DRIVER });
      Promise.resolve().then(() => {
        useRideRequestStore.setState({ phase: 'searching_driver', assignedDriver: undefined, pickupEtaMinutes: undefined });
      });
      return;
  }
}

/** Resolve quando o predicado for verdadeiro, ou desiste depois de `timeoutMs`. */
function waitForQuote(timeoutMs = 4000): Promise<void> {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      const { quoteStatus } = useRideRequestStore.getState();
      if (quoteStatus === 'ready' || quoteStatus === 'error' || Date.now() > deadline) {
        resolve();
        return;
      }
      setTimeout(check, 30);
    };
    check();
  });
}

/**
 * Espera `onTripCreated` (`rideSimulator.ts`) marcar `tripId` na store, antes de `stopRideSimulation`
 * congelar a simulação — sem isto, o `tripId` nunca chega (a corrida criada pelo `bootstrap` ainda
 * está em voo quando a chamada seguinte mudaria a `generation` e o faria desistir em silêncio). Com
 * `tripId`, a P10 (avaliação/favorito) e o "Ligar 190" desta captura chamam o MESMO contrato que o
 * app chamaria de verdade, não ficam sem efeito.
 */
function waitForTripId(timeoutMs = 4000): Promise<void> {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      const { tripId } = useRideRequestStore.getState();
      if (tripId !== undefined || Date.now() > deadline) {
        resolve();
        return;
      }
      setTimeout(check, 30);
    };
    check();
  });
}

/**
 * `?devPhase=driver_arrived` (etc.) força a corrida direto nessa fase, sem esperar os passos do
 * simulador (`STEP_DELAY_MS` de 2.6s cada) — usa o fluxo REAL (`setDestination` → cotação →
 * `requestRide`) pra ter um `requestedCategory`/preço de verdade na P07, e só então congela
 * (`stopRideSimulation`) e pula pra fase pedida.
 */
export function useDevRidePhaseOverride(): void {
  const { devPhase } = useLocalSearchParams<{ devPhase?: string }>();

  useEffect(() => {
    if (!__DEV__ || !devPhase || !isDevRidePhaseParam(devPhase)) return;
    // SÓ existe `control` em modo mock (M5/C9) — em `http` não há como forçar uma fase sem o
    // despacho real responder, então `?devPhase=` simplesmente não tem efeito.
    if (passengerRide.mode !== 'mock') return;
    // Capturado numa constante com o tipo já estreitado: dentro da função assíncrona abaixo
    // (declarada depois da guarda), o TypeScript não propaga o estreitamento de `devPhase`
    // feito no `if` — ele só vale no escopo síncrono imediato.
    const phaseToApply: DevRidePhaseParam = devPhase;
    let cancelled = false;

    async function run() {
      const state = useRideRequestStore.getState();
      if (!state.destination) {
        const seedDestination = MOCK_SAVED_PLACES[2];
        if (seedDestination) state.setRoute(state.origin ?? devSampleOrigin(), seedDestination);
      }
      await waitForQuote();
      if (cancelled) return;
      const afterQuote = useRideRequestStore.getState();
      if (afterQuote.quoteStatus !== 'ready' || afterQuote.fareQuotes.length === 0) return;
      afterQuote.requestRide();
      await waitForTripId();
      if (cancelled) return;
      stopRideSimulation();
      if (cancelled) return;
      applyDevPhase(phaseToApply);
    }

    run();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devPhase]);
}
