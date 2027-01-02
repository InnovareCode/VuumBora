import { create } from 'zustand';
import { decodePolyline, isQuoteExpired, type GeoPoint, type Place, type TripId } from '@vuumbora/domain';
import { canRequestRide, transitionRide, type PassengerTripPhase, type RideDraft } from '@vuumbora/domain/passenger';
import type { ApiError } from '@vuumbora/api-client';
import type { FareQuote, QuoteRoute, RideCategory } from '@vuumbora/api-client/passenger';
import type { TripFailureReason } from '@vuumbora/api-client/trip';
import { toAssignedDriverInfo, type AssignedDriverInfo } from '../data/mockDriverAssignment';
import { buildMockReceipt, type TripReceipt } from '../data/mockTripReceipt';
import { DEFAULT_PAYMENT_METHOD_ID } from '../data/paymentMethods';
import { geoMode, geoPort, quotePort } from '../geo/geoClient';
import { toQuotePoint } from '../geo/geoFormat';
import { geoProblemKey } from '../geo/geoProblems';
import { selectCategoryAfterQuote } from './quoteSelection';
import { canResumeActiveTrip } from './resumeGuard';
import { passengerRide } from '../ride/passengerRideClient';
import type { EtaEstimate } from '@vuumbora/ui';
import { pickupEstimate, toMinutes, tripEstimate, tripPercent, type KnownRoute } from '../ride/tripEta';
import { cancelActiveRide, resumeRideSubscription, startRideSimulation, stopRideSimulation } from '../sim/rideSimulator';
import { uuid } from 'expo';

/**
 * Estado do PEDIDO/JORNADA DE CORRIDA, compartilhado entre Início (P03), Destino (P04), Categoria (P05), Confirmação
 * (P06), `/corrida` (P07-P09, PP-10) e Concluída (P10). Nenhuma tela repassa isso por prop.
 *
 * `RideDraft`/`canRequestRide`/`transitionRide` vêm de `@vuumbora/domain/passenger`: a store pergunta ao domínio se pode
 * avançar de fase e só aplica o que ele aceitar.
 *
 * **Cotação (fatia G6, M4):** quem manda é a cotação ASSINADA do contrato novo (`FareQuotePort.createQuotes`,
 * `src/geo/geoClient.ts`): ela diz quais categorias existem para o trajeto, o preço FECHADO de cada uma (D-06, válido por
 * 5 min, N9), se a tarifa é de teste (`isTestFare`) e a rota (polilinha, distância, tempo). Nenhum número de preço,
 * distância ou tempo nasce no app (aceite D2). Nome, legenda e lugares de cada categoria vêm de `geoPort.categories()`.
 *
 * **Convivência com a cotação antiga até o M5:** `PassengerRidePort.request()` ainda só aceita o `quoteId` da cotação da
 * F08 (`PassengerRidePort.quote()`). A store NÃO conhece essa cotação: ela entrega ao simulador a CATEGORIA e o trajeto, e
 * o simulador (`../sim/rideSimulator.ts`) pede a cotação antiga só para obter o `quoteId` da mesma categoria. Nada dela
 * aparece na tela. No M5, `POST /v1/trips` recebe o `quoteId` + `signature` da cotação nova e a ponte some.
 *
 * Validade: antes de pedir, a P06 confere a cotação no servidor (`confirmSelectedQuote` → `getQuote`), a mesma checagem
 * que o `POST /v1/trips` fará; vencida (`409 quote_expired`) ou sumida (`404`), a store cota de novo e marca
 * `priceUpdated` ("O preço foi atualizado") para a pessoa conferir antes do segundo toque.
 */
export interface AssignedRating {
  readonly stars: number;
  readonly comment?: string;
}

export type QuoteStatus = 'idle' | 'loading' | 'ready' | 'error';

export type ConfirmQuoteOutcome =
  | { readonly status: 'ok' }
  | { readonly status: 'price_updated' }
  /** A cotação nova NÃO tem mais a categoria escolhida: nada foi trocado sozinho; a pessoa escolhe outra na P05. */
  | { readonly status: 'category_unavailable' }
  | { readonly status: 'error'; readonly error: ApiError }
  | { readonly status: 'no_quote' };

/** `submitRating` chama o `rate()` real do contrato (M5 §9) — a tela decide o toast a partir disto. */
export type SubmitRatingOutcome = 'ok' | 'error';

export interface RideRequestState {
  readonly origin?: Place | undefined;
  readonly destination?: Place | undefined;
  /** `slug` da categoria escolhida (o domínio chama de `categoryId`). */
  readonly categoryId?: string | undefined;
  readonly paymentMethodId?: string | undefined;
  readonly phase: PassengerTripPhase;

  readonly quoteStatus: QuoteStatus;
  /** Uma cotação por categoria ligada E com tarifa na versão vigente, para o trajeto atual. Vazio fora de `ready`. */
  readonly fareQuotes: readonly FareQuote[];
  readonly quoteRoute?: QuoteRoute | undefined;
  readonly quoteError?: ApiError | undefined;
  /** Por que `POST /v1/trips` recusou (fase `failed` sem corrida criada). Ausente quando faltou motorista. */
  readonly requestError?: ApiError | undefined;
  /** A cotação venceu (ou sumiu) e foi refeita: a tela avisa "O preço foi atualizado" até a pessoa seguir. */
  readonly priceUpdated: boolean;
  /**
   * A categoria escolhida sumiu da cotação nova (desligada entre a cotação e o pedido). `categoryId` fica vazio e as telas
   * mostram "Essa categoria não está mais disponível. Escolha outra." — a store NUNCA escolhe outra sozinha (achado da
   * Íris na G6: o preço cobrado mudava sem a pessoa escolher). Regra pura em `./quoteSelection.ts`.
   */
  readonly categoryUnavailable: boolean;
  /** Nome/legenda/lugares das categorias ligadas (`GET /v1/categories`). Vazio se ainda não carregou ou falhou. */
  readonly categoryInfo: readonly RideCategory[];

  /** A cotação de fato usada no pedido: é dela que o comprovante tira o valor (preço fechado, D-06). */
  readonly requestedQuote?: FareQuote | undefined;

  /**
   * `tripId` da corrida ATUAL no mock do contrato (M5 §9) — nunca exibido em tela, só para chamar
   * `rate()`/`sos()`/`share()` depois. Vem de `onTripCreated` (pedido novo) ou de `current()`
   * (reabertura, `resumeActiveTrip`).
   */
  readonly tripId?: TripId | undefined;
  readonly assignedDriver?: AssignedDriverInfo | undefined;
  /** Código de embarque (D-12) do `snapshot.pickupCode`: só existe de `driver_assigned` a `driver_arrived`. */
  readonly pickupCode?: string | undefined;
  /** Só em `status: 'failed'` (M5 §9/N14) — hoje só existe `'no_driver_found'`. */
  readonly failureReason?: TripFailureReason | undefined;
  /** Última posição real do motorista (só `http`). */
  readonly driverPoint?: GeoPoint | undefined;
  /** Quanto falta até o alvo da fase, em segundos: objeto novo a cada posição do motorista. Só em `http`. */
  readonly eta?: EtaEstimate | undefined;
  /** Metros que faltam até o destino; ausente sem posição real. */
  readonly tripDistanceM?: number | undefined;
  /** Hora do embarque (ISO 8601), do servidor. */
  readonly boardedAt?: string | undefined;
  /** Duração da viagem quando o app reabre e a cotação já não existe (`quoteRoute` vale primeiro). */
  readonly tripDurationS?: number | undefined;
  /** Minutos estimados até o EMBARQUE (P08): fabricado no mock; em `http`, da posição do motorista (`tripEta.ts`). */
  readonly pickupEtaMinutes?: number | undefined;
  /** Metros que faltam até o embarque; ausente sem posição real. */
  readonly pickupDistanceM?: number | undefined;
  /** Caminho do motorista na fase atual, do servidor (só em memória: não pode ser guardado, termos do Mapbox). */
  readonly liveRoute?: KnownRoute | undefined;
  /** O traço do mapa: do carro até o alvo da fase (embarque ou destino), só o que falta. */
  readonly routeLine?: readonly GeoPoint[] | undefined;
  /** Minutos estimados até o DESTINO (P09): fabricado no mock; em `http`, da posição do motorista (`tripEta.ts`). */
  readonly tripEtaMinutes?: number | undefined;
  /** `undefined` = sem progresso conhecido (modo `http`: nenhum sinal real de posição/distância percorrida ainda). */
  readonly tripProgressPercent?: number | undefined;
  readonly receipt?: TripReceipt | undefined;
  readonly rating?: AssignedRating | undefined;
  readonly ratingSubmitted: boolean;

  /** Troca a origem (mantendo o destino) e cota de novo. */
  setOrigin(place: Place): void;
  /** Troca o destino (mantendo a origem) e cota de novo. */
  setDestination(place: Place): void;
  /** Troca os dois de uma vez e cota UMA vez. */
  setRoute(origin: Place, destination: Place): void;
  /** Cota de novo o trajeto atual. Sem origem ou destino, volta a `idle`. `priceUpdated` marca o aviso da P05/P06. */
  refreshQuote(options?: { readonly priceUpdated?: boolean }): Promise<void>;
  /** A pessoa viu o preço novo e seguiu: some o aviso. */
  acknowledgePriceUpdate(): void;
  /** P06, antes de pedir: a cotação escolhida ainda vale no servidor? Vencida → cota de novo (`price_updated`). */
  confirmSelectedQuote(): Promise<ConfirmQuoteOutcome>;
  setCategory(categoryId: string): void;
  setPaymentMethod(paymentMethodId: string): void;
  /** Dispara a solicitação (draft → requested → searching_driver) e liga o simulador. */
  requestRide(): void;
  /**
   * Cancela a corrida/busca e volta para o rascunho (mantém origem/destino/categoria/pagamento). `false`: o servidor não
   * confirmou, nada muda e a corrida segue valendo.
   */
  cancelSearch(): Promise<boolean>;
  /** Sai de um desfecho (`failed`/`cancelled`) para o rascunho, sem falar com o servidor: não há o que cancelar. */
  dismissRide(): void;
  /**
   * `POST /v1/trips/:id/rating` (M5 §9) — `favorite: true` favorita o motorista no mesmo golpe
   * (nenhuma chamada extra: o contrato já faz isso). Sem `tripId` (defensivo, não devia acontecer
   * em `completed`), não chama o servidor e devolve `'error'`.
   */
  submitRating(stars: number, comment?: string, favorite?: boolean): Promise<SubmitRatingOutcome>;
  /** Depois da P10: limpa a jornada concluída e volta pro rascunho pra uma nova corrida. */
  startNewRide(): void;
  /**
   * `GET /v1/trips/current` (M5 §9) — pergunta ao mock se este passageiro tem corrida NÃO
   * terminal e, se tiver, reconstrói `phase`/`tripId`/`assignedDriver`/`pickupCode`/
   * `failureReason` a partir do snapshot e liga de novo a assinatura de eventos
   * (`resumeRideSubscription`). Devolve `true` só quando havia corrida pra reabrir — quem chama
   * decide a navegação (`/corrida`). Nunca pisa num `phase` que já não é `draft` (corrida local já
   * em andamento não é sobrescrita por uma consulta ao servidor).
   */
  resumeActiveTrip(): Promise<boolean>;
}

/** Invalida uma resposta de cotação que chegou depois de uma mais nova já ter sido pedida. */
let quoteRequestId = 0;

/** Categorias (nome e legenda) mudam raramente: uma leitura por sessão do app basta. Falhou → tenta na próxima cotação. */
let categoryInfoLoad: Promise<readonly RideCategory[] | undefined> | undefined;

function loadCategoryInfo(): Promise<readonly RideCategory[] | undefined> {
  if (!categoryInfoLoad) {
    categoryInfoLoad = geoPort
      .categories()
      .then((result) => {
        if (result.ok) return result.data;
        categoryInfoLoad = undefined;
        return undefined;
      })
      .catch(() => {
        categoryInfoLoad = undefined;
        return undefined;
      });
  }
  return categoryInfoLoad;
}

// Lê as categorias já ao carregar o módulo (abertura do app), longe de qualquer cotação: a P05 não espera duas chamadas
// em série, e um `failNext` posto antes de uma cotação nunca é consumido por esta leitura.
// Só no simulador: com a API real ainda não há sessão neste instante, e a leitura sai junto da primeira cotação.
if (geoMode === 'mock') void loadCategoryInfo();

const EMPTY_QUOTE = { fareQuotes: [], quoteRoute: undefined } as const;

export function selectedFareQuote(state: Pick<RideRequestState, 'fareQuotes' | 'categoryId'>): FareQuote | undefined {
  return state.fareQuotes.find((quote) => quote.categorySlug === state.categoryId);
}

type EtaState = Pick<RideRequestState, 'phase' | 'origin' | 'destination' | 'quoteRoute' | 'driverPoint' | 'liveRoute'>;

const NO_PICKUP = { eta: undefined, tripDistanceM: undefined, boardedAt: undefined, driverPoint: undefined, pickupEtaMinutes: undefined, pickupDistanceM: undefined, liveRoute: undefined, routeLine: undefined } as const;

/** A rota da viagem: a do servidor, se já foi pedida; senão a da cotação (que não sobrevive ao app fechado). */
function tripRoute(state: Pick<EtaState, 'quoteRoute' | 'liveRoute'>): KnownRoute | undefined {
  if (state.liveRoute) return state.liveRoute;
  return state.quoteRoute ? { points: decodePolyline(state.quoteRoute.polyline), durationS: state.quoteRoute.durationS } : undefined;
}

/** Posição nova do motorista: guarda o ponto e refaz a previsão da fase atual. */
function driverLocationUpdate(state: EtaState, point: GeoPoint): Partial<RideRequestState> {
  if (state.phase === 'in_progress') {
    if (!state.destination) return { driverPoint: point };
    const estimate = tripEstimate(point, state.destination.point, tripRoute(state));
    return {
      driverPoint: point,
      eta: { seconds: estimate.seconds },
      tripDistanceM: estimate.distanceM,
      tripEtaMinutes: toMinutes(estimate.seconds),
      routeLine: estimate.line,
      ...(state.origin ? { tripProgressPercent: tripPercent(state.origin.point, point, state.destination.point) } : {}),
    };
  }
  if (!state.origin) return { driverPoint: point };
  const estimate = pickupEstimate(point, state.origin.point, state.liveRoute);
  return { driverPoint: point, eta: { seconds: estimate.seconds }, pickupEtaMinutes: toMinutes(estimate.seconds), pickupDistanceM: estimate.distanceM, routeLine: estimate.line };
}

/** Mudança de fase: a previsão passa a ser a da fase nova já com o último ponto; de volta à busca, nada do motorista antigo sobra. */
function phaseUpdate(state: EtaState, phase: PassengerTripPhase): Partial<RideRequestState> {
  if (phase === 'searching_driver') return { phase, ...NO_PICKUP };
  // O caminho até o embarque não serve para a viagem: a fase nova começa pela rota da cotação.
  const next = phase === 'in_progress' && state.phase !== 'in_progress' ? { ...state, phase, liveRoute: undefined } : { ...state, phase };
  return { liveRoute: next.liveRoute, routeLine: undefined, ...(state.driverPoint ? driverLocationUpdate(next, state.driverPoint) : {}), phase };
}

const LIVE_ROUTE_INTERVAL_MS = 20_000;
let liveRouteAskedAt = 0;

/**
 * Pede ao servidor o caminho da fase atual quando não há um (na viagem: app reaberto), ou quando o motorista saiu dele.
 * Falhou: fica a estimativa em linha reta e a próxima posição tenta de novo, no máximo a cada `LIVE_ROUTE_INTERVAL_MS`.
 */
async function refreshLiveRoute(): Promise<void> {
  const asked = useRideRequestStore.getState();
  if (!asked.tripId || !needsLiveRoute(asked) || Date.now() - liveRouteAskedAt < LIVE_ROUTE_INTERVAL_MS) return;
  liveRouteAskedAt = Date.now();
  const result = await passengerRide.port.liveRoute(asked.tripId).catch(() => undefined);
  if (!result?.ok || !result.data) return;
  const state = useRideRequestStore.getState();
  // A viagem pode ter começado enquanto a resposta vinha: o caminho até o embarque não serve mais.
  if (state.tripId !== asked.tripId || !state.driverPoint || (state.phase === 'in_progress') !== (asked.phase === 'in_progress')) return;
  const liveRoute: KnownRoute = { points: decodePolyline(result.data.polyline), durationS: result.data.durationS };
  useRideRequestStore.setState({ liveRoute, ...driverLocationUpdate({ ...state, liveRoute }, state.driverPoint) });
}

/**
 * App reaberto enquanto ainda procura motorista: a rota da cotação não sobreviveu e o mapa ficava só com os dois pontos.
 * Pede de novo o trajeto e usa SÓ a linha; preço e categoria continuam os do pedido. Falhou: o mapa segue sem a linha.
 */
async function restoreSearchRoute(tripId: string): Promise<void> {
  const { phase, origin, destination, quoteRoute } = useRideRequestStore.getState();
  if (quoteRoute || !origin || !destination || (phase !== 'requested' && phase !== 'searching_driver')) return;
  const result = await quotePort.createQuotes({ origin: toQuotePoint(origin), destination: toQuotePoint(destination) }).catch(() => undefined);
  if (!result?.ok || useRideRequestStore.getState().tripId !== tripId) return;
  useRideRequestStore.setState({ quoteRoute: result.data.route });
}

function needsLiveRoute(state: EtaState): boolean {
  const { phase, origin, destination, driverPoint } = state;
  if (!driverPoint) return false;
  if (phase === 'driver_assigned' || phase === 'driver_en_route') return origin !== undefined && pickupEstimate(driverPoint, origin.point, state.liveRoute).needsRoute;
  if (phase === 'in_progress') return destination !== undefined && tripEstimate(driverPoint, destination.point, tripRoute(state)).needsRoute;
  return false;
}

export const useRideRequestStore = create<RideRequestState>((set, get) => ({
  // Sem origem por padrão: ela vem da posição do aparelho (P03/P04, `src/location`) ou do que a pessoa escolher.
  // P05/P06 (onda 3 do padrão premium): a ficha mostra "Pagamento: Pix" já selecionado por padrão.
  paymentMethodId: DEFAULT_PAYMENT_METHOD_ID,
  phase: 'draft',
  quoteStatus: 'idle',
  fareQuotes: [],
  priceUpdated: false,
  categoryUnavailable: false,
  categoryInfo: [],
  tripProgressPercent: undefined,
  ratingSubmitted: false,

  setOrigin: (place) => {
    set({ origin: place });
    get().refreshQuote();
  },
  setDestination: (place) => {
    set({ destination: place });
    get().refreshQuote();
  },
  setRoute: (origin, destination) => {
    set({ origin, destination });
    get().refreshQuote();
  },

  refreshQuote: (options) => {
    const { origin, destination } = get();
    const requestId = ++quoteRequestId;
    if (!origin || !destination) {
      set({ quoteStatus: 'idle', ...EMPTY_QUOTE, quoteError: undefined, priceUpdated: false, categoryId: undefined, categoryUnavailable: false });
      return Promise.resolve();
    }
    set({ quoteStatus: 'loading', quoteError: undefined, priceUpdated: options?.priceUpdated ?? false });
    // A cotação primeiro, as categorias depois (em série): o `failNext` do mock vale para a PRÓXIMA chamada, e duas em
    // paralelo disputariam quem o consome — em série, a prova de erro sempre cai na cotação.
    return quotePort
      .createQuotes({ origin: toQuotePoint(origin), destination: toQuotePoint(destination) })
      .then(async (result) => {
        if (requestId !== quoteRequestId) return; // uma cotação mais nova já está em andamento/chegou primeiro
        if (!result.ok) {
          set({ quoteStatus: 'error', ...EMPTY_QUOTE, quoteError: result.error });
          return;
        }
        const info = await loadCategoryInfo();
        if (requestId !== quoteRequestId) return;
        const quotes = result.data.quotes;
        set((state) => {
          // Mantém a escolha se ela ainda existir; se sumiu, NENHUMA + aviso (nunca outra sozinha). Ver `quoteSelection.ts`.
          const selection = selectCategoryAfterQuote({ categoryId: state.categoryId, categoryUnavailable: state.categoryUnavailable }, quotes);
          return {
            quoteStatus: 'ready',
            fareQuotes: quotes,
            quoteRoute: result.data.route,
            ...(info ? { categoryInfo: info } : {}),
            categoryId: selection.categoryId,
            categoryUnavailable: selection.categoryUnavailable,
            // Sem categoria, o aviso que vale é o da categoria; "o preço foi atualizado" não diz o que mudou.
            ...(selection.categoryUnavailable ? { priceUpdated: false } : {}),
          };
        });
      })
      .catch(() => {
        if (requestId !== quoteRequestId) return;
        set({ quoteStatus: 'error', ...EMPTY_QUOTE, quoteError: { kind: 'network', retryable: true } });
      });
  },

  acknowledgePriceUpdate: () => set({ priceUpdated: false }),

  confirmSelectedQuote: async () => {
    const quote = selectedFareQuote(get());
    if (!quote) return { status: 'no_quote' };
    // Regra do domínio primeiro (sem rede): vencida no relógio do aparelho já cota de novo.
    // Recota e ESPERA a cotação nova: só ela diz se a categoria escolhida ainda existe.
    const requote = async (): Promise<ConfirmQuoteOutcome> => {
      await get().refreshQuote({ priceUpdated: true });
      return get().categoryUnavailable ? { status: 'category_unavailable' } : { status: 'price_updated' };
    };
    if (isQuoteExpired(quote.expiresAt, Date.now())) return requote();
    const result = await quotePort.getQuote(quote.quoteId);
    if (result.ok) return { status: 'ok' };
    const key = geoProblemKey(result.error);
    if (key === 'quote_expired' || key === 'not_found') return requote();
    return { status: 'error', error: result.error };
  },

  setCategory: (categoryId) => set({ categoryId, categoryUnavailable: false }),
  setPaymentMethod: (paymentMethodId) => set({ paymentMethodId }),

  requestRide: () => {
    const state = get();
    if (!canRequestRide(toRideDraft(state))) return;
    // Mesma guarda de `canRequestRide`, mas aqui também estreita o tipo pro TS (`exactOptionalPropertyTypes`).
    const { origin, destination, categoryId, paymentMethodId } = state;
    if (!origin || !destination || !categoryId || !paymentMethodId) return;
    // A cotação manda: sem cotação VIVA para a categoria escolhida, não há o que pedir (nunca cai para outra categoria).
    const selectedQuote = selectedFareQuote(state);
    if (!selectedQuote) return;

    const toRequested = transitionRide(state.phase, 'requested');
    if (!toRequested.ok) return;
    const toSearching = transitionRide(toRequested.state, 'searching_driver');
    if (!toSearching.ok) return;

    // A entrada em `searching_driver` fica síncrona e local (não espera o mock): a tela de busca navega pra lá no mesmo
    // toque e checa a fase no primeiro render (`/corrida`) — ver o cabeçalho de `rideSimulator.ts`.
    liveRouteAskedAt = 0;
    set({
      phase: toSearching.state,
      requestedQuote: selectedQuote,
      requestError: undefined,
      priceUpdated: false,
      tripId: undefined,
      assignedDriver: undefined,
      ...NO_PICKUP,
      pickupCode: undefined,
      failureReason: undefined,
      tripEtaMinutes: undefined,
      tripProgressPercent: undefined,
      receipt: undefined,
      rating: undefined,
      ratingSubmitted: false,
    });

    startRideSimulation(
      // `quoteId` é da cotação ASSINADA (G6) que a P06 acabou de confirmar — só o caminho `http` usa
      // (ver `rideSimulator.ts::bootstrapHttp`); o caminho mock pede a sua própria cotação (ponte F08).
      { categorySlug: selectedQuote.categorySlug, origin, destination, paymentMethodId, quoteId: selectedQuote.quoteId },
      {
        onStatus: (status) => set(phaseUpdate(get(), status)),
        onDriverLocation: (point) => {
          set(driverLocationUpdate(get(), point));
          void refreshLiveRoute();
        },
        onRequestFailed: (error) => {
          // `port.request` recusou — vai pra `failed` (transição válida a partir de `searching_driver`) em vez de ficar
          // preso numa busca que nunca vai avançar. Sem `tripId` (a corrida não chegou a existir no mock), não há
          // `failureReason` de servidor — é um motivo local, diferente de N14.
          const toFailed = transitionRide(get().phase, 'failed');
          if (toFailed.ok) set({ phase: toFailed.state, failureReason: undefined, requestError: error });
        },
        onTripCreated: (tripId) => set({ tripId }),
        onFailed: (reason) => set({ failureReason: reason }),
        onDriverAssigned: (driver, pickupEtaMinutes) => set({ assignedDriver: driver, ...(pickupEtaMinutes !== undefined ? { pickupEtaMinutes } : {}) }),
        onPickupEta: (minutes) => set({ pickupEtaMinutes: minutes }),
        onPickupCode: (code) => set({ pickupCode: code }),
        onBoarded: (startedAt) => set({ boardedAt: startedAt }),
        onTripProgress: (percent, etaMinutes) => set({ tripProgressPercent: percent, tripEtaMinutes: etaMinutes }),
        onCompleted: () => {
          // O comprovante sai da cotação REALMENTE pedida (`requestedQuote`), nunca da seleção atual.
          const requested = get().requestedQuote;
          if (requested) set({ receipt: buildMockReceipt(requested.priceCents) });
        },
      },
    );
  },

  cancelSearch: async () => {
    if (!(await cancelActiveRide())) return false;
    get().dismissRide();
    return true;
  },

  dismissRide: () => {
    stopRideSimulation();
    set({
      requestError: undefined,
      phase: 'draft',
      tripId: undefined,
      assignedDriver: undefined,
      ...NO_PICKUP,
      pickupCode: undefined,
      failureReason: undefined,
      tripEtaMinutes: undefined,
      tripProgressPercent: undefined,
      receipt: undefined,
    });
  },

  submitRating: async (stars, comment, favorite) => {
    const { tripId } = get();
    const trimmed = comment?.trim();
    // Defensivo (não devia acontecer em `completed`): sem `tripId`, não há corrida pra avaliar no servidor.
    if (!tripId) return 'error';
    const result = await passengerRide.port.rate(tripId, { stars, ...(favorite !== undefined ? { favorite } : {}), ...(trimmed ? { comment: trimmed } : {}) }, uuid.v4());
    // Já avaliada: uma tentativa anterior chegou ao servidor e só a resposta se perdeu.
    if (!result.ok && result.error.code !== 'already_rated') return 'error';
    set({
      rating: { stars, ...(trimmed ? { comment: trimmed } : {}) },
      ratingSubmitted: true,
    });
    return 'ok';
  },

  startNewRide: () => {
    stopRideSimulation();
    quoteRequestId += 1;
    set({
      destination: undefined,
      categoryId: undefined,
      categoryUnavailable: false,
      quoteStatus: 'idle',
      ...EMPTY_QUOTE,
      quoteError: undefined,
      priceUpdated: false,
      requestedQuote: undefined,
      phase: 'draft',
      tripId: undefined,
      assignedDriver: undefined,
      ...NO_PICKUP,
      pickupCode: undefined,
      failureReason: undefined,
      tripEtaMinutes: undefined,
      tripProgressPercent: undefined,
      receipt: undefined,
      rating: undefined,
      ratingSubmitted: false,
    });
  },

  resumeActiveTrip: async () => {
    // Nunca pisa numa corrida local já em andamento — só vale a partir do rascunho (app recém-aberto).
    // `canResumeActiveTrip` é testada à parte (`test/resumeGuard.test.mjs`, sem montar store/mock).
    if (!canResumeActiveTrip(get().phase)) return false;
    const result = await passengerRide.port.current();
    if (!result.ok || !result.data) return false;
    const snapshot = result.data;
    if (!canResumeActiveTrip(get().phase)) return false; // a store pode ter avançado enquanto a consulta ia e voltava

    set({
      phase: snapshot.status,
      tripId: snapshot.tripId,
      assignedDriver: snapshot.driver ? toAssignedDriverInfo(snapshot.driver) : undefined,
      pickupCode: snapshot.pickupCode,
      failureReason: snapshot.failureReason,
      boardedAt: snapshot.startedAt,
      tripDurationS: snapshot.tripDurationS,
      // Sem o trajeto a corrida voltaria sem mapa e com "destino" no lugar do endereço.
      ...(snapshot.origin ? { origin: snapshot.origin } : {}),
      ...(snapshot.destination ? { destination: snapshot.destination } : {}),
    });
    resumeRideSubscription(snapshot.tripId, {
      onStatus: (status) => set(phaseUpdate(get(), status)),
      onDriverLocation: (point) => {
          set(driverLocationUpdate(get(), point));
          void refreshLiveRoute();
        },
      onFailed: (reason) => set({ failureReason: reason }),
      // A corrida reaberta pode continuar avançando (despacho real, ou `control` de um atalho de
      // captura) — "fechar e abrir não pode perder a corrida" (C9) vale também para motorista/código
      // atribuídos DEPOIS da reabertura, não só para a fase.
      onDriverAssigned: (driver, pickupEtaMinutes) => set({ assignedDriver: driver, ...(pickupEtaMinutes !== undefined ? { pickupEtaMinutes } : {}) }),
      onPickupCode: (code) => set({ pickupCode: code }),
      onBoarded: (startedAt) => set({ boardedAt: startedAt }),
      onCompleted: () => {
        const requested = get().requestedQuote;
        if (requested) {
          set({ receipt: buildMockReceipt(requested.priceCents) });
          return;
        }
        // App reaberto no meio da corrida: a cotação não sobreviveu, então o valor vem do comprovante do servidor. Se a
        // leitura falhar, a P10 abre sem o valor (nunca com um inventado).
        void passengerRide.port.receipt(snapshot.tripId).then((result) => {
          if (result.ok && result.data.fare && get().tripId === snapshot.tripId) set({ receipt: { total: result.data.fare } });
        });
      },
    });
    void restoreSearchRoute(snapshot.tripId);
    return true;
  },
}));

/**
 * Monta um `RideDraft` só com as chaves de fato definidas — com `exactOptionalPropertyTypes` ligado
 * (`tsconfig.base.json`), `{ origin: undefined }` não é a mesma coisa que omitir `origin`.
 */
export function toRideDraft(draft: {
  readonly origin?: Place | undefined;
  readonly destination?: Place | undefined;
  readonly categoryId?: string | undefined;
  readonly paymentMethodId?: string | undefined;
}): RideDraft {
  return {
    ...(draft.origin !== undefined ? { origin: draft.origin } : {}),
    ...(draft.destination !== undefined ? { destination: draft.destination } : {}),
    ...(draft.categoryId !== undefined ? { categoryId: draft.categoryId } : {}),
    ...(draft.paymentMethodId !== undefined ? { paymentMethodId: draft.paymentMethodId } : {}),
  };
}
