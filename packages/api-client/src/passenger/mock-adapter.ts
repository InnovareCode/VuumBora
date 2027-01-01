/**
 * Adaptador `mock` do PASSAGEIRO: cotação, pedido, status, cancelamento e tempo real, nos mesmos
 * erros do contrato (`quote_expired`, `category_unavailable`, `invalid_transition`,
 * `idempotency_key_reused`, `outside_service_area`, `not_found`).
 *
 * Este mock NÃO despacha motorista sozinho — isso é o simulador (hoje
 * `apps/passenger/src/sim/rideSimulator.ts`, que esta porta vem para substituir, ver README). Quem
 * progride a corrida é `control`, chamado de um `setTimeout` do app — exatamente como o simulador
 * antigo chamava `transitionRide` direto. `control` usa a MESMA validação do domínio
 * (`transitionTrip`/`cancelTrip`): uma transição que o domínio recusaria também é recusada aqui.
 *
 * Categorias de referência (decisão do dono, 20/11/2026): VuumBora, Conforto, Motorista mulher,
 * Pet, Entrega. **Entrega e Motorista mulher (até a D-08) não aparecem na cotação** — estão
 * DESLIGADAS (plano-sistema.md §13.3; decisão 8 em aberto), não é "sem motorista agora". **Pet
 * também nasce DESLIGADA** (D-09, plano-mestre.md: "as duas [Pet e Entrega] nascem desligadas") —
 * achado de "não bloqueia" da reconferência da Nova; o teste que precisar de Pet liga por
 * `control.setCategoryEnabled('pet', true)`. Pedir uma categoria que ainda está na lista mas ficou
 * `availability: 'none'` É aceito: se nenhum motorista aparecer no tempo máximo, a corrida termina
 * em `failed` (achado B1 da conferência).
 *
 * **Código de embarque (D-12, decidido pelo dono em 22/11/2026):** cada `request` gera um código
 * de 4 algarismos para a corrida e o guarda na `TripStore` (compartilhada com o motorista, quando
 * houver). O snapshot do passageiro só o mostra em `driver_assigned`/`driver_en_route`/
 * `driver_arrived` (`isPickupCodeVisible`); o histórico nunca o guarda. `control.advance` para
 * `in_progress` NÃO confere código: `control` é o simulador (faz o papel do motorista e do
 * servidor), e quem confere é o `start` do motorista.
 */
import type { QuoteRoute } from './geo-types';
import { cancelTrip, isPickupCodeVisible, RATING_WINDOW_DAYS, TRIP_TRANSITIONS, transitionTrip } from '@vuumbora/domain';
import type { GeoPoint, Money, Place, TripId, TripStatus, TripTransitionResult } from '@vuumbora/domain';
import { createIdempotencyCache, fingerprint } from '../trip/idempotency';
import { createTripStore, DRIVER_ASSIGNED_STATUSES, type TripStore } from '../trip/mock-store';
import { generatePickupCode, randomPickupCode } from '../trip/pickup-code';
import { createMockRealtimeConnection } from '../trip/realtime-mock';
import { createMockTripMessages, type MockTripMessages } from '../trip/messages';
import { createMockSafetyPort } from '../trip/safety-mock';
import {
  cancelConflict,
  driverMismatchConflict,
  failWith,
  favoriteConflict,
  notFound,
  quoteConflict,
  rateConflict,
  receiptConflict,
  requestConflict,
  shareConflict,
  succeed,
  tripsNotAvailable,
  validation,
} from '../trip/result';
import type {
  CancelActor,
  FavoriteDriver,
  PublicShareViewPort,
  RealtimeConnection,
  SafetyAlertResult,
  SafetyPort,
  SharedTripSnapshot,
  TripEvent,
  TripFailureReason,
  TripHistoryPage,
  TripShareLink,
} from '../trip/types';
import type {
  CancelReason,
  CategoryAvailability,
  CategoryQuote,
  FavoriteDriverPort,
  PassengerRidePort,
  PassengerTripHistoryEntry,
  PassengerTripHistoryInput,
  PassengerTripSnapshot,
  Quote,
  QuoteInput,
  RateTripInput,
  RequestRideInput,
  SetFavoriteDriverInput,
  TripDriverSummary,
} from './types';
import type { Result } from '../index';

const DEFAULT_QUOTE_TTL_MS = 5 * 60 * 1000; // §5.6: proposta de 5 min
/**
 * Teto de validade do link ANTES de a corrida terminar (M5 §9/C12) — não é o que faz o link
 * expirar de verdade: isso é `view()` recusando qualquer corrida em estado TERMINAL, calculado na
 * hora da leitura. Este teto só existe para o campo `expiresAt` não devolver "nunca" enquanto a
 * corrida segue em andamento por muito tempo.
 */
const SHARE_LINK_TTL_MS = 6 * 60 * 60 * 1000;

/** N23: `CategoryQuote.pickupEtaRangeS` é sempre FAIXA, nunca minuto exato — o mock monta a faixa a partir do centro da fixture, no mesmo passo de arredondamento do motorista (`driver/mock-adapter.ts::PICKUP_ETA_STEP_S`). */
const PICKUP_ETA_RANGE_STEP_S = 60;

interface CategoryFixture {
  readonly categoryId: string;
  readonly amountCents: number;
  readonly distanceM: number;
  readonly durationS: number;
  /** Centro da faixa demonstrativa — nunca exposto como minuto exato (ver `PICKUP_ETA_RANGE_STEP_S`). */
  readonly pickupEtaS: number;
  readonly availability: CategoryAvailability;
  readonly kind: 'ride' | 'delivery';
  /** Desligada = não aparece na cotação (B1). Entrega (§13.3) e Motorista mulher (D-08) nascem assim. */
  readonly enabled: boolean;
}

const DEFAULT_CATEGORIES: readonly CategoryFixture[] = [
  { categoryId: 'vuumbora', amountCents: 1890, distanceM: 5200, durationS: 900, pickupEtaS: 180, availability: 'high', kind: 'ride', enabled: true },
  { categoryId: 'conforto', amountCents: 2490, distanceM: 5200, durationS: 900, pickupEtaS: 240, availability: 'high', kind: 'ride', enabled: true },
  { categoryId: 'motorista_mulher', amountCents: 1990, distanceM: 5200, durationS: 900, pickupEtaS: 300, availability: 'low', kind: 'ride', enabled: false },
  { categoryId: 'pet', amountCents: 2190, distanceM: 5200, durationS: 900, pickupEtaS: 300, availability: 'low', kind: 'ride', enabled: false }, // D-09: nasce desligada
  { categoryId: 'entrega', amountCents: 1590, distanceM: 6000, durationS: 1100, pickupEtaS: 300, availability: 'low', kind: 'delivery', enabled: false },
];

export interface MockPassengerRideOptions {
  readonly clock?: () => number;
  /** Padrão 5 min (§5.6). */
  readonly quoteTtlMs?: number;
  /** Para o teste trocar preço/disponibilidade sem reescrever o adaptador inteiro. */
  readonly categories?: readonly CategoryFixture[];
  /** Compartilhe com `createMockDriverRidePort` para os dois lados verem a mesma corrida. */
  readonly store?: TripStore;
  /** Gerador de id, injetável nos testes. Padrão: contador interno. */
  readonly nextId?: () => string;
  /** Gerador do token de `share()` (M5 §9/C12), injetável nos testes. Padrão: contador interno. */
  readonly nextShareToken?: () => string;
  /** Fora da área de serviço (§3.1 do anexo — pino fora de Natal). Padrão: nunca. */
  readonly isOutsideServiceArea?: (place: Place) => boolean;
  /**
   * Gerador do código de embarque (D-12), um por corrida, chamado no `request`. Padrão: aleatório
   * em `0000`–`9999`. Injetável para o teste saber o código; código fora do formato (4 algarismos)
   * lança `TypeError` no `request`, porque é erro de configuração do teste.
   */
  readonly nextPickupCode?: () => string;
  /**
   * N17 (`docs/plano-m5.md`): fora da homologação, `POST /v1/trips` responde `503
   * trips_not_available` até o M6. Padrão `true` — o mock representa um ambiente de testes, e
   * desligar isto quebraria quem já chama `request()` sem passar a opção (ex.: os apps em modo
   * demonstração). Mesmo padrão de `ALLOW_TEST_FARES` (`@vuumbora/domain`, `quote.ts`).
   */
  readonly allowUnbilledTrips?: boolean;
}

/** Hooks que progridem a corrida — o que o simulador antigo fazia a golpes de `setTimeout`. */
export interface MockPassengerRideControl {
  /**
   * Tenta mover a corrida para `to`, com a MESMA validação do domínio. `assignedDriverId`: passe
   * ao ir para `driver_assigned` — é por ele que `setDriverSummary` resolve A QUEM atribuir o
   * resumo (R2); sem ele, a corrida fica sem motorista atribuído na store mesmo com `to:
   * 'driver_assigned'`, e nenhum resumo aparece no snapshot.
   */
  advance(tripId: TripId, to: TripStatus, assignedDriverId?: string): TripTransitionResult;
  /**
   * Anexa o resumo do motorista ATUALMENTE atribuído (R2, reconferência da Nova): só tem efeito se
   * `summary.driverId` for exatamente quem a store diz estar atribuído agora — de um motorista que
   * não é mais o atribuído é ignorado em silêncio. Isso evita o resumo de um motorista que já saiu
   * reaparecer para o PRÓXIMO motorista atribuído (antes, o resumo era guardado por `tripId`, e um
   * `tripId` reaproveitado por um motorista novo herdava o resumo do antigo até alguém chamar isto
   * de novo).
   */
  setDriverSummary(tripId: TripId, summary: TripDriverSummary): void;
  /** Cancelamento com autor — motorista em `driver_assigned`/`driver_en_route` volta para a busca. */
  cancel(tripId: TripId, actor: CancelActor): TripTransitionResult;
  /**
   * Move para `failed` com o motivo (M5 §9/N14) — faz o papel do `search_timeout` do despacho (C5,
   * fora desta fatia): busca esgotada sem motorista. Mesma validação do domínio de `advance`.
   */
  fail(tripId: TripId, reason: TripFailureReason): TripTransitionResult;
  /** Emite um ping de localização para quem está inscrito (não muda o status). */
  emitLocation(tripId: TripId, point: GeoPoint, extra?: { readonly heading?: number; readonly at?: string }): void;
  /** Liga/desliga uma categoria EM TEMPO DE EXECUÇÃO — simula o §13.3 mudando entre a cotação e o pedido. */
  setCategoryEnabled(categoryId: string, enabled: boolean): void;
  snapshot(tripId: TripId): PassengerTripSnapshot | undefined;
}

export interface MockPassengerRide {
  readonly port: PassengerRidePort;
  readonly favoritePort: FavoriteDriverPort;
  readonly safetyPort: SafetyPort;
  readonly messages: MockTripMessages;
  /** `GET /v1/share/:token` (M5 §9/C12) — a página PÚBLICA, sem login; `port.share()` é quem cria o link. */
  readonly publicSharePort: PublicShareViewPort;
  /** `GET /v1/realtime` (M5 §4.2) — uma por app; ver `realtime-mock.ts`. */
  readonly realtimeConnection: RealtimeConnection;
  readonly control: MockPassengerRideControl;
}

function fareOf(amountCents: number): CategoryQuote['estimate'] {
  return { kind: 'estimate', total: { amountCents, currency: 'BRL' } };
}

const DEFAULT_HISTORY_LIMIT = 20;
const MAX_HISTORY_LIMIT = 50;

/** Terminal = sem saída na máquina de estados do servidor (completed, cancelled, failed). */
function isTerminalStatus(status: TripStatus): boolean {
  return TRIP_TRANSITIONS[status].length === 0;
}

export function createMockPassengerRidePort(options: MockPassengerRideOptions = {}): MockPassengerRide {
  const clock = options.clock ?? Date.now;
  const quoteTtlMs = options.quoteTtlMs ?? DEFAULT_QUOTE_TTL_MS;
  const fixtures = options.categories ?? DEFAULT_CATEGORIES;
  const store = options.store ?? createTripStore(clock);
  let counter = 0;
  const nextId = options.nextId ?? (() => `mock-${++counter}`);
  const nextPickupCode = options.nextPickupCode ?? randomPickupCode;
  const allowUnbilledTrips = options.allowUnbilledTrips ?? true; // N17

  const fixtureById = new Map(fixtures.map((f) => [f.categoryId, f] as const));
  const enabledOverrides = new Map<string, boolean>();
  /** `current()`: a última corrida pedida por ESTE passageiro — `null` se ela já é terminal. */
  let currentTripId: TripId | undefined;
  /** Favorito guardado por este passageiro (M5 §9) — nunca exposto com disponibilidade (N22). */
  let favoriteDriver: FavoriteDriver | undefined;
  const quotesById = new Map<
    string,
    { readonly categoryId: string; readonly expiresAtMs: number; readonly origin: Place; readonly destination: Place }
  >();
  /** Por `driverId` (R2) — NUNCA por `tripId`: ver o porquê no JSDoc de `MockPassengerRideControl.setDriverSummary`. */
  const driverSummaries = new Map<string, TripDriverSummary>();

  const requestCache = createIdempotencyCache<Result<{ readonly tripId: TripId; readonly status: TripStatus }>>();
  const cancelCache = createIdempotencyCache<Result<{ readonly status: TripStatus }>>();
  const rateCache = createIdempotencyCache<Result<void>>();
  /** `rate()`: uma corrida avaliada não pode ser avaliada de novo (M5 §9). */
  const ratedTrips = new Set<TripId>();

  // ---- "não é o motorista da foto" (0065) ----
  const driverMismatchCache = createIdempotencyCache<Result<SafetyAlertResult>>();
  let mismatchCounter = 0;
  const nextMismatchId = () => `mismatch-${++mismatchCounter}`;
  /** Um alerta por corrida (espelha o servidor, `relation-service.ts`): repetir devolve o MESMO id. */
  const driverMismatchAlertByTrip = new Map<TripId, string>();

  // ---- link compartilhado (M5 §9/C12): um token por corrida, nunca trocado ----
  let shareCounter = 0;
  const nextShareToken = options.nextShareToken ?? (() => `share-${++shareCounter}`);
  const shareCache = createIdempotencyCache<Result<TripShareLink>>();
  const shareTokenByTrip = new Map<TripId, string>();
  const tripByShareToken = new Map<string, TripId>();

  // ---- histórico (item 3, PP-12): rascunho por tripId desde o pedido, fechado quando a corrida termina ----
  interface HistoryDraft {
    readonly requestedAtMs: number;
    readonly origin: Place;
    readonly destination: Place;
    readonly categoryId: string;
    readonly distanceM: number;
    readonly durationS: number;
    readonly fare: Money;
  }
  const historyDrafts = new Map<TripId, HistoryDraft>();
  /** Mais recente primeiro — é como `history()` devolve a página (sem paginação real de banco). */
  const historyEntries: PassengerTripHistoryEntry[] = [];

  function watchForHistory(tripId: TripId): void {
    const stop = store.subscribe(tripId, (event) => {
      if (event.type !== 'status' || !isTerminalStatus(event.status)) return;
      const draft = historyDrafts.get(tripId);
      if (draft) {
        const record = store.get(tripId);
        const driver = record ? driverSummaryFor(record) : undefined;
        historyEntries.unshift({
          tripId,
          status: event.status,
          requestedAt: new Date(draft.requestedAtMs).toISOString(),
          endedAt: new Date(clock()).toISOString(),
          origin: draft.origin,
          destination: draft.destination,
          categoryId: draft.categoryId,
          distanceM: draft.distanceM,
          durationS: draft.durationS,
          // P2 (conferência da Nova, PP-12): dinheiro só em completed — cancelled/failed nunca
          // chegaram a cobrar nada. cancellationFee fica de fora até a decisão 15 (M6) existir.
          ...(event.status === 'completed' ? { fare: draft.fare } : {}),
          ...(driver ? { driver } : {}),
          // D-12: o código de embarque NUNCA entra aqui (minimização, PP-14) — o rascunho nem o tem.
        });
        historyDrafts.delete(tripId);
      }
      stop();
    });
  }

  function isEnabled(categoryId: string): boolean {
    return enabledOverrides.get(categoryId) ?? fixtureById.get(categoryId)?.enabled ?? false;
  }

  async function quote(input: QuoteInput): Promise<Result<Quote>> {
    if (options.isOutsideServiceArea?.(input.origin) || options.isOutsideServiceArea?.(input.destination)) {
      return failWith(quoteConflict('outside_service_area'));
    }
    const kind = input.kind ?? 'ride';
    const categories: CategoryQuote[] = [];
    for (const fixture of fixtures) {
      if (fixture.kind !== kind || !isEnabled(fixture.categoryId)) continue; // B1: desligada não aparece
      const quoteId = nextId();
      const expiresAtMs = clock() + quoteTtlMs;
      quotesById.set(quoteId, { categoryId: fixture.categoryId, expiresAtMs, origin: input.origin, destination: input.destination });
      categories.push({
        categoryId: fixture.categoryId,
        quoteId,
        expiresAt: new Date(expiresAtMs).toISOString(),
        estimate: fareOf(fixture.amountCents),
        distanceM: fixture.distanceM,
        durationS: fixture.durationS,
        pickupEtaRangeS: { min: fixture.pickupEtaS, max: fixture.pickupEtaS + PICKUP_ETA_RANGE_STEP_S },
        availability: fixture.availability,
      });
    }
    return succeed({ categories });
  }

  async function request(
    input: RequestRideInput,
    idempotencyKey: string,
  ): Promise<Result<{ readonly tripId: TripId; readonly status: TripStatus }>> {
    // N17: fora da homologação a corrida sem cobrança não existe ainda — 503, antes até da
    // idempotência (não é um resultado desta requisição para lembrar, é o serviço inteiro fora).
    if (!allowUnbilledTrips) return failWith(tripsNotAvailable());

    const body = fingerprint(input);
    const cached = requestCache.get(idempotencyKey);
    if (cached) return cached.fingerprint === body ? cached.result : failWith(requestConflict('idempotency_key_reused'));

    const result = ((): Result<{ readonly tripId: TripId; readonly status: TripStatus }> => {
      // I4: um passageiro tem no máximo uma corrida NÃO terminal (achado da Nova no C0) — checa
      // ANTES da cotação, porque a resposta não depende dela: você não pode pedir outra enquanto a
      // de agora não terminou, ponto. No servidor real isto é um índice único parcial; aqui é só a
      // leitura do ponteiro que `current()` também usa — mesma fonte, nunca duas verdades.
      if (currentTripId) {
        const active = store.get(currentTripId);
        if (active && !isTerminalStatus(active.status)) return failWith(requestConflict('active_trip_exists'));
      }
      const found = quotesById.get(input.quoteId);
      if (!found) return failWith(notFound());
      if (clock() >= found.expiresAtMs) return failWith(requestConflict('quote_expired'));
      if (!isEnabled(found.categoryId)) return failWith(requestConflict('category_unavailable')); // B1: desligada ENTRE a cotação e o pedido

      const tripId = nextId() as TripId;
      store.create(tripId, 'requested'); // B2: fica em requested (Pix antes da corrida, S5) — não avança sozinho
      store.setPickupCode(tripId, generatePickupCode(nextPickupCode)); // D-12: um código por corrida, desde o pedido
      currentTripId = tripId; // current(): a corrida mais recente pedida por este passageiro
      const fixture = fixtureById.get(found.categoryId);
      if (fixture) {
        historyDrafts.set(tripId, {
          requestedAtMs: clock(),
          origin: found.origin,
          destination: found.destination,
          categoryId: found.categoryId,
          distanceM: fixture.distanceM,
          durationS: fixture.durationS,
          fare: fareOf(fixture.amountCents).total,
        });
        watchForHistory(tripId);
      }
      return succeed({ tripId, status: 'requested' as TripStatus });
    })();

    requestCache.set(idempotencyKey, body, result);
    return result;
  }

  /**
   * A2/R2: resolve pelo `assignedDriverId` ATUAL da store, nunca por um valor guardado à parte do
   * `tripId` — assim um motorista que já saiu nunca "empresta" o resumo para quem assumiu depois
   * dele (R2 da reconferência: com a chave por `tripId`, a limpeza só acontecia quando alguém LIA o
   * snapshot durante a busca; sem essa leitura, o resumo antigo sobrevivia e era servido para o
   * motorista NOVO, que nunca teve o próprio resumo anexado).
   */
  function driverSummaryFor(record: { readonly status: TripStatus; readonly assignedDriverId?: string }): TripDriverSummary | undefined {
    if (!DRIVER_ASSIGNED_STATUSES.has(record.status) || !record.assignedDriverId) return undefined;
    return driverSummaries.get(record.assignedDriverId);
  }

  /** D-12: o código só sai nas fases de `isPickupCodeVisible`; em qualquer outra, nem a chave existe no objeto. */
  function pickupCodeFor(tripId: TripId, status: TripStatus): string | undefined {
    return isPickupCodeVisible(status) ? store.pickupCode(tripId) : undefined;
  }

  function buildSnapshot(
    tripId: TripId,
    record: { readonly status: TripStatus; readonly seq: number; readonly assignedDriverId?: string },
  ): PassengerTripSnapshot {
    const driver = driverSummaryFor(record);
    const pickupCode = pickupCodeFor(tripId, record.status);
    // M5 §9/N14: só existe motivo para olhar quando a corrida de fato falhou.
    const failureReason = record.status === 'failed' ? store.failureReason(tripId) : undefined;
    return {
      tripId,
      status: record.status,
      seq: record.seq,
      ...(driver ? { driver } : {}),
      ...(pickupCode !== undefined ? { pickupCode } : {}),
      ...(failureReason !== undefined ? { failureReason } : {}),
    };
  }

  async function status(tripId: TripId): Promise<Result<PassengerTripSnapshot>> {
    const record = store.get(tripId);
    return record ? succeed(buildSnapshot(tripId, record)) : failWith(notFound());
  }

  /**
   * `GET /v1/trips/current` (M5 §9): a última corrida pedida por este passageiro, só se ainda NÃO
   * terminal — senão `null`. Não lança `not_found`: ausência de corrida ativa é um resultado válido.
   */
  async function current(): Promise<Result<PassengerTripSnapshot | null>> {
    if (!currentTripId) return succeed(null);
    const record = store.get(currentTripId);
    if (!record || isTerminalStatus(record.status)) return succeed(null);
    const draft = historyDrafts.get(currentTripId);
    return succeed({
      ...buildSnapshot(currentTripId, record),
      ...(draft ? { origin: draft.origin, destination: draft.destination } : {}),
    });
  }

  async function cancel(
    tripId: TripId,
    input: { readonly reason?: CancelReason },
    idempotencyKey: string,
  ): Promise<Result<{ readonly status: TripStatus }>> {
    // R6 (reconferência da Nova): a impressão inclui o tripId — sem ele, a MESMA chave usada em
    // OUTRA corrida com o mesmo `input` (ex.: {} sem reason) batia no cache e devolvia o resultado
    // da corrida ERRADA, sem tocar na corrida que de fato devia ser cancelada.
    const body = fingerprint({ tripId, ...input });
    const cached = cancelCache.get(idempotencyKey);
    if (cached) return cached.fingerprint === body ? cached.result : failWith(cancelConflict('idempotency_key_reused'));

    const result = ((): Result<{ readonly status: TripStatus }> => {
      const record = store.get(tripId);
      if (!record) return failWith(notFound());
      const outcome = cancelTrip(record.status, 'passenger');
      if (!outcome.ok) return failWith(cancelConflict('invalid_transition'));
      store.setStatus(tripId, outcome.state);
      return succeed({ status: outcome.state }); // cancellationFee: decisão 15 (M6) — o mock nunca cobra
    })();

    cancelCache.set(idempotencyKey, body, result);
    return result;
  }

  /**
   * `POST /v1/trips/:id/rating` (M5 §9). Ordem: `400 validation` (`fields.stars`) se `stars` não
   * for inteiro de 1 a 5 — validação de ENTRADA, ANTES da idempotência (mesmo padrão do
   * `pickupCode` em `start`: não é tentativa de avaliar, a mesma chave segue valendo depois de
   * corrigido) — depois `404`, depois os `409` (`not_completed`, `already_rated`,
   * `rating_window_closed`).
   */
  async function rate(tripId: TripId, input: RateTripInput, idempotencyKey: string): Promise<Result<void>> {
    const stars: unknown = (input as { readonly stars?: unknown } | null | undefined)?.stars;
    if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5) {
      return failWith(validation({ stars: 'stars precisa ser um inteiro de 1 a 5.' }));
    }
    if ((input.comment?.trim().length ?? 0) > 500) return failWith(validation({ comment: 'Use até 500 letras no comentário.' }));

    const body = fingerprint({ tripId, ...input });
    const cached = rateCache.get(idempotencyKey);
    if (cached) return cached.fingerprint === body ? cached.result : failWith(rateConflict('idempotency_key_reused'));

    const result = ((): Result<void> => {
      const record = store.get(tripId);
      if (!record) return failWith(notFound());
      if (record.status !== 'completed') return failWith(rateConflict('not_completed'));
      if (ratedTrips.has(tripId)) return failWith(rateConflict('already_rated'));
      const entry = historyEntries.find((e) => e.tripId === tripId);
      const endedMs = entry ? Date.parse(entry.endedAt) : clock(); // defensivo: completed sempre tem entrada
      if (clock() - endedMs > RATING_WINDOW_DAYS * 24 * 60 * 60 * 1000) return failWith(rateConflict('rating_window_closed'));

      ratedTrips.add(tripId);
      // M5 §9: avaliar com favorite:true favorita o motorista no mesmo golpe — já sabemos que a
      // corrida terminou COM ele (`record.status === 'completed'`), então nenhuma checagem extra.
      if (input.favorite === true && entry?.driver) {
        favoriteDriver = { driverId: entry.driver.driverId, firstName: entry.driver.firstName };
      }
      return succeed(undefined);
    })();

    rateCache.set(idempotencyKey, body, result);
    return result;
  }

  /**
   * `POST /v1/trips/:id/share` (M5 §9/C12). Mesmo padrão de `cancel()` (R6): a impressão inclui o
   * `tripId`, para a MESMA chave usada em OUTRA corrida nunca devolver o link errado. Idempotente
   * de verdade: a MESMA corrida sempre devolve o MESMO token, mesmo com chaves de idempotência
   * diferentes em chamadas diferentes — é o link único da viagem, não "uma resposta por chave".
   */
  async function share(tripId: TripId, idempotencyKey: string): Promise<Result<TripShareLink>> {
    const body = fingerprint({ tripId });
    const cached = shareCache.get(idempotencyKey);
    if (cached) return cached.fingerprint === body ? cached.result : failWith(shareConflict('idempotency_key_reused'));

    const result = ((): Result<TripShareLink> => {
      const record = store.get(tripId);
      if (!record) return failWith(notFound());
      let token = shareTokenByTrip.get(tripId);
      if (!token) {
        token = nextShareToken();
        shareTokenByTrip.set(tripId, token);
        tripByShareToken.set(token, tripId);
      }
      return succeed({
        token,
        url: `https://vuumbora.invalid/share/${encodeURIComponent(token)}`,
        expiresAt: new Date(clock() + SHARE_LINK_TTL_MS).toISOString(),
      });
    })();

    shareCache.set(idempotencyKey, body, result);
    return result;
  }

  /**
   * `POST /v1/trips/:id/driver-mismatch` (0065): mesma validação do servidor (`!trip.driverId ||
   * TERMINAL_STATUSES.has(trip.status)` → `invalid_transition`). Um alerta por corrida: achado
   * ANTES da checagem de idempotência normal, porque vale mesmo com uma `idempotencyKey` nova —
   * é a regra de negócio "um por corrida", não a de retry.
   */
  async function reportDriverMismatch(tripId: TripId, idempotencyKey: string): Promise<Result<SafetyAlertResult>> {
    const body = fingerprint({ tripId });
    const cached = driverMismatchCache.get(idempotencyKey);
    if (cached) return cached.fingerprint === body ? cached.result : failWith(driverMismatchConflict('idempotency_key_reused'));

    const result = ((): Result<SafetyAlertResult> => {
      const record = store.get(tripId);
      if (!record) return failWith(notFound());
      const existing = driverMismatchAlertByTrip.get(tripId);
      if (existing) return succeed({ alertId: existing }); // mesmo aviso, nunca um segundo
      if (!record.assignedDriverId || isTerminalStatus(record.status)) return failWith(driverMismatchConflict('invalid_transition'));
      const alertId = nextMismatchId();
      driverMismatchAlertByTrip.set(tripId, alertId);
      return succeed({ alertId });
    })();

    driverMismatchCache.set(idempotencyKey, body, result);
    return result;
  }

  /**
   * `GET /v1/trips/:id/receipt` (M5 §9): mesmo formato de um item de `history()` — reaproveita
   * `historyEntries` (só guarda corrida TERMINAL, PP-12), nunca recalcula nada. `404 not_found`:
   * corrida inexistente neste mock (o mock não tem "conta de outro passageiro" para simular o
   * outro lado do mesmo `not_found` — isso só a rota real distingue, sem vazar, no servidor).
   * `409 not_completed`: a corrida existe na store mas ainda não chegou a uma fase terminal.
   */
  async function receipt(tripId: TripId): Promise<Result<PassengerTripHistoryEntry>> {
    const entry = historyEntries.find((e) => e.tripId === tripId);
    if (entry) return succeed(entry);
    if (!store.get(tripId)) return failWith(notFound());
    return failWith(receiptConflict('not_completed'));
  }

  /** O mock não tem posição de motorista: nunca há caminho a mostrar. */
  async function liveRoute(tripId: TripId): Promise<Result<QuoteRoute | null>> {
    return store.get(tripId) ? succeed(null) : failWith(notFound());
  }

  function subscribe(tripId: TripId, onEvent: (event: TripEvent) => void): () => void {
    return store.subscribe(tripId, onEvent);
  }

  async function history(input: PassengerTripHistoryInput): Promise<Result<TripHistoryPage<PassengerTripHistoryEntry>>> {
    if (input.from !== undefined && Number.isNaN(Date.parse(input.from))) return failWith(validation({ from: 'Data inicial inválida.' }));
    if (input.to !== undefined && Number.isNaN(Date.parse(input.to))) return failWith(validation({ to: 'Data final inválida.' }));
    const fromMs = input.from !== undefined ? Date.parse(input.from) : undefined;
    const toMs = input.to !== undefined ? Date.parse(input.to) : undefined;
    if (fromMs !== undefined && toMs !== undefined && fromMs > toMs) {
      return failWith(validation({ from: 'Período inválido: data inicial depois da data final.' }));
    }
    const limit = Math.min(MAX_HISTORY_LIMIT, Math.max(1, input.limit ?? DEFAULT_HISTORY_LIMIT));

    const filtered = historyEntries.filter((entry) => {
      const requestedMs = Date.parse(entry.requestedAt);
      if (fromMs !== undefined && requestedMs < fromMs) return false;
      if (toMs !== undefined && requestedMs > toMs) return false;
      return true;
    });

    // Cursor opaco: o tripId do último item da página anterior (só vale para este mock em memória).
    let startIndex = 0;
    if (input.cursor !== undefined) {
      const at = filtered.findIndex((entry) => entry.tripId === input.cursor);
      startIndex = at === -1 ? filtered.length : at + 1;
    }
    const items = filtered.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < filtered.length;
    const lastItem = items[items.length - 1];
    const nextCursor = hasMore && lastItem ? lastItem.tripId : undefined;
    return succeed({ items, ...(nextCursor !== undefined ? { nextCursor } : {}) });
  }

  const control: MockPassengerRideControl = {
    advance(tripId, to, assignedDriverId) {
      const record = store.get(tripId);
      if (!record) return { ok: false, from: to, to, reason: 'Corrida inexistente neste mock.' };
      const result = transitionTrip(record.status, to);
      if (result.ok) store.setStatus(tripId, result.state, assignedDriverId);
      return result;
    },
    setDriverSummary(tripId, summary) {
      // R2: ignora em silêncio se este motorista não é (mais) o atribuído a esta corrida AGORA.
      const record = store.get(tripId);
      if (record && DRIVER_ASSIGNED_STATUSES.has(record.status) && record.assignedDriverId === summary.driverId) {
        driverSummaries.set(summary.driverId, summary);
      }
    },
    cancel(tripId, actor) {
      const record = store.get(tripId);
      if (!record) return { ok: false, from: 'cancelled', to: 'cancelled', reason: 'Corrida inexistente neste mock.' };
      const result = cancelTrip(record.status, actor);
      if (result.ok) store.setStatus(tripId, result.state);
      return result;
    },
    fail(tripId, reason) {
      const record = store.get(tripId);
      if (!record) return { ok: false, from: 'failed', to: 'failed', reason: 'Corrida inexistente neste mock.' };
      const result = transitionTrip(record.status, 'failed');
      if (result.ok) {
        store.setFailureReason(tripId, reason); // antes do setStatus: quem assina já vê o motivo no primeiro status 'failed'
        store.setStatus(tripId, result.state);
      }
      return result;
    },
    emitLocation(tripId, point, extra) {
      store.emitLocation(tripId, point, extra);
    },
    setCategoryEnabled(categoryId, enabled) {
      enabledOverrides.set(categoryId, enabled);
    },
    snapshot(tripId) {
      const record = store.get(tripId);
      return record ? buildSnapshot(tripId, record) : undefined;
    },
  };

  // M5 §9: favorito nunca leva disponibilidade (N22) — exige corrida CONCLUÍDA com o motorista, e
  // reaproveita `historyEntries` (já é a fonte de "corridas concluídas deste passageiro").
  const favoritePort: FavoriteDriverPort = {
    async get() {
      return succeed(favoriteDriver ?? null);
    },
    async set(input: SetFavoriteDriverInput) {
      const completedWithDriver = historyEntries.find((entry) => entry.status === 'completed' && entry.driver?.driverId === input.driverId);
      if (!completedWithDriver?.driver) return failWith(favoriteConflict('no_completed_trip_with_driver'));
      favoriteDriver = { driverId: completedWithDriver.driver.driverId, firstName: completedWithDriver.driver.firstName };
      return succeed(favoriteDriver);
    },
    async clear() {
      favoriteDriver = undefined; // idempotente: já não ter favorito também é sucesso
      return succeed(undefined);
    },
  };

  // M5 §8: o passageiro sempre pode alertar pela PRÓPRIA corrida, enquanto ela existir neste mock.
  const safetyPort = createMockSafetyPort({ canAlert: (tripId) => store.get(tripId) !== undefined });
  const messages = createMockTripMessages({ exists: (tripId) => store.get(tripId) !== undefined, reply: 'Certo! Estou chegando.' });

  // M5 §9/C12: a página PÚBLICA (sem login) lida pelo token — nunca pelo tripId direto. Link morre
  // (mesmo `404`, sem distinguir de "token nunca existiu") assim que a corrida chega a um estado
  // TERMINAL — "até o fim da corrida", não até o teto de `expiresAt`.
  const publicSharePort: PublicShareViewPort = {
    async view(token: string): Promise<Result<SharedTripSnapshot>> {
      const tripId = typeof token === 'string' ? tripByShareToken.get(token) : undefined;
      if (!tripId) return failWith(notFound());
      const record = store.get(tripId);
      if (!record || isTerminalStatus(record.status)) return failWith(notFound());
      const driver = driverSummaryFor(record);
      return succeed({
        status: record.status,
        ...(driver ? { driver: { firstName: driver.firstName, plate: driver.plate } } : {}),
      });
    },
  };

  // M5 §4.2: uma conexão por app, sobre a MESMA store — `trip.status`/`trip.location` de qualquer
  // corrida que o app assinar (o passageiro não tem `offer.*`/`driver.availability`, só o motorista).
  const { connection: realtimeConnection } = createMockRealtimeConnection({ clock, store, accountType: 'passenger' });

  return {
    port: { quote, request, status, current, cancel, subscribe, history, rate, share, receipt, liveRoute, reportDriverMismatch },
    favoritePort,
    safetyPort,
    messages,
    publicSharePort,
    realtimeConnection,
    control,
  };
}
