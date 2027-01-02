/**
 * Tipos de CORRIDA compartilhados por passageiro e motorista (plano-sistema-arquitetura.md §6.2
 * [passageiro], §6.3 [motorista], §6.4 [tempo real]; `docs/plano-sistema.md` §5.2–§5.6). Mora na
 * raiz do `api-client` — não em `../passenger` nem `../driver` — pelo mesmo motivo de
 * `@vuumbora/domain/trip-lifecycle`: as duas pontas precisam da MESMA forma de evento, e nenhum
 * perfil pode importar o subcaminho do outro (`scripts/check-boundaries.mjs`).
 *
 * **B4 (conferência da Nova):** o snapshot da corrida NÃO é um tipo único — cada perfil vê campos
 * diferentes (o motorista vê o passageiro, não o contrário; o passageiro vê o motorista, não o
 * contrário). Aqui só a BASE comum (`TripBaseSnapshot`); `PassengerTripSnapshot` mora em
 * `../passenger/types.ts`, `DriverTripSnapshot` em `../driver/types.ts`.
 */
import type { CancelActor, GeoPoint, TripId, TripStatus } from '@vuumbora/domain';
import type { Result } from '../index';

export type { CancelActor };

/**
 * Motivo de `failed` (M5, `docs/plano-m5.md` §9/N14): hoje só existe um jeito de uma corrida
 * terminar sem motorista — a busca esgotou o tempo máximo (3 min, `dispatch_settings`) sem
 * ninguém aceitar. Fecha (não `string`) de propósito: só o despacho sabe produzir isto, e a tela só
 * precisa tratar o caso que já existe.
 */
export type TripFailureReason = 'no_driver_found';

/** O que os dois perfis sempre têm, não importa quem pergunta. */
export interface TripBaseSnapshot {
  readonly tripId: TripId;
  readonly status: TripStatus;
  /** Conta só mudança de ESTADO (B5) — vem também aqui, não só no evento, pra dar ponto de partida depois de ressincronizar. */
  readonly seq: number;
  /** ISO 8601 — hora do embarque (início da viagem). Ausente antes dele. */
  readonly startedAt?: string;
  /** Duração da viagem na cotação, em segundos. No passageiro, só em `current()`. */
  readonly tripDurationS?: number;
}

/**
 * Evento do canal de tempo real (§5.5/B5). `seq` de `status` é o que mudou (incrementa); `seq` de
 * `location` é o do ESTADO EM VIGOR — a posição não é um novo estado, não cria `seq` novo. `at` é o
 * instante da leitura do GPS (pode chegar atrasado); `sentAt` é quando o servidor mandou. Toda
 * mensagem tem `seq` (§6.4), mas só o de `status` cresce.
 */
export type TripEvent =
  | { readonly type: 'status'; readonly seq: number; readonly sentAt: string; readonly status: TripStatus }
  | {
      readonly type: 'location';
      readonly seq: number;
      readonly sentAt: string;
      readonly point: GeoPoint;
      readonly heading?: number;
      /** ISO 8601 — instante da leitura do GPS (pode chegar atrasado por rede). */
      readonly at: string;
    };

/**
 * Assina eventos de uma corrida. **Ressincronização mora na PORTA (B5), não em cada tela:** ao
 * assinar, entrega IMEDIATAMENTE um evento `status` com o estado atual e o `seq` do snapshot —
 * quem assina nunca fica sem saber o ponto de partida, mesmo que a corrida já tenha avançado antes
 * da assinatura. A porta faz o MESMO ao **reconectar** depois de uma queda e ao **ver um buraco**
 * (`seq` do evento maior que o último + 1): consulta o estado atual e entrega um evento `status`
 * com ele, antes de voltar a repassar o canal — a tela nunca precisa pedir isso sozinha (R8, texto
 * pendente da reconferência da Nova). A porta só repassa eventos de estado com `seq` ESTRITAMENTE
 * crescente e descarta ela mesma qualquer duplicado — quem assina nunca vê o mesmo `seq` duas
 * vezes. Sem `Result`: é um stream — "WS avisa, REST é a verdade". Corrida inexistente, ou não
 * mais visível a quem assina (A3 — ver `DriverTripPort`), não entrega nada.
 */
export interface TripRealtimePort {
  /** Devolve a função de cancelamento (unsubscribe). Chamar duas vezes é inofensivo. */
  subscribe(tripId: TripId, onEvent: (event: TripEvent) => void): () => void;
}

/**
 * Página de histórico por cursor — comum aos dois perfis (`PassengerRidePort.history`,
 * `DriverTripHistoryPort.history`, acréscimo PP-12, item 3). `nextCursor` ausente = não há próxima
 * página. Nunca existe um método que devolva a lista inteira sem paginação.
 */
export interface TripHistoryPage<T> {
  readonly items: readonly T[];
  readonly nextCursor?: string;
}

/**
 * Emergência (M5 §8): "discar vem primeiro" é responsabilidade da TELA (`tel:190` pelo discador,
 * antes de qualquer chamada a esta porta — PP-11). Esta porta só é o registro em paralelo, nos
 * MESMOS campos dos dois lados (`POST /v1/trips/:id/sos` do passageiro, `POST
 * /v1/driver/trips/:id/sos` do motorista): por isso mora aqui, neutro, não em `./passenger` nem
 * `./driver`. `point?` é best effort (pode não ter GPS na mão). Idempotente por natureza (repetir
 * com a mesma chave nunca duplica o alerta) — como toda escrita crítica deste pacote (A4).
 */
export interface SafetyAlertInput {
  readonly point?: GeoPoint;
}

export interface SafetyAlertResult {
  readonly alertId: string;
}

export interface SafetyPort {
  /**
   * `404 not_found`: corrida inexistente ou não visível a quem chama (passageiro: não é dele;
   * motorista: não é o atribuído — mesma regra A3 do `DriverTripPort`). Nunca `403`.
   */
  raiseAlert(tripId: TripId, input: SafetyAlertInput, idempotencyKey: string): Promise<Result<SafetyAlertResult>>;
}

/**
 * Favorito guardado pelo PASSAGEIRO (M5 §9, `GET/PUT/DELETE /v1/favorite-driver`). **Nunca leva
 * disponibilidade** (N22: o passageiro não recebe nenhum aviso sobre o favorito durante a busca,
 * nem aqui) — só o suficiente para a tela mostrar quem é. Mora aqui (não em `./passenger`) só
 * porque o `firstName` é um resumo do MOTORISTA, no mesmo espírito de `TripDriverSummary`; a PORTA
 * em si (`FavoriteDriverPort`) é exclusiva do app do passageiro e mora em `../passenger/types.ts`.
 */
export interface FavoriteDriver {
  readonly driverId: string;
  readonly firstName: string;
}

/**
 * Link de viagem compartilhada (M5 §9, fatia C12 do `plano-m5.md`; decisão 7 em §13: "Entra, por
 * último"). Criado pelo passageiro (`POST /v1/trips/:id/share`, por isso a PORTA de criação mora em
 * `PassengerRidePort`, não aqui) e válido **até o fim da corrida** — nunca depois. O TIPO fica
 * neutro, junto de `SharedTripSnapshot`/`PublicShareViewPort`, porque quem LÊ o link
 * (`GET /v1/share/:token`) não é nem passageiro nem motorista: é a página pública, fora dos dois
 * apps (C12).
 */
export interface TripShareLink {
  readonly token: string;
  readonly url: string;
  /** ISO 8601 — nunca depois do instante em que a corrida chegou a um estado terminal. */
  readonly expiresAt: string;
}

/** `POST /v1/trips/:id/share` — mora em `PassengerRidePort` (`../passenger/types.ts`); o tipo aqui é só para `TripShareLink`/`SharedTripSnapshot` ficarem juntos. */
export interface TripSharePort {
  /**
   * `404 not_found`: corrida inexistente ou não é de quem chama. Idempotente: repetir com a MESMA
   * `idempotencyKey` devolve o MESMO link (nunca gera um token novo para a mesma corrida).
   */
  share(tripId: TripId, idempotencyKey: string): Promise<Result<TripShareLink>>;
}

/**
 * O que a página PÚBLICA mostra (`GET /v1/share/:token`, sem login, C12) — nunca o passageiro,
 * nunca o PIN de embarque, nunca telefone de ninguém. `driver`/`point` ausentes antes da atribuição
 * ou depois que o motorista deixa de ser o atribuído (mesma regra A2 do snapshot do passageiro).
 */
export interface SharedTripSnapshot {
  readonly status: TripStatus;
  readonly driver?: { readonly firstName: string; readonly plate: string };
  readonly point?: GeoPoint;
}

/**
 * Leitura PÚBLICA do link — nenhuma conta por trás desta porta (nem passageiro, nem motorista; é
 * por isso que ela não entra em `PassengerRidePort`/`DriverTripPort`). Mora separada de
 * `TripSharePort` porque quem instancia cada uma é diferente: quem cria o link é o app do
 * passageiro; quem lê é a página pública.
 */
export interface PublicShareViewPort {
  /**
   * `404 not_found`: token inexistente, link JÁ EXPIRADO (a corrida chegou a um estado terminal) ou
   * nunca existiu — os três iguais, de propósito (não vaza qual dos três é, mesmo padrão de
   * `favoriteConflict`/visibilidade A3 do resto do pacote).
   */
  view(token: string): Promise<Result<SharedTripSnapshot>>;
}

/**
 * Estado da conexão de tempo real (M5 §4.1/§4.2): **uma por app**, não uma por corrida — é o que
 * multiplexa `trip.status`/`trip.location` de toda corrida assinada, mais (no motorista)
 * `offer.created`/`offer.revoked`/`driver.availability`. `TripRealtimePort`/`DriverOfferPort`
 * acima são a abstração que a TELA usa hoje (mock: ligada direto à `TripStore`); esta é a conexão
 * de baixo nível que o adaptador `http` (C6/C7) vai implementar por baixo delas — definida agora
 * (C0) para a Nova conferir o protocolo antes do R0/C6 construírem o socket de verdade.
 */
export type RealtimeConnectionState = 'idle' | 'connecting' | 'open' | 'closed';

/**
 * Por que a conexão fechou — espelha os códigos de fechamento do §4.2 (`4401`/`4408`/`4409`/
 * `4429`/`1012`), mais dois que não vêm do servidor: `client` (o próprio app fechou, ex. logout) e
 * `network` (queda detectada sem frame de fechamento, ex. o app ficou sem rede).
 */
export type RealtimeCloseReason =
  | 'auth_invalid' // 4401: token inválido/vencido ou sessão revogada
  | 'auth_timeout' // 4408: sem o quadro `auth` em até 5 s
  | 'replaced' // 4409: substituído por conexão mais nova da mesma conta
  | 'rate_limited' // 4429: quadros demais
  | 'server_restart' // 1012
  | 'client'
  | 'network';

/**
 * Quadro do servidor para o app, já decodificado (§4.2) — só os que são IGUAIS para os dois perfis.
 * `offer.created`/`offer.revoked`/`driver.availability` são só do motorista e por isso NÃO moram
 * aqui: entrariam `RideOffer` (`@vuumbora/domain/driver`) neste arquivo NEUTRO, e o app do
 * passageiro nunca precisa saber desse tipo — ficam em `DriverRealtimeServerEvent`
 * (`../driver/types.ts`), que estende esta união (mesmo motivo de `TripBaseSnapshot`/B4).
 * `trip.status`/`trip.location` carregam o `tripId` (o protocolo multiplexa; quem assina mais de
 * uma corrida precisa saber de qual é cada evento — diferente de `TripEvent`, que já está no
 * contexto de UMA corrida por `subscribe`). `resync` não traz dados: é o sinal para a PORTA ir ao
 * REST (ressincronização mora na porta, B5).
 */
export type RealtimeServerEvent =
  | { readonly type: 'auth.ok'; readonly accountType: 'passenger' | 'driver'; readonly tokenExpiresAt: string; readonly serverTime: string }
  | { readonly type: 'trip.status'; readonly tripId: TripId; readonly seq: number; readonly status: TripStatus; readonly sentAt: string }
  | {
      readonly type: 'trip.location';
      readonly tripId: TripId;
      readonly seq: number;
      readonly point: GeoPoint;
      readonly heading?: number;
      readonly at: string;
      readonly sentAt: string;
    }
  /** Só motorista: uma oferta dele chegou (`pending`) ou acabou. Quem mostra a oferta é `DriverOfferPort`. */
  | { readonly type: 'offer.changed'; readonly offerId: string; readonly result: string }
  /** Mensagem nova ou lida na conversa da corrida (`./messages.ts`): manda reler, sem o texto. */
  | { readonly type: 'chat.changed'; readonly tripId: TripId }
  | { readonly type: 'resync' };

/**
 * A conexão de tempo real, uma por app — `TExtra` é o que o motorista ACRESCENTA (`OfferEvent`,
 * `DriverAvailabilityEvent`) sem este arquivo neutro importar nada de `./driver`. Ao contrário da
 * primeira versão (achado da Nova na conferência do C0), `TExtra` não troca o tipo de `RealtimeServerEvent`
 * inteiro — `onEvent` SEMPRE entrega `RealtimeServerEvent`, e só ACRESCENTA `TExtra` à união. Isso
 * fecha duas lacunas: (1) não é mais possível instanciar uma conexão que "perca" `trip.status` por
 * engano; (2) a implementação (`realtime-mock.ts`) não precisa de `as TEvent` para emitir os eventos
 * de base, porque eles já são literalmente `RealtimeServerEvent`, que é sempre parte da união.
 * A constraint `{ readonly type: string }` é só para o TypeScript aceitar `event.type` em quem
 * consome a união sem um `any`. `subscribeTrip`/`unsubscribeTrip` espelham o quadro
 * `subscribe`/`unsubscribe` do §4.2 — assinar uma corrida não visível (regra R1) simplesmente nunca
 * entrega nada, sem erro. `close()` é definitivo (sem reconexão automática): quem quer reconectar
 * chama `connect()` de novo — a política de espera (0,5→1→2→4→8 s, §4.2) é do ADAPTADOR `http`
 * (C7), não desta porta.
 */
export interface RealtimeConnection<TExtra extends { readonly type: string } = never> {
  getState(): RealtimeConnectionState;
  /** Dispara em toda mudança de estado; `reason` só vem preenchido ao entrar em `closed`. */
  onStateChange(listener: (state: RealtimeConnectionState, reason?: RealtimeCloseReason) => void): () => void;
  onEvent(listener: (event: RealtimeServerEvent | TExtra) => void): () => void;
  connect(): void;
  subscribeTrip(tripId: TripId): void;
  unsubscribeTrip(tripId: TripId): void;
  close(): void;
}
