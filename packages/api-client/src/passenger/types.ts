/**
 * Tipos e porta do PASSAGEIRO: cotação (§6.2), corrida e tempo real. `PassengerRidePort` mora
 * aqui (não em `index.ts`) para o mock poder importá-la sem depender do barril público — mesmo
 * padrão de `identity/types.ts` + `identity/mock-adapter.ts`.
 *
 * Revisado na conferência da Nova (`docs/contratos/conferencia-f08-nova.md`, bloco B):
 * - **B1**: um `quoteId` POR CATEGORIA (não um só para todas); `kind` (`ride`/`delivery`) escolhe
 *   o conjunto de categorias; categoria DESLIGADA (Entrega, Motorista mulher até a D-08) não volta
 *   na cotação; `availability: 'none'` é só "sem motorista estimado agora" — o pedido é aceito
 *   mesmo assim (termina em `failed` se ninguém aparecer).
 * - **B2**: `request` devolve `{ tripId, status }` — a corrida pode ficar em `requested` (Pix
 *   antes da corrida, S5), não só em `searching_driver`.
 * - **B3**: `cancel` recebe `reason?` e devolve `{ status, cancellationFee? }`, não `void`.
 * - **B4**: o snapshot do passageiro (`PassengerTripSnapshot`) é o dele — não é o do motorista.
 */
import type { QuoteRoute } from './geo-types';
import type { Money, Place, TripId, TripStatus } from '@vuumbora/domain';
import type { FareEstimate } from '@vuumbora/domain/passenger';
import type { Result } from '../index';
import type { FavoriteDriver, SafetyAlertResult, TripBaseSnapshot, TripFailureReason, TripHistoryPage, TripRealtimePort, TripSharePort } from '../trip/types';

/**
 * §5.3: oferta pequena = espera maior. NÃO bloqueia o pedido — só avisa antes (ver B1). `'unknown'`
 * (N23, decisão da Nova em 02/12/2026): o servidor real (M4 G3/G4) nunca calculou isto — exigiria o
 * despacho rodar ANTES de a corrida existir, o que não foi construído (fica para a fatia C5b). Campo
 * sem fonte de dado vira `'unknown'`, nunca um valor plausível com cara de medido — `'high'`/`'low'`/
 * `'none'` continuam existindo para quem realmente calcula (hoje só o mock).
 */
export type CategoryAvailability = 'high' | 'low' | 'none' | 'unknown';

export interface CategoryQuote {
  readonly categoryId: string;
  /** Cotação DESTA categoria — cada uma com a própria validade (B1; `fare_quotes` no anexo de dados). */
  readonly quoteId: string;
  /** ISO 8601 com offset. */
  readonly expiresAt: string;
  readonly estimate: FareEstimate;
  readonly distanceM: number;
  readonly durationS: number;
  /**
   * Faixa, nunca minuto exato (N23) — mesmo com a Matrix o número exato mentiria: o despacho é
   * sequencial e a estimativa de PRÉ-pedido ignora as recusas pelo caminho (até 180 s de ofertas antes
   * de alguém aceitar). `null` = sem dado nenhum para estimar (hoje: o adaptador `http` real, que não
   * tem ESTE cálculo até a fatia C5b — ver `availability`). A Matrix fica FORA da cotação de propósito:
   * o teto de chamadas por minuto é o MESMO do despacho (caminho crítico); gastar esse teto em cotação
   * derrubaria a atribuição de motorista por uma estimativa de pré-pedido.
   */
  readonly pickupEtaRangeS: { readonly min: number; readonly max: number } | null;
  readonly availability: CategoryAvailability;
}

/** `POST /v1/quotes`. Categorias desligadas simplesmente não aparecem na lista. */
export interface Quote {
  readonly categories: readonly CategoryQuote[];
}

export interface QuoteInput {
  readonly origin: Place;
  readonly destination: Place;
  /** Padrão `'ride'`. Entrega está desligada (§13.3): `kind: 'delivery'` sempre volta sem categorias. */
  readonly kind?: 'ride' | 'delivery';
}

/** A categoria vem da cotação (B1) — não existe mais `categoryId` aqui. */
export interface RequestRideInput {
  readonly quoteId: string;
  /**
   * No M5, só `'test'` é aceito pelo servidor real (sem processamento de pagamento ainda — M6).
   * Tipo continua `string` de propósito: este mock não impõe o valor (`options.allowUnbilledTrips`
   * cobre o N17 que importa aqui — ver `../trip/result.ts#tripsNotAvailable`), então quem já chama
   * esta porta com outro valor em modo demonstração não quebra.
   */
  readonly paymentMethodId: string;
  /**
   * Pede a janela exclusiva do favorito antes da fila normal (§3.3, N21/N22) — sem efeito se o
   * passageiro não tiver favorito. O passageiro NUNCA recebe aviso sobre isso de volta (N22): este
   * campo só importa para o despacho (C5), fora desta fatia.
   */
  readonly preferFavorite?: boolean;
}

/** Provisório — valores finais saem no M6 (decisão 15). */
export type CancelReason = 'change_of_plans' | 'driver_too_far' | 'found_another_way' | 'other';

export interface TripDriverSummary {
  readonly driverId: string;
  readonly firstName: string;
  readonly plate: string;
  /**
   * Modelo e cor do veículo — acréscimo PP-12 (decisão do dono em 22/11/2026,
   * `docs/fichas-de-tela/README.md`): sem eles o passageiro não reconhece o carro na rua, e isso é
   * segurança, não estética (o plano já previa os dois, `plano-sistema-arquitetura.md:615`).
   * OPCIONAIS aqui (não no servidor, que sempre os envia) só para não quebrar quem já constrói este
   * tipo sem eles hoje (ex.: `apps/passenger/src/sim/rideSimulator.ts`) — a tela trata ausência como
   * "dado indisponível", nunca como "sem veículo".
   */
  readonly vehicleModel?: string;
  readonly vehicleColor?: string;
  /** Nota média do motorista (1 a 5). Ausente = motorista sem avaliação ainda (recém-aprovado). */
  readonly rating?: number;
  /**
   * `docs/contrato-foto-motorista.md` §Passageiro: URL https completa, a mesma foto aprovada do
   * cadastro (`profile_photo`). Gira no máximo 1x/hora e vale de 1 a 2 horas — nunca guardada além
   * da sessão em memória. Ausente: motorista sem foto aprovada (não devia acontecer — sem ela o
   * motorista não fica online — mas a tela trata como "sem foto", nunca erro).
   */
  readonly photoUrl?: string;
}

/**
 * Snapshot do PASSAGEIRO (B4). `driver` só aparece enquanto a corrida tem motorista atribuído —
 * depois de uma volta para a busca (ou cancelamento), desaparece (A2): nunca mostra o motorista
 * antigo.
 */
export interface PassengerTripSnapshot extends TripBaseSnapshot {
  readonly driver?: TripDriverSummary;
  /**
   * Código de embarque (plano D-12; decisão do dono em 22/11/2026: PIN em todas as categorias). O
   * passageiro diz este código ao motorista, e a corrida só começa com ele
   * (`DriverTripPort.start`).
   *
   * - **Formato:** exatamente 4 algarismos, como texto (`"0482"`: zero à esquerda vale, por isso não
   *   é número). Regra em `isPickupCodeFormat`, `@vuumbora/domain`.
   * - **Quando aparece:** só em `driver_assigned`, `driver_en_route` e `driver_arrived`
   *   (`isPickupCodeVisible`, `@vuumbora/domain`). Ausente antes de haver motorista, ausente a partir
   *   de `in_progress` e nas fases terminais.
   * - **Um por corrida:** gerado no pedido e estável até o fim, mesmo se um motorista devolver a
   *   corrida para a busca e outro assumir. Só se diz o código em `driver_arrived`, e dali a corrida
   *   não volta para a busca; quem saiu antes nunca o ouviu, e a guarda de atribuição (A3) impede
   *   quem saiu de usar o `start`.
   * - **Nunca no histórico** (`PassengerTripHistoryEntry` não tem este campo, minimização PP-14) e
   *   **nunca no lado do motorista** (`DriverTripSnapshot`, `RideOffer` e os eventos de tempo real
   *   não o carregam): o motorista pede o código, e é isso que prova que o passageiro entrou no
   *   carro certo.
   * - **Não vem no evento de tempo real.** O evento `status` avisa a fase; quem precisa do código
   *   lê `status()`, como já faz com `driver`.
   */
  readonly pickupCode?: string;
  /** Só em `status: 'failed'` — por que a busca terminou sem motorista (M5 §9/N14). */
  readonly failureReason?: TripFailureReason;
  /**
   * Trajeto pedido. Só em `current()`, para o app reaberto no meio da corrida voltar com mapa e
   * endereço. `status()` é consultada em laço e nunca o traz: ausência ali não quer dizer nada.
   */
  readonly origin?: Place;
  readonly destination?: Place;
}

/** `GET /v1/trips?cursor`, página de histórico. Nunca "todas de uma vez" — paginação sempre. */
export interface PassengerTripHistoryInput {
  readonly cursor?: string;
  /** Padrão 20, teto 50 — nunca o histórico inteiro de uma só vez. */
  readonly limit?: number;
  /** Período (ISO 8601 com offset), ambos opcionais, filtra por `requestedAt`. `from` depois de `to` é `400 validation`. */
  readonly from?: string;
  readonly to?: string;
}

/** Uma viagem já terminada do histórico do passageiro — acréscimo PP-12 (período) + item 3 do pedido. */
export interface PassengerTripHistoryEntry {
  readonly tripId: TripId;
  /** Sempre terminal: `completed`, `cancelled` ou `failed`. */
  readonly status: TripStatus;
  readonly requestedAt: string;
  readonly endedAt: string;
  readonly origin: Place;
  readonly destination: Place;
  readonly categoryId: string;
  readonly distanceM: number;
  readonly durationS: number;
  /**
   * Valor final COBRADO — não a estimativa (o domínio separa os dois tipos de propósito, ver
   * `FareEstimate`). Presente só em `completed` (achado P2 da conferência da Nova sobre a PP-12,
   * `docs/contratos/conferencia-pp12-nova.md`): uma corrida `cancelled`/`failed` nunca foi cobrada.
   */
  readonly fare?: Money;
  /**
   * Taxa de cancelamento, quando existir — presente só em `cancelled`. Depende da decisão 15 (M6),
   * ainda em aberto: até ela sair, este campo nunca é preenchido (mesmo motivo de
   * `PassengerRidePort.cancel`'s `cancellationFee?`, já provisório por lá).
   */
  readonly cancellationFee?: Money;
  /** Só presente se a corrida teve motorista atribuído (mesma regra do snapshot, B4). */
  readonly driver?: TripDriverSummary;
}

export interface PassengerRidePort extends TripRealtimePort, TripSharePort {
  /** Sem sessão de corrida ainda — só preço e disponibilidade por categoria. */
  quote(input: QuoteInput): Promise<Result<Quote>>;
  /**
   * `idempotencyKey` evita corrida duplicada em retry/reconexão; a MESMA chave com corpo
   * DIFERENTE é `409 conflict` (`reason: 'idempotency_key_reused'`, achado A4) — nunca reaproveita
   * em silêncio. Outros `409`: `quote_expired`, `category_unavailable` (desligada ENTRE a cotação
   * e o pedido).
   */
  request(input: RequestRideInput, idempotencyKey: string): Promise<Result<{ readonly tripId: TripId; readonly status: TripStatus }>>;
  status(tripId: TripId): Promise<Result<PassengerTripSnapshot>>;
  /**
   * `GET /v1/trips/current` (M5 §9) — a corrida NÃO terminal deste passageiro, ou `null`. É como o
   * app reabre no ponto certo depois de fechado, sem guardar `tripId` em disco. Nunca lança
   * `not_found`: ausência de corrida ativa é um resultado válido (`null`), não um erro.
   */
  current(): Promise<Result<PassengerTripSnapshot | null>>;
  /** `409 conflict`: `invalid_transition` (fase terminal) ou `idempotency_key_reused`. */
  cancel(
    tripId: TripId,
    input: { readonly reason?: CancelReason },
    idempotencyKey: string,
  ): Promise<Result<{ readonly status: TripStatus; readonly cancellationFee?: Money }>>;
  /**
   * Histórico de viagens (`GET /v1/trips?cursor`), com período (item 3 do acréscimo PP-12).
   * `400 validation` em `from`/`to` inválidos ou `from` depois de `to`.
   */
  history(input: PassengerTripHistoryInput): Promise<Result<TripHistoryPage<PassengerTripHistoryEntry>>>;
  /**
   * `GET /v1/trips/:id/route` — caminho que o motorista ainda tem (até o embarque; na viagem, até o destino), calculado na hora. `null`: nada a mostrar agora
   * (fora de `driver_assigned`/`driver_en_route`, ou motorista ainda sem posição). Só peça de novo quando ele sair do
   * caminho: gasta a cota de rotas da cotação. `503 route_unavailable`: siga com a estimativa em linha reta.
   */
  liveRoute(tripId: TripId): Promise<Result<QuoteRoute | null>>;
  /**
   * `GET /v1/trips/:id/receipt` — comprovante de UMA corrida já terminada, no MESMO formato de um
   * item de `history()` (`PassengerTripHistoryEntry`). Rota SEPARADA de `status()` de propósito:
   * aquela é consultada em laço durante a corrida e não deve carregar endereço/preço/distância a
   * cada chamada; esta é um pedido único, só depois do fim. `404 not_found`: corrida inexistente OU
   * de outro passageiro — mesma resposta das duas, nunca revela a existência de corrida alheia.
   * `409 conflict` (`not_completed`): a corrida é do passageiro mas ainda não chegou a uma fase
   * terminal (`completed`, `cancelled` ou `failed`) — ainda não há comprovante.
   */
  receipt(tripId: TripId): Promise<Result<PassengerTripHistoryEntry>>;
  /**
   * `POST /v1/trips/:id/rating` (M5 §9) — só em `completed`, uma vez, até `RATING_WINDOW_DAYS`
   * (`@vuumbora/domain`) depois do fim. Ordem das checagens: `400 validation` (`fields.stars`) se
   * `stars` não for inteiro de 1 a 5 — validação de ENTRADA, fora do cache de idempotência (mesmo
   * padrão do `pickupCode` em `DriverTripPort.start`); `404 not_found` se a corrida não existe;
   * `409 conflict`: `not_completed` (existe, mas não terminou em `completed`), `already_rated`
   * (uma vez só) ou `rating_window_closed`. `favorite: true` favorita o motorista desta corrida no
   * mesmo golpe (mesmo efeito de `FavoriteDriverPort.set`, sem checagem extra — já se sabe que a
   * corrida foi concluída com ele).
   */
  rate(tripId: TripId, input: RateTripInput, idempotencyKey: string): Promise<Result<void>>;
  /**
   * `POST /v1/trips/:id/driver-mismatch` (0065, `docs/contrato-foto-motorista.md` §Passageiro):
   * "não é o motorista da foto" — registra o alerta e pede selfie de conferência ao motorista. Um
   * alerta por corrida: repetir (retry de rede, outro toque) devolve o MESMO `alertId`, nunca cria
   * um segundo. `404 not_found`: corrida inexistente ou de outra pessoa (mesma resposta das duas).
   * `409 conflict` (`invalid_transition`): sem motorista atribuído ainda, ou corrida já encerrada.
   */
  reportDriverMismatch(tripId: TripId, idempotencyKey: string): Promise<Result<SafetyAlertResult>>;
}

/** `POST /v1/trips/:id/rating` (M5 §9). */
export interface RateTripInput {
  /** Inteiro de 1 a 5. */
  readonly stars: number;
  readonly favorite?: boolean;
  /** Até 500 letras, só para a central: o motorista não lê. `400 validation` (`fields.comment`) acima disso. */
  readonly comment?: string;
}

export interface PlacesPort {
  search(query: string): Promise<Result<readonly Place[]>>;
}

/** `PUT /v1/favorite-driver` (M5 §9). */
export interface SetFavoriteDriverInput {
  readonly driverId: string;
}

/**
 * Favorito do PASSAGEIRO (`GET/PUT/DELETE /v1/favorite-driver`, M5 §9). **A resposta nunca traz
 * disponibilidade** (N22) — só o suficiente para a tela mostrar quem é.
 */
export interface FavoriteDriverPort {
  /** `null` se não há favorito guardado — nunca `404` (ausência é um resultado válido). */
  get(): Promise<Result<FavoriteDriver | null>>;
  /** `409 conflict`: `no_completed_trip_with_driver` (nunca houve corrida CONCLUÍDA com ele). */
  set(input: SetFavoriteDriverInput): Promise<Result<FavoriteDriver>>;
  /** Idempotente: remover quem já não é favorito (ou nunca houve favorito) também é sucesso. */
  clear(): Promise<Result<void>>;
}
