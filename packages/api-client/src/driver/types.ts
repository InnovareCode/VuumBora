/**
 * Tipos e portas do MOTORISTA: jornada/disponibilidade (C3), oferta (despacho, §6.2, C2), corrida
 * depois do aceite (C1) e posição (C4). Interfaces aqui (não em `index.ts`) para o mock poder
 * importá-las sem depender do barril público — mesmo padrão de `identity/types.ts`.
 *
 * Revisado na conferência da Nova (`docs/contratos/conferencia-f08-nova.md`):
 * - **A3**: `DriverTripPort` só vale para o motorista ATRIBUÍDO. Fora disso, `404 not_found` (não
 *   `403` — não confirma que a corrida existe).
 * - **B4**: `DriverTripSnapshot` é a projeção do MOTORISTA — endereço e ponto EXATOS do embarque E
 *   do destino, porque a essa altura ele já foi atribuído. Antes do aceite, a oferta (`RideOffer`,
 *   `@vuumbora/domain/driver`) só leva bairro dos DOIS — decisão do dono em 22/11/2026
 *   (`docs/decisoes-do-dono.md`, "Complemento: o embarque na oferta é só o bairro" e "Complemento:
 *   o destino na oferta também é só o bairro").
 */
import type { ApproximatePlace, GeoPoint, Money, Place, TripId, TripStatus } from '@vuumbora/domain';
import type { DriverPhase, RideOffer } from '@vuumbora/domain/driver';
import type { Result } from '../index';
import type { RealtimeConnection, TripBaseSnapshot, TripHistoryPage, TripRealtimePort } from '../trip/types';

/** C3: liga/desliga, com posição — obrigatória ao ligar (o despacho filtra por posição < 30 s, §5.4). */
export interface DriverAvailabilityInput {
  readonly online: boolean;
  readonly point?: GeoPoint;
}

/**
 * Jornada do motorista. A VERIFICAÇÃO do cadastro saiu daqui na fatia K0 (`docs/plano-m3-m4.md`): ela
 * é `DriverOnboardingPort.verification()`, com a forma completa do §3 (estado, prazo, exigências).
 */
export interface DriverJourneyPort {
  /**
   * `409 conflict`: `driver_not_approved` ou `document_expired` (documento obrigatório vencido; regra
   * `goOnlineBlocker`, `@vuumbora/domain/driver`). `400 validation` sem `point` ao ligar. **R7
   * (reconferência da Nova):** essas checagens valem só para `online: true` — ficar OFFLINE sempre
   * funciona, mesmo com documento vencido ou conta não aprovada (senão o motorista trava online sem
   * conseguir saída).
   *
   * **M5 §9 (acréscimo C5):** `online` agora PERSISTE (antes só aplicava a regra). Desligar com uma
   * oferta de corrida pendente (`DriverOfferPort.current()` não nula) é `409 offer_pending` — a ÚNICA
   * exceção ao R7 acima: a oferta precisa de uma resposta (aceitar/recusar) antes do motorista sair do ar,
   * senão ela fica presa até vencer sozinha (até 15 s) com o motorista já invisível para o passageiro.
   */
  setAvailability(input: DriverAvailabilityInput): Promise<Result<{ readonly phase: DriverPhase }>>;
  /** `GET /v1/driver/availability`: o servidor pode ter tirado o motorista do ar sozinho (N20); é por aqui que o app descobre. */
  availability(): Promise<Result<DriverAvailabilitySnapshot>>;
}

export interface DriverAvailabilitySnapshot {
  readonly phase: DriverPhase;
  /** Só com `phase: 'offline'`; `null` = não foi o servidor quem desligou (ou motivo que este app não conhece). */
  readonly reason: DriverAvailabilityEvent['reason'] | null;
  /** ISO 8601: cancelou corridas demais hoje e só volta a ficar online depois disto. */
  readonly pausedUntil?: string;
}

/** Provisório — valores finais saem no M6 (decisão 15). */
export type DeclineReason = 'too_far' | 'low_payout' | 'wrong_direction' | 'other';

/** Tempo real das OFERTAS (C2) — distinto do tempo real da CORRIDA (`TripRealtimePort`). */
export type OfferEvent =
  | { readonly type: 'offer.created'; readonly offer: RideOffer }
  | { readonly type: 'offer.revoked'; readonly offerId: string; readonly reason: 'expired' | 'taken' | 'cancelled' };

export interface DriverOfferPort {
  /** Aceite atômico no servidor (§6.2/§5.4). `409 conflict`: `offer_taken`, `offer_expired` ou `idempotency_key_reused`. */
  accept(offer: RideOffer, idempotencyKey: string): Promise<Result<{ readonly tripId: TripId }>>;
  /** Idempotente: recusar de novo, ou uma oferta que já não vale mais, não falha nem conta como erro. */
  decline(offer: RideOffer, input?: { readonly reason?: DeclineReason }): Promise<Result<void>>;
  /** `offer.created` ao chegar uma oferta; `offer.revoked` se ela morrer por fora (outro motorista venceu, expirou, ou o passageiro cancelou). */
  subscribeOffers(onEvent: (event: OfferEvent) => void): () => void;
  /**
   * `GET /v1/driver/offers/current` (M5 §9) — a oferta PENDENTE deste motorista, ou `null`. É a
   * ressincronização das ofertas (ao reconectar o socket, §4.2): nunca `404`, ausência de oferta é
   * um resultado válido.
   */
  current(): Promise<Result<RideOffer | null>>;
}

/**
 * Snapshot do MOTORISTA (B4): endereço e ponto EXATOS do embarque — só existem aqui porque o
 * motorista já foi atribuído (A3 garante que só ele os recebe). `passenger` é opcional porque o
 * nome só é mostrado depois do aceite, nunca na oferta.
 *
 * **Sem código de embarque, em fase nenhuma** (D-12): o motorista PEDE o código ao passageiro
 * (`PassengerTripSnapshot.pickupCode`) e o digita no `start`. Se o código viesse aqui, o motorista
 * poderia começar a corrida sem o passageiro (conferência da Nova sobre a F08, item (2)).
 */
export interface DriverTripSnapshot extends TripBaseSnapshot {
  readonly pickup: Place;
  readonly destination: Place;
  readonly categoryId: string;
  readonly estimatedPayout: Money;
  readonly passenger?: { readonly firstName: string };
  /**
   * ISO 8601 — quando a corrida entrou em `driver_arrived` (M5 §7). Ausente antes disso
   * (`driver_assigned`/`driver_en_route`); a partir do momento em que existe, fica no snapshot
   * (inclusive depois, em `in_progress`/terminal — é só um registro de instante, não um estado).
   * Sem ele, o app não tem como calcular "já passou dos 5 min" de novo ao reabrir pelo `current()`
   * (ele não guarda o próprio relógio local do que viu antes de fechar).
   */
  readonly arrivedAt?: string;
}

/** Provisório — valores finais saem no M6 (decisão 15). */
export type DriverCancelReason = 'passenger_no_show' | 'wrong_pickup' | 'vehicle_issue' | 'other';

/**
 * Entrada do `start` (D-12, decisão do dono em 22/11/2026: PIN em todas as categorias).
 * `pickupCode` é OBRIGATÓRIO: exatamente 4 algarismos, como texto (`isPickupCodeFormat`,
 * `@vuumbora/domain`) — o código que o passageiro vê em `PassengerTripSnapshot.pickupCode`.
 */
export interface DriverStartTripInput {
  readonly pickupCode: string;
}

/**
 * F1 (navegação do motorista, `docs/plano-navegacao-no-app.md` §2) — rota com manobras em pt-BR.
 * Vocabulário FECHADO (tradução do Mapbox no servidor; o app nunca vê `type`/`modifier` em inglês).
 */
export type DriverManeuverType = 'turn' | 'fork' | 'roundabout' | 'merge' | 'arrive' | 'depart' | 'continue' | 'uturn';
export type DriverManeuverModifier = 'uturn' | 'sharp_left' | 'left' | 'slight_left' | 'straight' | 'slight_right' | 'right' | 'sharp_right';

export interface DriverRoutePoint {
  readonly lat: number;
  readonly lng: number;
}

export interface DriverManeuver {
  readonly type: DriverManeuverType;
  readonly modifier?: DriverManeuverModifier;
  /** Número da saída da rotatória, quando a manobra é `roundabout`. */
  readonly exit?: number;
  readonly location: DriverRoutePoint;
  readonly bearingAfter: number;
}

export interface DriverRouteVoiceInstruction {
  /** pt-BR. Distância ATÉ O FIM DO PASSO (o ponto da manobra) na qual anunciar. */
  readonly atDistanceM: number;
  readonly text: string;
}

export interface DriverRouteStep {
  readonly maneuver: DriverManeuver;
  /** Nome da via, ou `null` quando o servidor não tem (rotatória, trecho sem nome...). */
  readonly street: string | null;
  readonly distanceM: number;
  readonly durationS: number;
  /** Índices (inclusive) deste passo no `polyline` decodificado de `DriverRoute`. */
  readonly geometryRange: readonly [number, number];
  readonly banner: { readonly primary: string; readonly secondary?: string };
  readonly voice: readonly DriverRouteVoiceInstruction[];
}

export type DriverRouteLeg = 'pickup' | 'destination';

export interface DriverRoute {
  readonly leg: DriverRouteLeg;
  readonly distanceM: number;
  readonly durationS: number;
  /** Polilinha codificada, precisão 5 (`decodePolyline`, `@vuumbora/domain`). */
  readonly polyline: string;
  readonly steps: readonly DriverRouteStep[];
  /** ISO 8601 — o app descarta a rota ao fim do trecho (termos do Mapbox: nada guardado em disco). */
  readonly issuedAt: string;
}

export type DriverRouteReason = 'initial' | 'reroute' | 'resume';

/** Corpo de `POST /v1/driver/trips/:id/route`. */
export interface DriverRouteInput {
  readonly position: DriverRoutePoint;
  /** Graus, como o GPS deu: o adaptador HTTP arredonda para o inteiro que o servidor aceita. */
  readonly bearing?: number;
  readonly reason: DriverRouteReason;
}

/**
 * Ações do motorista depois do aceite (C1). A passagem `driver_assigned` → `driver_en_route` é do
 * SISTEMA (automática, no aceite) — não existe método para ela aqui; o app não chama nada.
 */
export interface DriverTripPort extends TripRealtimePort {
  status(tripId: TripId): Promise<Result<DriverTripSnapshot>>;
  /**
   * `GET /v1/driver/trips/current` (M5 §9) — a corrida à qual este motorista está ATRIBUÍDO agora
   * (A3) e ainda não terminal, ou `null`. Mesmo papel do `current()` do passageiro: reabrir o app no
   * ponto certo. Nunca `404` — ausência é `null`.
   */
  current(): Promise<Result<DriverTripSnapshot | null>>;
  /** `driver_en_route` → `driver_arrived`. `409 too_far_from_pickup`: a posição do motorista no servidor não está no embarque. */
  arrived(tripId: TripId, idempotencyKey: string): Promise<Result<DriverTripSnapshot>>;
  /**
   * `driver_arrived` → `in_progress`, só com o código de embarque certo (D-12). Ordem das
   * checagens:
   *
   * 1. `400 validation` (`fields.pickupCode`) se o código FALTA ou está fora do formato. É
   *    validação do corpo: vem antes de tudo, não conta tentativa e responde igual exista a corrida
   *    ou não (não serve para descobrir corrida).
   * 2. `404 not_found` se o motorista não é o atribuído (A3).
   * 3. `409 invalid_transition` se a corrida não está em `driver_arrived`.
   * 4. `429 rate_limited` se já houve 5 erros nesta corrida, por este motorista.
   * 5. `400 validation` (`fields.pickupCode`) se o código está errado; conta uma tentativa.
   *
   * **R3 (reconferência da Nova):** a atribuição (2) vem ANTES de qualquer coisa que toque as
   * tentativas (4 e 5). O `tripId` vai em toda `RideOffer`, e sem essa ordem quem recebeu a oferta
   * sem aceitar gastaria as tentativas de quem aceitou. A falta e o formato inválido (1) não
   * chegam a tocar as tentativas.
   */
  start(tripId: TripId, input: DriverStartTripInput, idempotencyKey: string): Promise<Result<DriverTripSnapshot>>;
  /** `in_progress` → `completed`. `deliveryCode` só importa para `kind: 'delivery'` (hoje desligado, §13.3). */
  complete(tripId: TripId, input: { readonly deliveryCode?: string }, idempotencyKey: string): Promise<Result<DriverTripSnapshot>>;
  /**
   * Cancelamento do motorista depois do aceite (plano-sistema.md §6.1): em `driver_assigned` ou
   * `driver_en_route` a corrida VOLTA para a busca — o passageiro não perde o pedido. `409
   * conflict`: `invalid_transition` (fase terminal, ou o motorista não está atribuído a ela — A1)
   * ou `idempotency_key_reused`.
   *
   * **`passenger_no_show` tem uma janela (M5 §7):** só é aceito depois de
   * `PASSENGER_NO_SHOW_WAIT_SECONDS` (5 min, `@vuumbora/domain`) em `driver_arrived`. Antes disso é
   * `400 validation` (`fields.reason: 'too_early'`) — validação de ENTRADA (não conta como
   * tentativa de cancelar, e fica FORA do cache de idempotência: a mesma chave segue valendo
   * quando o prazo passar, mesmo padrão do código de embarque em `start`).
   */
  cancel(tripId: TripId, input: { readonly reason?: DriverCancelReason }, idempotencyKey: string): Promise<Result<{ readonly status: TripStatus }>>;
  /**
   * `POST /v1/driver/trips/:id/route` (F1, `docs/plano-navegacao-no-app.md` §2): rota com manobras em
   * pt-BR, calculada na hora a partir da posição ATUAL do motorista — para o app guiar como o Waze,
   * sem abrir outro app. `null`: nada a mostrar agora (`driver_arrived`, ou o servidor ainda não tem o
   * que calcular). `409 conflict` (`trip_state`): fase sem rota (corrida não atribuída a este
   * motorista no momento, ou já terminal — mesma distinção A3 das outras ações: aqui é SEMPRE
   * `404 not_found`, nunca `403`, quando a corrida não é deste motorista).
   *
   * **A geometria até o DESTINO nunca é pedida antes de `in_progress`** — o alvo muda sozinho com
   * `leg` (embarque até aí; destino só na viagem), espelhando a regra que já vale para a oferta (só
   * bairro). `400 validation` (`fields.position`): posição fora da área de serviço, com folga.
   */
  route(tripId: TripId, input: DriverRouteInput): Promise<Result<DriverRoute | null>>;
}

/**
 * Histórico de corridas do motorista — acréscimo PP-12, item 3 (decisão do dono em 22/11/2026,
 * `docs/fichas-de-tela/README.md`): porta que hoje não existe no contrato. `GET /v1/driver/trips?cursor`.
 */
export interface DriverTripHistoryInput {
  readonly cursor?: string;
  /** Padrão 20, teto 50 — nunca o histórico inteiro de uma só vez. */
  readonly limit?: number;
  /** Período (ISO 8601 com offset), ambos opcionais, filtra por `endedAt`. `from` depois de `to` é `400 validation`. */
  readonly from?: string;
  readonly to?: string;
}

/**
 * Uma viagem já terminada do histórico do motorista. **PP-14: só bairro dos dois — nunca endereço
 * nem ponto exato, mesmo tempo depois da corrida** (minimização, LGPD: o endereço exato serviu
 * durante a corrida; guardado por meses, é o endereço de casa de outra pessoa). Por isso `pickup`/
 * `destination` são `ApproximatePlace`, igual à oferta antes do aceite — nunca o `Place` completo
 * que `DriverTripSnapshot` usa durante a corrida.
 */
export interface DriverTripHistoryEntry {
  readonly tripId: TripId;
  /**
   * Sempre terminal: `completed` ou `cancelled` — e só quando a corrida terminou com ESTE
   * motorista atribuído (achado P1 da conferência da Nova sobre a PP-12,
   * `docs/contratos/conferencia-pp12-nova.md`): um motorista que devolveu a corrida para a busca
   * (`driver_en_route` → `searching_driver`) nunca ganha a entrada de quem a concluiu depois dele —
   * mesma regra de visibilidade do R1 da F08.
   */
  readonly status: TripStatus;
  /** ISO 8601 — quando este motorista foi atribuído (não há "pedido" do lado dele). */
  readonly assignedAt: string;
  readonly endedAt: string;
  readonly pickup: ApproximatePlace;
  readonly destination: ApproximatePlace;
  readonly categoryId: string;
  readonly distanceM: number;
  readonly durationS: number;
  /**
   * Ganho do motorista — presente só em `completed` (achado P2, mesma conferência): o que conta
   * como ganho numa corrida CANCELADA depende da decisão 15 (M6), ainda em aberto; o valor exato
   * por corrida depende da decisão 7 (D-23, taxa variável). Até lá, `cancelled` nunca mostra dinheiro.
   */
  readonly payout?: Money;
  // P3 (mesma conferência): sem nome do passageiro — a ficha M12 pede bairro, horário, distância,
  // categoria e valor; nome guardado por meses, sem uso para o motorista, é minimização (PP-14).
}

export interface DriverTripHistoryPort {
  /** `400 validation` em `from`/`to` inválidos ou `from` depois de `to`. */
  history(input: DriverTripHistoryInput): Promise<Result<TripHistoryPage<DriverTripHistoryEntry>>>;
}

/**
 * Resumo do dia do motorista (`GET /v1/driver/summary/today`, migração 0061) — ganhos, corridas,
 * avaliação e tempo online de HOJE, no fuso do negócio (Natal), direto do servidor: nenhum desses
 * números pode ser reconstruído só no aparelho (fechar o app e reabrir não pode zerar nada).
 */
export interface DriverTodaySummary {
  /** `AAAA-MM-DD` no fuso do negócio — não necessariamente igual ao "hoje" do aparelho perto da meia-noite. */
  readonly date: string;
  /** O MESMO valor que `DriverTripHistoryEntry.payout` somaria nas corridas de hoje — nunca recalculado à parte. */
  readonly earningsCents: number;
  readonly completedTrips: number;
  /** Só notas RECEBIDAS pelo motorista (de qualquer dia) — `null` sem nenhuma, nunca `0`. */
  readonly rating: { readonly average: number; readonly count: number } | null;
  /** Soma de hoje, incluindo o período aberto agora (se houver) até o instante de `asOf`. */
  readonly onlineSeconds: number;
  /**
   * ISO 8601 de quando o período online ATUAL começou, só se o motorista está online agora — `null`
   * quando está offline (ou quando o servidor parou de confiar na última posição recebida: ver
   * `apps/api/src/trips/driver-summary-service.ts`). O app soma sozinho o tempo decorrido desde `asOf`
   * só enquanto `onlineSince` não for `null`; com `null`, `onlineSeconds` já é o total final de hoje.
   */
  readonly onlineSince: string | null;
  /** ISO 8601 — o instante do servidor em que este resumo foi calculado (base para o relógio do app). */
  readonly asOf: string;
}

export interface DriverSummaryPort {
  today(): Promise<Result<DriverTodaySummary>>;
}

/** Posição enviada pelo motorista (C4). `mocked` é o sinal de GPS falso (§5.10), gravado desde o 1º dia. */
export interface LocationFix {
  readonly point: GeoPoint;
  readonly heading?: number;
  readonly speedMps?: number;
  /**
   * Raio de incerteza do aparelho, em metros (o `accuracy` do `expo-location`). Ausente quando a
   * plataforma não informa. O servidor USA isto: ponto com precisao pior que o limiar entra na trilha
   * (serve para visualizacao) mas fica FORA da medicao da distancia da corrida
   * (`distance-measurement.ts`) — nao mandar o campo desliga essa defesa.
   */
  readonly accuracyM?: number;
  /** ISO 8601: instante da leitura do GPS (pode chegar atrasado). */
  readonly at: string;
  readonly mocked: boolean;
}

export interface DriverLocationPort {
  sendLocations(fixes: readonly LocationFix[]): Promise<Result<void>>;
}

/**
 * `PUT /v1/driver/preferences` (M5 §9). `acceptsFavorite`: aceita a janela exclusiva do favorito
 * (§3.3) antes da fila normal. `acceptsPets`: elegibilidade da categoria Pet (D-09, hoje desligada
 * em produção) — preferência própria do motorista, nada a ver com `driver_category_eligibility`
 * (essa é concedida pelo admin, categorias Conforto/Motorista mulher).
 */
export interface DriverPreferences {
  readonly acceptsPets: boolean;
  readonly acceptsFavorite: boolean;
}

export interface DriverPreferencesPort {
  /**
   * `GET /v1/driver/preferences` (M5 §9, acréscimo C0b) — o que a tela de preferências carrega ao
   * abrir. Faltava inteiramente na fatia C0 (só havia `set`): sem leitura, a tela não tem como
   * mostrar o estado atual dos dois interruptores sem adivinhar — e "nasce `acceptsPets: false`"
   * (D-09) é um detalhe do MOCK, não algo que a tela possa assumir do servidor real. Nunca falha
   * por "preferência não definida ainda": todo motorista tem uma, com os padrões seguros do N17/D-09.
   */
  get(): Promise<Result<DriverPreferences>>;
  /** `400 validation` se `acceptsPets`/`acceptsFavorite` não forem booleanos. */
  set(input: DriverPreferences): Promise<Result<DriverPreferences>>;
}

/**
 * Só do motorista fica offline sozinho (N20) — motivo em §9. Mora aqui (não no arquivo neutro)
 * pelo mesmo motivo de `OfferEvent`: só o motorista recebe este quadro.
 *
 * **`selfie_required`** (contrato da foto do motorista, 01/01/2027): o passageiro não reconheceu quem
 * chegou (`driver-mismatch`) ou a selfie de conferência não deu para ver — o servidor tira o motorista
 * do ar sozinho até ele confirmar com uma selfie nova. A corrida em andamento, se houver, **continua
 * normal**; o texto do app nunca diz que foi um passageiro que avisou.
 */
export interface DriverAvailabilityEvent {
  readonly type: 'driver.availability';
  readonly online: false;
  readonly reason: 'missed_offers' | 'document_expired' | 'suspended' | 'cancel_limit' | 'selfie_required';
}

/**
 * Eventos de tempo real EXCLUSIVOS do motorista (M5 §4.2) — a oferta em si (`RideOffer`,
 * `@vuumbora/domain/driver`) é por isso que esta união mora aqui, não no arquivo neutro. `OfferEvent`
 * (já usado por `DriverOfferPort.subscribeOffers`) tem exatamente a mesma forma de
 * `offer.created`/`offer.revoked` — reaproveitado aqui, não duplicado. Não inclui
 * `RealtimeServerEvent`: `DriverRealtimeConnection` já a entrega sempre, por construção (ver
 * `RealtimeConnection<TExtra>`, `../trip/types.ts`) — listar de novo aqui dobraria a união sem
 * necessidade.
 */
export type DriverRealtimeServerEvent = OfferEvent | DriverAvailabilityEvent;

/** A conexão de tempo real do app do MOTORISTA — ver `RealtimeConnection` (`../trip/types.ts`). */
export type DriverRealtimeConnection = RealtimeConnection<DriverRealtimeServerEvent>;
