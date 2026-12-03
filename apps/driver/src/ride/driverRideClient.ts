import { Platform } from 'react-native';
import Constants from 'expo-constants';
import {
  createDriverJourneyHttpAdapter,
  createDriverLocationHttpAdapter,
  createDriverOfferHttpAdapter,
  createDriverTripHttpAdapter,
  createLocationSender,
  createMockDriverRidePort,
  type DriverJourneyPort,
  type DriverLocationPort,
  type DriverOfferPort,
  type DriverTripPort,
  type LocationSender,
  type MockDriverRide,
  type OfferEvent,
} from '@vuumbora/api-client/driver';
import type { Result } from '@vuumbora/api-client';
import { createRealtimeConnection, failWith, type RealtimeConnection } from '@vuumbora/api-client/trip';
import type { GeoPoint, Place, TripId } from '@vuumbora/domain';
import type { DriverPhase, RideOffer } from '@vuumbora/domain/driver';
import { identity } from '../identity/identityClient';
import { createLocationQueueStorage } from './locationQueueStorage';
import { rideModeConfig } from './mode';

/**
 * Cliente ÚNICO da corrida do motorista (onda 4, M06-M10; C10 ligou a oferta, o liga/desliga e,
 * nesta fatia, o modo `http` de verdade).
 *
 * **Modo (`mock`/`http`) decidido por `./mode.ts`** — em TEMPO DE EXECUÇÃO, não por troca de módulo
 * como o passageiro (C9): ver o porquê (e a pendência de espelhar `metro.config.js`) no JSDoc de
 * `./mode.ts`. `RIDE_MODE` é lido UMA vez, no carregamento do módulo — o app não troca de modo em
 * voo (reiniciar é a única forma, igual ao passageiro/identidade).
 *
 * **mock**: singleton do MÓDULO, criado sob demanda (`getMockRide`, de propósito LAZY — só assim
 * `?devSkewMs=` consegue valer na CRIAÇÃO da instância, ver `createMockRide`). Sobrevive à
 * navegação client-side (`/oferta` → `/corrida` → `/finalizada`), reseta a cada `page.goto` de
 * verdade, igual à sessão de identidade.
 *
 * **http**: os adaptadores (`@vuumbora/api-client/driver`, C7) são criados uma vez, AQUI, no
 * carregamento do módulo — sem motivo para serem lazy (não há `devSkewMs` em http: o relógio é o do
 * servidor de verdade, sem simulação). `httpRealtimeConnection` só é MONTADA aqui; `connect()`/
 * `close()` é o `SessionProvider` quem chama (liga ao `signedIn`), mesmo padrão do passageiro (C9) —
 * nunca este módulo, que só monta a conexão.
 *
 * **`startNewOfferCycle`/`expireCurrentOffer`/`forceOfferTakenForDev` são MOCK-ONLY.** Em http não
 * existe "criar uma oferta nova" nem "expirar a oferta" do lado do app — isso é o despacho real do
 * servidor (fora deste processo). `acceptCurrentOffer`/`declineCurrentOffer`/`subscribeCurrentOffer`
 * continuam genéricos (delegam para `getDriverOfferPort()`, que é o mock OU o http): aceitar/
 * recusar/assinar a oferta atual é a MESMA operação nos dois modos.
 *
 * **Posição real (GPS) não existe nesta fatia** (serviço em primeiro plano é F06, `docs/plano-m5.md`
 * §12). `httpLocationSender` (fila PERSISTENTE, `createLocationSender` do pacote) já está pronta
 * para quem ler o GPS chamar `enqueueDriverLocationFix` — mas ninguém chama ainda. Por isso
 * `setDriverAvailability(true)` em http FALHA HONESTO (`unavailable`/`no_real_position_yet`) em vez
 * de fabricar um ponto fixo para o servidor real: mandar uma posição inventada para o despacho de
 * verdade mentiria sobre onde o motorista está (a mesma classe de problema que N23 cobre para dados
 * de corrida). Em mock, nada muda — continua o ponto fixo de sempre.
 */

const MOCK_PICKUP: Place = {
  label: 'Av. Prudente de Morais, 1200',
  address: 'Av. Prudente de Morais, 1200',
  neighborhood: 'Lagoa Nova',
  point: { latitude: -5.796, longitude: -35.211 },
};

const MOCK_DESTINATION: Place = {
  label: 'Shopping Midway Mall',
  address: 'Av. Bernardo Vieira, 1030',
  neighborhood: 'Tirol',
  point: { latitude: -5.805, longitude: -35.205 },
};

/**
 * Código fixo (não aleatório, para o roteiro de prova poder errar de propósito com
 * `?devEstado=codigo-errado`). O PLACEHOLDER do campo vazio é que muda (`corrida.tsx` passa
 * `placeholder="••••"` ao `CodeInput`) — o padrão dele é `'0'.repeat(length)` = "0000", IGUAL a
 * este código (achado real da Íris: o campo vazio parecia estar "sugerindo" a resposta certa).
 * Só vale em MOCK — em http o código é o que o passageiro recebeu de verdade do servidor.
 */
const MOCK_PICKUP_CODE = '0000';

const RIDE_MODE = rideModeConfig();

let mockRide: MockDriverRide | null = null;
/** Desvio do relógio do SERVIDOR contra o do aparelho (ms) — ver `attachClockOffsetListener`. */
let serverClockOffsetMs = 0;
/** Id da corrida ATUAL (ambos os modos) — `null` até alguém saber de uma corrida de verdade. */
let currentTripId: TripId | null = null;
/** A oferta REAL do ciclo atual (mock: `startNewOfferCycle`; http: `refreshCurrentOfferFromServer`/`subscribeCurrentOffer`). */
let currentOffer: RideOffer | null = null;
/** `null` = ninguém pediu/confirmou a atribuição ainda para `currentTripId`. */
let assigned: Promise<void> | null = null;

function generateMockTripId(): TripId {
  return `onda4-trip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` as TripId;
}

/** Mede o desvio de relógio UMA vez, no primeiro `auth.ok` da conexão de tempo real (M5 §4.2). */
function attachClockOffsetListener(connection: { onEvent(listener: (event: { type: string; serverTime?: string }) => void): () => void }): void {
  const stopListening = connection.onEvent((event) => {
    if (event.type !== 'auth.ok' || typeof event.serverTime !== 'string') return;
    serverClockOffsetMs = Date.parse(event.serverTime) - Date.now();
    stopListening();
  });
}

/**
 * Mede o desvio de relógio UMA vez, ao criar a instância do mock — `clockSkewMs` (só em DEV, via
 * `?devSkewMs=` na `/oferta`) desloca o relógio INTERNO do mock, não só a leitura: é o mock quem
 * decide quando uma oferta expira (`clock() >= expiresAtMs`), então o desvio tem de valer para a
 * decisão real, não só para a conta que a tela mostra — senão o teste de ±30 s provaria a correção
 * da TELA contra um relógio que, por baixo, nunca discordou dela.
 */
function createMockRide(clockSkewMs: number): MockDriverRide {
  const r = createMockDriverRidePort({
    nextPickupCode: () => MOCK_PICKUP_CODE,
    ...(clockSkewMs !== 0 ? { clock: () => Date.now() + clockSkewMs } : {}),
  });
  attachClockOffsetListener(r.realtimeConnection);
  r.realtimeConnection.connect(); // o mock emite `auth.ok` de forma SÍNCRONA dentro deste connect()
  return r;
}

function getMockRide(clockSkewMs = 0): MockDriverRide {
  if (!mockRide) {
    mockRide = createMockRide(clockSkewMs);
  } else if (__DEV__ && clockSkewMs !== 0) {
    // eslint-disable-next-line no-console -- aviso de dev: o desvio só vale na CRIAÇÃO da instância.
    console.warn('[driver] ?devSkewMs= ignorado: o mock desta sessão já existia com outro relógio.');
  }
  return mockRide;
}

function requiredAppVersion(): string {
  const version = Constants.expoConfig?.version;
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('driverRideClient (http): expoConfig.version ausente — defina "version" em apps/driver/app.json.');
  }
  return version;
}

/** Só existe quando `RIDE_MODE.mode === 'http'` — ver `httpRide` abaixo (criação eager, sem motivo para ser lazy). */
interface HttpRide {
  readonly offerPort: DriverOfferPort;
  readonly tripPort: DriverTripPort;
  readonly journeyPort: DriverJourneyPort;
  readonly locationPort: DriverLocationPort;
  readonly realtime: RealtimeConnection<never>;
  readonly locationSender: LocationSender;
}

function createHttpRide(baseUrl: string, allowInsecureHttpValue: boolean | undefined): HttpRide {
  const appVersion = requiredAppVersion();
  // `exactOptionalPropertyTypes` (tsconfig.base.json): só entra no objeto quando de fato definida.
  const insecure = allowInsecureHttpValue !== undefined ? { allowInsecureHttp: allowInsecureHttpValue } : {};
  const realtime = createRealtimeConnection({ baseUrl, session: identity.session, ...insecure });
  attachClockOffsetListener(realtime);
  const tripPort = createDriverTripHttpAdapter({ baseUrl, appVersion, session: identity.session, connection: realtime, ...insecure });
  const offerPort = createDriverOfferHttpAdapter({ baseUrl, appVersion, session: identity.session, ...insecure });
  const journeyPort = createDriverJourneyHttpAdapter({ baseUrl, appVersion, session: identity.session, ...insecure });
  const locationPort = createDriverLocationHttpAdapter({ baseUrl, appVersion, session: identity.session, ...insecure });
  const locationSender = createLocationSender({
    send: (fixes) => locationPort.sendLocations(fixes),
    storage: createLocationQueueStorage(),
    onDropped: (count, reason) => {
      if (__DEV__) {
        // eslint-disable-next-line no-console -- observabilidade de dev; nunca o conteúdo do fix (dado pessoal).
        console.warn(`[driver] fila de posição descartou ${count} fix(es) (${reason}).`);
      }
    },
    onFlushError: (error) => {
      if (__DEV__) {
        // eslint-disable-next-line no-console
        console.warn('[driver] falha ao enviar/persistir a fila de posição', error instanceof Error ? error.message : error);
      }
    },
  });
  return { offerPort, tripPort, journeyPort, locationPort, realtime, locationSender };
}

const httpRide: HttpRide | null = RIDE_MODE.mode === 'http' ? createHttpRide(RIDE_MODE.baseUrl, RIDE_MODE.allowInsecureHttp) : null;

/** O que o `SessionProvider` precisa para ligar/desligar o canal de tempo real (mesmo padrão do passageiro, C9). */
export const driverRide: { readonly mode: 'mock' } | { readonly mode: 'http'; readonly realtime: RealtimeConnection<never> } =
  httpRide ? { mode: 'http', realtime: httpRide.realtime } : { mode: 'mock' };

export function getRideMode(): 'mock' | 'http' {
  return RIDE_MODE.mode;
}

/** Desvio medido do relógio do servidor (ms) — ver `attachClockOffsetListener`. 0 antes de qualquer sincronização. */
export function getServerClockOffsetMs(): number {
  return serverClockOffsetMs;
}

export function getDriverOfferPort(): DriverOfferPort {
  return httpRide ? httpRide.offerPort : getMockRide().offerPort;
}

export function getDriverTripPort(): DriverTripPort {
  return httpRide ? httpRide.tripPort : getMockRide().tripPort;
}

/**
 * Começa um ciclo de oferta NOVO (M06) e já cria a oferta REAL no mock — `control.offer(...)`, com
 * o `expiresAt` que o `OfferCountdown` da tela usa de verdade. Troca `currentTripId` e esquece a
 * atribuição anterior: sem isto, uma 2ª corrida na MESMA sessão (ex.: terminar uma, voltar à M05 e
 * receber outra oferta) reusava o `tripId` da primeira — já `completed`/`in_progress` no mock — e
 * tudo que viesse depois (`arrived`/`start`) quebrava com `409`/`404` silenciosos.
 *
 * **MOCK-ONLY** (ver JSDoc do arquivo): em http quem cria a oferta é o despacho real do servidor —
 * use `refreshCurrentOfferFromServer` para LER a que já existe, nunca para criar uma.
 *
 * `clockSkewMs` e `ttlMs` só existem para a ferramenta de qualidade-tela / os roteiros de prova
 * (`__DEV__`): o primeiro desloca o relógio do SERVIDOR (ver `createMockRide`); o segundo deixa criar
 * uma oferta JÁ expirada (`?devEstado=zero`) sem fabricar um `expiresAt` local — a tela sempre lê o
 * que o mock devolveu, nunca um valor próprio.
 */
export function startNewOfferCycle(options?: { readonly clockSkewMs?: number; readonly ttlMs?: number; readonly longText?: boolean }): RideOffer {
  if (RIDE_MODE.mode !== 'mock') {
    throw new Error(
      'startNewOfferCycle só existe em modo mock — em http a oferta vem do despacho real do servidor (use ' +
        'refreshCurrentOfferFromServer/subscribeCurrentOffer).',
    );
  }
  currentTripId = generateMockTripId();
  assigned = null;
  const r = getMockRide(options?.clockSkewMs ?? 0);
  currentOffer = r.control.offer({
    tripId: currentTripId,
    pickup: options?.longText ? LONG_TEXT_PICKUP : MOCK_PICKUP,
    destination: options?.longText ? LONG_TEXT_DESTINATION : MOCK_DESTINATION,
    categoryId: 'vuumbora',
    estimatedPayout: { amountCents: options?.longText ? 123456 : 1890, currency: 'BRL' },
    pickupDistanceM: options?.longText ? 2300 : 1800,
    pickupEtaS: options?.longText ? 420 : 360,
    tripDistanceM: options?.longText ? 7500 : 4800,
    tripDurationS: options?.longText ? 1350 : 720,
    passengerFirstName: 'Ana',
    ...(options?.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}),
  });
  return currentOffer;
}

/** Pior caso de texto (ficha M06 §5 "texto longo"): bairros compostos — mesmo par usado antes só na tela. */
const LONG_TEXT_PICKUP: Place = { ...MOCK_PICKUP, neighborhood: 'Parque das Nações, Parnamirim' };
const LONG_TEXT_DESTINATION: Place = { ...MOCK_DESTINATION, neighborhood: 'Cidade da Esperança' };

/**
 * **http**: lê a oferta PENDENTE de verdade no servidor (`DriverOfferPort.current()`) — equivalente
 * de leitura de `startNewOfferCycle`, sem criar nada (quem cria é o despacho real). Útil quando a
 * tela `/oferta` abre sem ter recebido a oferta por outro canal (a notificação em segundo plano é
 * F06, ainda não existe). Em mock, delega para o mesmo `offerPort.current()` — funciona nos dois
 * modos, mas só faz sentido chamar em http (mock já tem `startNewOfferCycle` para isso).
 */
export async function refreshCurrentOfferFromServer(): Promise<Result<RideOffer | null>> {
  const result = await getDriverOfferPort().current();
  if (result.ok && result.data) {
    currentOffer = result.data;
    currentTripId = result.data.tripId;
    assigned = null;
  }
  return result;
}

export function getCurrentOffer(): RideOffer | null {
  return currentOffer;
}

/** Lança se chamado antes de `ensureAssignedTrip`/`acceptCurrentOffer`/`refreshCurrentOfferFromServer` resolverem com uma corrida de verdade. */
export function getCurrentTripId(): TripId {
  if (!currentTripId) {
    throw new Error('getCurrentTripId chamado sem corrida atribuída ainda (ensureAssignedTrip não resolveu, ou nunca foi chamado).');
  }
  return currentTripId;
}

/**
 * Aceite REAL da oferta do ciclo atual (M06, botão "Aceitar corrida") — delega para
 * `getDriverOfferPort()`, então funciona nos dois modos. `result` NUNCA rejeita (é um `Result`, não
 * uma exceção). O `tripId` da atribuição vem da RESPOSTA do servidor (mock ou http) — nunca um valor
 * fabricado localmente, nem mesmo em mock (onde já é o mesmo `currentTripId` de `startNewOfferCycle`).
 */
export function acceptCurrentOffer(): Promise<Result<{ readonly tripId: TripId }>> {
  const offer = currentOffer;
  if (!offer) throw new Error('acceptCurrentOffer chamado sem oferta do ciclo atual');
  const result = getDriverOfferPort().accept(offer, newIdempotencyKey());
  assigned = result.then((r) => {
    if (r.ok) currentTripId = r.data.tripId;
  });
  return result;
}

/** Recusa REAL da oferta do ciclo atual (M06, botão "Recusar") — idempotente, sempre sucesso. */
export function declineCurrentOffer(): Promise<Result<void>> {
  const offer = currentOffer;
  if (!offer) return Promise.resolve({ ok: true, data: undefined, origin: RIDE_MODE.mode === 'mock' ? 'mock' : 'real' });
  return getDriverOfferPort().decline(offer);
}

/**
 * Assina `offer.created`/`offer.revoked` da oferta atual (M06) — por aqui chega tanto uma revogação
 * REAL (tomada por outro motorista, expirada no servidor) quanto, em mock, a que `?devEstado=
 * tomada`/`expirou` provoca via `forceOfferTakenForDev`/`expireCurrentOffer` — sempre a MESMA
 * assinatura, nunca um atalho que só muda estado local sem o adaptador saber (a armadilha da C9).
 */
export function subscribeCurrentOffer(onEvent: (event: OfferEvent) => void): () => void {
  return getDriverOfferPort().subscribeOffers(onEvent);
}

/**
 * Marca a oferta atual como EXPIRADA — **MOCK-ONLY**: em http não existe "avisar o servidor que o
 * tempo acabou" do lado do app (o próprio despacho expira sozinho, e a revogação chega por
 * `subscribeCurrentOffer`); chamar em http é inofensivo (no-op), nunca um erro — `oferta.tsx` chama
 * isto de um `setTimeout` incondicional (M06 §5), não vale a pena os dois modos terem que divergir ali.
 */
export function expireCurrentOffer(): void {
  if (RIDE_MODE.mode !== 'mock' || !currentOffer) return;
  getMockRide().control.expireOffer(currentOffer.offerId);
}

/**
 * `__DEV__` only, e **MOCK-ONLY** — simula outro motorista vencendo a oferta primeiro. Sem
 * equivalente em http (só o despacho real decide isso) nem em produção.
 */
export function forceOfferTakenForDev(): void {
  if (!__DEV__ || RIDE_MODE.mode !== 'mock' || !currentOffer) return;
  getMockRide().control.takeOffer(currentOffer.offerId);
}

/**
 * Garante que a corrida ATUAL existe e está ATRIBUÍDA a este motorista — idempotente e seguro para
 * chamar de qualquer tela/efeito quantas vezes precisar DENTRO do MESMO ciclo.
 *
 * **mock**: reaproveita a oferta que `startNewOfferCycle` já criou; quem chega direto em `/corrida`
 * por link sem oferta nenhuma cria e aceita uma na hora (mesmo comportamento de sempre).
 *
 * **http**: NUNCA fabrica uma atribuição — só confirma, via `DriverTripPort.current()`, o que o
 * servidor já diz. Sem corrida atribuída de verdade, `currentTripId` continua `null` e
 * `getCurrentTripId()` lança (fail loud, não um `tripId` inventado).
 */
export function ensureAssignedTrip(): Promise<void> {
  if (RIDE_MODE.mode === 'mock') {
    if (!assigned) {
      if (!currentOffer) startNewOfferCycle();
      acceptCurrentOffer(); // efeito colateral síncrono: já grava `assigned` (ver acima)
    }
    return assigned ?? Promise.resolve();
  }
  if (currentTripId) return Promise.resolve();
  assigned ??= getDriverTripPort()
    .current()
    .then((result) => {
      if (result.ok && result.data) currentTripId = result.data.tripId;
    });
  return assigned;
}

/**
 * Liga/desliga (M05) — `PUT /v1/driver/availability`.
 *
 * **mock**: ponto fixo de sempre, sem GPS real nesta fatia.
 *
 * **http**: desligar sempre funciona (R7: nunca trava o motorista online por falta de posição).
 * Ligar precisa de `point` de verdade (§9 do plano) — como o GPS real (F06) ainda não existe neste
 * app, fabricar um ponto fixo para o despacho REAL mentiria sobre onde o motorista está; por isso
 * falha HONESTO (`unavailable`/`no_real_position_yet`) em vez de inventar. A fila de posição
 * (`httpRide.locationSender`) já fica pronta para quando o GPS existir (`start()`/`enqueue`).
 */
export async function setDriverAvailability(online: boolean): Promise<Result<{ readonly phase: DriverPhase }>> {
  if (!httpRide) {
    const point: GeoPoint = MOCK_PICKUP.point;
    return getMockRide().journeyPort.setAvailability(online ? { online, point } : { online });
  }
  if (!online) {
    const result = await httpRide.journeyPort.setAvailability({ online: false });
    httpRide.locationSender.stop();
    void httpRide.locationSender.flushNow();
    return result;
  }
  return failWith({ kind: 'unavailable', retryable: true, code: 'no_real_position_yet' });
}

/** Nunca reusar a mesma chave entre tentativas (cada tentativa de código é uma ação nova). */
export function newIdempotencyKey(): string {
  return `onda4-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// Gancho de prova, SÓ em desenvolvimento no web (igual a `__vuumboraIdentity`): em http, permite
// enfileirar/forçar o envio da fila de posição e fechar o canal de tempo real sem depender de
// desligar a rede de verdade. Nunca existe no app da loja.
if (__DEV__ && Platform.OS === 'web') {
  const hooks = globalThis as {
    __vuumboraDriverRide?: {
      readonly mode: 'mock' | 'http';
      readonly locationSender?: LocationSender;
      readonly realtime?: RealtimeConnection<never>;
    };
  };
  hooks.__vuumboraDriverRide = httpRide
    ? { mode: 'http', locationSender: httpRide.locationSender, realtime: httpRide.realtime }
    : { mode: 'mock' };
}
