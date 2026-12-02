/**
 * Orquestra a progressão da corrida (P07 → P10) chamando `control` do mock da porta de corrida
 * (`@vuumbora/api-client/passenger`, ver `../ride/passengerRideClient.ts`) — F08b substituiu o
 * simulador local antigo (que chamava `transitionRide` direto) por ESTE adaptador: quem valida
 * cada passo agora é o mesmo domínio que o backend vai usar (`transitionTrip`, por dentro do
 * mock), não uma cópia local.
 *
 * Este módulo NUNCA importa a store (`useRideRequestStore`) — é o que fechou o ciclo de import que
 * o Metro avisava (store ↔ simulador). Em vez disso, `startRideSimulation` recebe os setters que
 * precisa como `callbacks`: a store chama `startRideSimulation(input, callbacks)` passando os
 * próprios `set`/`get` por dentro das funções — zero import de volta para cá.
 *
 * `2600 ms` por etapa, progresso de corrida a cada `500 ms`: a MESMA cadência do simulador antigo,
 * só que agora `setTimeout`/`setInterval` chamam `control.advance`/`control.setDriverSummary` em
 * vez de `transitionRide` (README do pacote, "Trocar o simulador por este mock").
 *
 * A entrada em `searching_driver` continua sendo decidida e aplicada DIRETO pela store, de forma
 * síncrona (`requestRide`, antes de chamar `startRideSimulation`) — não dá para esperar a volta
 * de `port.request` (assíncrono) porque a tela de busca (`/corrida`, `corrida.tsx`) navega para lá no mesmo
 * tapa de botão e redireciona pra Home se a fase ainda não for `searching_driver` no primeiro
 * render. Este módulo só cria a corrida "de verdade" no mock em paralelo (microtask) e, ao
 * terminar, avança o MESMO mock para `searching_driver` antes de assinar — para o mock nunca
 * aparentar atraso em relação à tela, que já mostra a busca.
 *
 * **Ponte de cotação até o M5 (fatia G6).** O preço, a rota e as categorias que a pessoa vê vêm da cotação NOVA
 * (`FareQuotePort`, `src/geo/geoClient.ts`), escolhida na P05 e conferida na P06. Mas `PassengerRidePort.request()` (F08)
 * só aceita o `quoteId` da cotação ANTIGA (`PassengerRidePort.quote()`), que vive noutro mock. Por isso, e só aqui, o
 * simulador pede a cotação antiga PARA O MESMO TRAJETO e usa o `quoteId` da MESMA categoria (`categorySlug`). Nada da
 * cotação antiga (preço, distância, tempo) sai deste módulo nem aparece em tela. Sem a categoria na cotação antiga
 * (desligada entre uma e outra), `onRequestFailed` leva a corrida a `failed`: nunca um fallback para outra categoria.
 * No M5, `POST /v1/trips` recebe o `quoteId` + `signature` da cotação nova e esta ponte some.
 */
import type { Place, TripId, TripStatus } from '@vuumbora/domain';
import type { TripFailureReason } from '@vuumbora/api-client/trip';
import type { MockPassengerRideControl } from '@vuumbora/api-client/passenger';
import { uuid } from 'expo';
import { passengerRide } from '../ride/passengerRideClient';
import { MOCK_ASSIGNED_DRIVER, toAssignedDriverInfo, type AssignedDriverInfo } from '../data/mockDriverAssignment';

export interface RideSimulationInput {
  /** Categoria da cotação NOVA que a pessoa confirmou na P06 — nunca decidida aqui. */
  readonly categorySlug: string;
  readonly origin: Place;
  readonly destination: Place;
  readonly paymentMethodId: string;
  /**
   * `quoteId` da cotação ASSINADA (G6) já confirmada na P06 — só o caminho `http` usa (ver
   * `bootstrapHttp`): é ELE que `POST /v1/trips` espera. O caminho `mock` ignora e pede sua PRÓPRIA
   * cotação (antiga) por `legacyQuoteIdFor` (ponte até o M5, ver cabeçalho do arquivo).
   */
  readonly quoteId: string;
}

/** Os pontos exatos que o simulador antigo escrevia direto na store — agora por callback. */
export interface RideSimulationCallbacks {
  readonly onStatus: (status: TripStatus) => void;
  /** `port.request` recusou (cotação vencida, categoria desligada entre a cotação e o pedido, etc.). */
  readonly onRequestFailed: () => void;
  /** `port.request` aceitou: o `tripId` real da corrida, pra quem precisa dele depois (`rate`, `sos`, `current`). */
  readonly onTripCreated: (tripId: TripId) => void;
  /**
   * A corrida chegou a `failed` (M5 §9/N14 — hoje só por `search_timeout`, fora desta fatia).
   * Lido de `port.status()` no instante do evento, nunca inventado aqui — mesmo motivo do
   * `pickupCode` em `onPickupCode`.
   */
  readonly onFailed: (reason: TripFailureReason | undefined) => void;
  /**
   * `pickupEtaMinutes` SÓ existe no caminho mock (o simulador fabrica 6/3/0 min por etapa) — o `http`
   * não tem nenhum sinal real de ETA até o embarque (despacho é sequencial, sem Matrix no caminho
   * crítico; ver `AssignedDriverPanel`, que já trata `undefined` como "Chegando ao embarque").
   */
  readonly onDriverAssigned: (driver: AssignedDriverInfo, pickupEtaMinutes: number | undefined) => void;
  readonly onPickupEta: (minutes: number) => void;
  /** Código de embarque (D-12) lido de `port.status()`: o servidor só o devolve de `driver_assigned` a `driver_arrived`. */
  readonly onPickupCode: (code: string | undefined) => void;
  /** SÓ o caminho mock chama isto — o `http` não tem posição/progresso fabricado (ver `InProgressPanel`). */
  readonly onTripProgress: (percent: number, etaMinutes: number) => void;
  /** Corrida chegou a `completed` — quem chama monta o recibo (a store já sabe a tarifa pedida). */
  readonly onCompleted: () => void;
}

const TOTAL_TRIP_ETA_MINUTES = 12;
const PROGRESS_STEP_PERCENT = 10;
const PROGRESS_TICK_MS = 500;
const STEP_DELAY_MS = 2600;

/** Incrementada a cada start/stop — invalida qualquer bootstrap assíncrono (`port.request`) ainda em voo. */
let generation = 0;
let pendingTimeout: ReturnType<typeof setTimeout> | null = null;
let pendingInterval: ReturnType<typeof setInterval> | null = null;
let unsubscribe: (() => void) | null = null;
let activeTripId: TripId | null = null;

function firstNameOf(fullName: string): string {
  return fullName.split(' ')[0] ?? fullName;
}

/**
 * Estreita `passengerRide` para o `control` do mock — chamado só pelas funções do caminho MOCK
 * (`bootstrapMock`/`scheduleStep`/`startTripProgressTicks`), nunca pelo `http`. O `throw` é
 * defensivo (bug de chamada errada, não um estado esperado): `startRideSimulation` já escolhe a
 * função certa por `passengerRide.mode`, então isto nunca deveria disparar em produção.
 */
function mockControl(): MockPassengerRideControl {
  if (passengerRide.mode !== 'mock') {
    throw new Error('rideSimulator: control acessado fora do modo mock.');
  }
  return passengerRide.control;
}

/** Para qualquer passo agendado e a assinatura do canal de tempo real. Idempotente. */
export function stopRideSimulation(): void {
  generation += 1;
  if (pendingTimeout !== null) {
    clearTimeout(pendingTimeout);
    pendingTimeout = null;
  }
  if (pendingInterval !== null) {
    clearInterval(pendingInterval);
    pendingInterval = null;
  }
  if (unsubscribe !== null) {
    unsubscribe();
    unsubscribe = null;
  }
  activeTripId = null;
}

/**
 * Cancela a corrida ATUAL no mock pela porta real do passageiro (`port.cancel`, não `control` —
 * quem cancela aqui é o passageiro, não um ator simulado) e para a simulação. Sem corrida ativa
 * (bootstrap ainda não resolveu, ou já tinha terminado), só para a simulação. A store chama isto
 * em `cancelSearch` e decide por conta própria voltar para `draft` — o resultado do cancelamento
 * no mock não muda essa decisão (mesmo comportamento do simulador antigo, que já ignorava o
 * resultado de `transitionRide('cancelled')`).
 */
export function cancelActiveRide(): void {
  const tripId = activeTripId;
  stopRideSimulation();
  if (tripId === null) return;
  passengerRide.port.cancel(tripId, {}, uuid.v4()).catch(() => {
    // O mock nunca rejeita (só devolve `Result`); o catch é só pra uma chamada "dispare e esqueça"
    // nunca estourar uma rejeição não tratada.
  });
}

/**
 * Dispara a progressão a partir de `searching_driver`. Chamado só por `requestRide` da store — o
 * caminho muda por INTEIRO com `passengerRide.mode` (M5, fatia C9): `mock` agenda os passos de sempre
 * (`bootstrapMock`); `http` só pede a corrida de verdade e assina o canal real — quem avança é o
 * despacho do servidor, nunca este módulo (`bootstrapHttp`).
 */
export function startRideSimulation(input: RideSimulationInput, callbacks: RideSimulationCallbacks): void {
  stopRideSimulation();
  const myGeneration = generation;
  const run = passengerRide.mode === 'mock' ? bootstrapMock : bootstrapHttp;
  run(input, callbacks, myGeneration).catch(() => {
    // Nenhum dos dois caminhos rejeita de verdade (`Result`/erro tratado por dentro) — o catch é só
    // rede de segurança: se rejeitasse, a corrida simplesmente não progride (nada quebra na tela).
  });
}

/**
 * Assina `status` de uma corrida JÁ existente e repassa a `callbacks.onStatus`; ao ver `failed`,
 * busca o motivo em `port.status()` (M5 §9/N14) e chama `callbacks.onFailed` — o evento de tempo
 * real não carrega `failureReason` (só o snapshot, igual ao `pickupCode`). Usada pelo caminho MOCK
 * (que já aplica driver/código/progresso pelos seus próprios passos agendados, em
 * `continueAfter`/`scheduleStep`) — ver `subscribeStatusFull` para quem precisa de mais.
 */
function subscribeStatus(tripId: TripId, myGeneration: number, callbacks: Pick<RideSimulationCallbacks, 'onStatus' | 'onFailed'>): () => void {
  return passengerRide.port.subscribe(tripId, (event) => {
    if (event.type !== 'status') return;
    callbacks.onStatus(event.status);
    if (event.status !== 'failed') return;
    void passengerRide.port.status(tripId).then((result) => {
      if (myGeneration !== generation) return;
      callbacks.onFailed(result.ok ? result.data.failureReason : undefined);
    });
  });
}

const DRIVER_SUBPHASES: readonly TripStatus[] = ['driver_assigned', 'driver_en_route', 'driver_arrived'];

/**
 * Espelho de `subscribeStatus`, mas reage a QUEM avança a corrida de fora (o servidor, no caminho
 * `http`) em vez de um passo agendado por este módulo: ao entrar em qualquer subfase de motorista,
 * busca `port.status()` para o resumo do motorista e o código de embarque (nenhum dos dois vem no
 * evento de tempo real, só no snapshot — mesma regra de `onFailed`); ao entrar em `in_progress`, o
 * código para de valer; ao chegar em `completed`, avisa `onCompleted`. Usada pelo caminho `http`
 * (`bootstrapHttp`) e por `resumeRideSubscription` nos DOIS modos (a corrida pode continuar
 * avançando — por despacho real ou por `control` de um atalho de captura — depois de reaberta).
 */
function subscribeStatusFull(
  tripId: TripId,
  myGeneration: number,
  callbacks: Pick<RideSimulationCallbacks, 'onStatus' | 'onFailed' | 'onDriverAssigned' | 'onPickupCode' | 'onCompleted'>,
): () => void {
  let lastAppliedStatus: TripStatus | undefined;
  return passengerRide.port.subscribe(tripId, (event) => {
    if (event.type !== 'status') return;
    callbacks.onStatus(event.status);
    const previousStatus = lastAppliedStatus;
    lastAppliedStatus = event.status;

    if (event.status === 'failed') {
      void passengerRide.port.status(tripId).then((result) => {
        if (myGeneration !== generation) return;
        callbacks.onFailed(result.ok ? result.data.failureReason : undefined);
      });
      return;
    }
    if (event.status === 'completed') {
      callbacks.onCompleted();
      return;
    }
    if (event.status === 'in_progress' && previousStatus !== 'in_progress') {
      callbacks.onPickupCode(undefined); // o código só vale até o embarque (D-12)
      return;
    }
    if (!DRIVER_SUBPHASES.includes(event.status)) return;
    void passengerRide.port.status(tripId).then((result) => {
      if (myGeneration !== generation || !result.ok || !result.data.driver) return;
      callbacks.onDriverAssigned(toAssignedDriverInfo(result.data.driver), undefined);
      callbacks.onPickupCode(result.data.pickupCode);
    });
  });
}

/**
 * Reabre a assinatura de uma corrida NÃO terminal que o `GET /v1/trips/current` (M5 §9) devolveu —
 * a store já reconstruiu `phase`/`driver`/`pickupCode` a partir do snapshot; esta função só liga de
 * novo o fio de eventos pra fase seguir viva daqui pra frente. Nunca agenda passo nenhum (ao
 * contrário de `startRideSimulation`): quem fez a corrida progredir até aqui não foi este módulo
 * reaberto agora, e forçar uma progressão nova duplicaria o avanço.
 *
 * `subscribeStatusFull` (não a `subscribeStatus` mais estreita): depois de reaberta, a corrida pode
 * continuar avançando — motorista atribuído, código novo, conclusão — e "fechar e abrir não pode
 * perder a corrida" (C9) vale para ESSAS mudanças também, não só para a fase.
 */
export function resumeRideSubscription(
  tripId: TripId,
  callbacks: Pick<RideSimulationCallbacks, 'onStatus' | 'onFailed' | 'onDriverAssigned' | 'onPickupCode' | 'onCompleted'>,
): void {
  stopRideSimulation();
  const myGeneration = generation;
  activeTripId = tripId;
  unsubscribe = subscribeStatusFull(tripId, myGeneration, callbacks);
}

/** Ponte até o M5 (ver o cabeçalho): o `quoteId` da cotação ANTIGA para a mesma categoria e o mesmo trajeto. SÓ o mock usa. */
async function legacyQuoteIdFor(input: RideSimulationInput): Promise<string | undefined> {
  const legacy = await passengerRide.port.quote({ origin: input.origin, destination: input.destination });
  if (!legacy.ok) return undefined;
  return legacy.data.categories.find((category) => category.categoryId === input.categorySlug)?.quoteId;
}

/**
 * Pede a corrida de verdade (`quoteId` da cotação ASSINADA que a P06 já confirmou) e assina o canal
 * real — quem avança daqui em diante é o DESPACHO do servidor (M5 §5), nunca este módulo. Sem
 * `scheduleStep`/ticks: tudo o que a tela mostra depois de `onTripCreated` vem do evento real.
 */
async function bootstrapHttp(input: RideSimulationInput, callbacks: RideSimulationCallbacks, myGeneration: number): Promise<void> {
  const requested = await passengerRide.port.request({ quoteId: input.quoteId, paymentMethodId: input.paymentMethodId }, uuid.v4());
  if (myGeneration !== generation) return; // cancelado/substituído enquanto o pedido ia e voltava
  if (!requested.ok) {
    console.warn('[ride] pedido à API falhou — a corrida não vai avançar.', requested.error);
    callbacks.onRequestFailed();
    return;
  }
  const tripId = requested.data.tripId;
  activeTripId = tripId;
  callbacks.onTripCreated(tripId);
  unsubscribe = subscribeStatusFull(tripId, myGeneration, callbacks);
}

async function bootstrapMock(input: RideSimulationInput, callbacks: RideSimulationCallbacks, myGeneration: number): Promise<void> {
  const legacyQuoteId = await legacyQuoteIdFor(input);
  if (myGeneration !== generation) return;
  if (legacyQuoteId === undefined) {
    console.warn(`[ride] a categoria "${input.categorySlug}" não está na cotação da corrida simulada — a corrida não vai avançar.`);
    callbacks.onRequestFailed();
    return;
  }
  const requested = await passengerRide.port.request({ quoteId: legacyQuoteId, paymentMethodId: input.paymentMethodId }, uuid.v4());
  if (myGeneration !== generation) return; // cancelado/substituído enquanto o pedido ia e voltava
  if (!requested.ok) {
    console.warn('[ride] pedido ao mock falhou — a corrida não vai avançar.', requested.error);
    callbacks.onRequestFailed();
    return;
  }

  const tripId = requested.data.tripId;
  activeTripId = tripId;
  callbacks.onTripCreated(tripId);
  // Alcança a fase que a store JÁ mostra (`searching_driver`, aplicada de forma síncrona em
  // `requestRide` antes deste bootstrap terminar) — assina DEPOIS, pra não entregar um evento
  // `status: 'requested'` que faria a fase local andar pra trás por um instante.
  mockControl().advance(tripId, 'searching_driver');
  unsubscribe = subscribeStatus(tripId, myGeneration, callbacks);

  scheduleStep(tripId, myGeneration, callbacks, 'driver_assigned', STEP_DELAY_MS, MOCK_ASSIGNED_DRIVER.driverId, () => {
    callbacks.onDriverAssigned(MOCK_ASSIGNED_DRIVER, 6);
    mockControl().setDriverSummary(tripId, {
      driverId: MOCK_ASSIGNED_DRIVER.driverId,
      firstName: firstNameOf(MOCK_ASSIGNED_DRIVER.name),
      plate: MOCK_ASSIGNED_DRIVER.plate,
    });
    // O evento de tempo real não traz o código (D-12): ele vem só do snapshot de `status()`.
    void passengerRide.port.status(tripId).then((result) => {
      if (myGeneration !== generation || !result.ok) return;
      callbacks.onPickupCode(result.data.pickupCode);
    });
  });
}

function scheduleStep(
  tripId: TripId,
  myGeneration: number,
  callbacks: RideSimulationCallbacks,
  next: TripStatus,
  delayMs: number,
  assignedDriverId: string | undefined,
  onApplied?: () => void,
): void {
  pendingTimeout = setTimeout(() => {
    if (myGeneration !== generation) return;
    const result = mockControl().advance(tripId, next, assignedDriverId);
    if (!result.ok) return; // o domínio recusou (mesma validação de antes) — não força nada
    onApplied?.();
    continueAfter(tripId, myGeneration, callbacks, next);
  }, delayMs);
}

function continueAfter(tripId: TripId, myGeneration: number, callbacks: RideSimulationCallbacks, phase: TripStatus): void {
  switch (phase) {
    case 'driver_assigned':
      scheduleStep(tripId, myGeneration, callbacks, 'driver_en_route', STEP_DELAY_MS, undefined, () => callbacks.onPickupEta(3));
      break;
    case 'driver_en_route':
      scheduleStep(tripId, myGeneration, callbacks, 'driver_arrived', STEP_DELAY_MS, undefined, () => callbacks.onPickupEta(0));
      break;
    case 'driver_arrived':
      scheduleStep(tripId, myGeneration, callbacks, 'in_progress', 2200, undefined, () => {
        callbacks.onPickupCode(undefined); // o código só vale até o embarque
        callbacks.onTripProgress(0, TOTAL_TRIP_ETA_MINUTES);
      });
      break;
    case 'in_progress':
      startTripProgressTicks(tripId, myGeneration, callbacks);
      break;
    default:
      break; // completed/cancelled/failed/requested/searching_driver: nada a agendar aqui
  }
}

function startTripProgressTicks(tripId: TripId, myGeneration: number, callbacks: RideSimulationCallbacks): void {
  let percent = 0;
  pendingInterval = setInterval(() => {
    if (myGeneration !== generation) return;
    percent = Math.min(100, percent + PROGRESS_STEP_PERCENT);
    const etaMinutes = Math.max(0, Math.round(TOTAL_TRIP_ETA_MINUTES * (1 - percent / 100)));
    callbacks.onTripProgress(percent, etaMinutes);

    if (percent >= 100) {
      if (pendingInterval !== null) {
        clearInterval(pendingInterval);
        pendingInterval = null;
      }
      // Avança (e avisa quem está inscrito) ANTES de encerrar a assinatura — senão o evento
      // `status: 'completed'` nunca chega à store.
      const result = mockControl().advance(tripId, 'completed');
      if (result.ok) callbacks.onCompleted();
      if (unsubscribe !== null) {
        unsubscribe();
        unsubscribe = null;
      }
      activeTripId = null;
    }
  }, PROGRESS_TICK_MS);
}
