import { Platform } from 'react-native';
import Constants from 'expo-constants';
import {
  createDriverJourneyHttpAdapter,
  createDriverLocationHttpAdapter,
  createDriverOfferHttpAdapter,
  createDriverSummaryHttpAdapter,
  createDriverTripHistoryHttpAdapter,
  createDriverTripHttpAdapter,
  createLocationSender,
  createMockDriverRidePort,
  type DriverJourneyPort,
  type DriverLocationPort,
  type DriverOfferPort,
  type DriverSummaryPort,
  type DriverTripHistoryPort,
  type DriverTripPort,
  type DriverTripSnapshot,
  type LocationSender,
  type MockDriverRide,
  type OfferEvent,
} from '@vuumbora/api-client/driver';
import type { Result } from '@vuumbora/api-client';
import { createRealtimeConnection, createSafetyHttpAdapter, createTripMessageHttpAdapter, failWith, type RealtimeConnection, type SafetyPort, type TripMessagePort } from '@vuumbora/api-client/trip';
import type { GeoPoint, Place, TripId } from '@vuumbora/domain';
import type { DriverPhase, RideOffer } from '@vuumbora/domain/driver';
import { mockDriverTripHistoryPort } from '../components/history/tripHistoryMock';
import { identity } from '../identity/identityClient';
import { driverLocationPort } from '../location/driverLocationPort';
import type { DriverPositionFix, DriverTrackingStartResult } from '../location/driverLocationPort.types';
import { shouldForwardNavigationFix } from '../navigation/navigationLocationPolicy';
import { getActiveTripId, setActiveTripId, setDriverFix } from './activeRideStore';
import { setDriverForcedOffline, setDriverOnlineState } from './driverOnlineStore';
import { createLocationQueueStorage } from './locationQueueStorage';
import { createOfferFeed, type OfferFeed } from './offerFeed';
import { createOnlineMarker } from './onlineMarker';
import { createOnlineReconciler } from './onlineReconciler';
import { rideModeConfig } from './mode';
import { createActionKeys, type RidePhase } from './rideTripModel';

/**
 * Online sem corrida, lê a cada 3 s mas manda ao servidor no ritmo de ~10 s (M5 §5). Com o app atrás, o Android só deixa o
 * JavaScript andar a cada leitura: a 10 s, a oferta (que dura 15 s) chegava a ser vista 12 s depois (medido em 01/01/2027).
 */
const ONLINE_LOCATION_INTERVAL_MS = 3_000;
/** 9 s e não 10: as leituras vêm de 3 em 3, e um milésimo a menos empurraria o envio para 12 s. */
const ONLINE_FORWARD_INTERVAL_MS = 9_000;
const TRIP_LOCATION_INTERVAL_MS = 5_000;
/** F4: só no MODO NAVEGAÇÃO (`setDriverNavigationActive`) — câmera e motor de guiamento leem TODAS as leituras; o
 * envio ao servidor continua represado em `TRIP_LOCATION_INTERVAL_MS` (`shouldForwardNavigationFix`). */
const NAV_LOCATION_INTERVAL_MS = 1_000;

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
 * **Posição real (GPS, F06) liga aqui.** `driverLocationPort` (`../location/`) lê um ponto fresco antes do
 * 1º `setAvailability(true)` (nunca um ponto fabricado — mandar uma posição inventada para o despacho de
 * verdade mentiria sobre onde o motorista está, a mesma classe de problema que N23 cobre para dados de
 * corrida) e, depois, liga a captura CONTÍNUA (`startTracking`) que alimenta `httpLocationSender`
 * (fila persistente, `createLocationSender` do pacote) — 10 s online sem corrida, 5 s em corrida
 * (`notifyDriverTripPhaseChanged`, chamado por `oferta.tsx`/`corrida.tsx` nas transições de fase). Em
 * mock, nada muda — continua o ponto fixo de sempre, sem GPS real.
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

/** Uma consulta só para o app inteiro (`offerFeed.ts`), então dá para perguntar mais vezes gastando menos que antes. */
const OFFER_POLL_INTERVAL_MS = 1_000;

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
  readonly offerFeed: OfferFeed;
  readonly tripPort: DriverTripPort;
  readonly historyPort: DriverTripHistoryPort;
  readonly summaryPort: DriverSummaryPort;
  readonly journeyPort: DriverJourneyPort;
  readonly locationPort: DriverLocationPort;
  readonly safetyPort: SafetyPort;
  readonly messages: TripMessagePort;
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
  const safetyPort = createSafetyHttpAdapter({ baseUrl, appVersion, session: identity.session, role: 'driver', ...insecure });
  const messages = createTripMessageHttpAdapter({ baseUrl, appVersion, session: identity.session, role: 'driver', connection: realtime, ...insecure });
  const historyPort = createDriverTripHistoryHttpAdapter({ baseUrl, appVersion, session: identity.session, ...insecure });
  const summaryPort = createDriverSummaryHttpAdapter({ baseUrl, appVersion, session: identity.session, ...insecure });
  const offerPort = createDriverOfferHttpAdapter({ baseUrl, appVersion, session: identity.session, pollIntervalMs: OFFER_POLL_INTERVAL_MS, connection: realtime, ...insecure });
  const offerFeed = createOfferFeed((onEvent) => offerPort.subscribeOffers(onEvent));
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
  return { offerPort, offerFeed, tripPort, historyPort, summaryPort, journeyPort, locationPort, safetyPort, messages, realtime, locationSender };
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

/** Alerta à central da VuumBora, em paralelo ao 190 (M5 §8). */
export function getDriverSafetyPort(): SafetyPort {
  return httpRide ? httpRide.safetyPort : getMockRide().safetyPort;
}

/** Conversa com o passageiro durante a corrida (A9). */
export function getDriverMessagePort(): TripMessagePort {
  return httpRide ? httpRide.messages : getMockRide().messages.port;
}

/** Histórico (M12). **mock**: corridas de exemplo fixas, não as da sessão simulada. */
export function getDriverTripHistoryPort(): DriverTripHistoryPort {
  return httpRide ? httpRide.historyPort : mockDriverTripHistoryPort;
}

/** Resumo de hoje (Home). */
export function getDriverSummaryPort(): DriverSummaryPort {
  return httpRide ? httpRide.summaryPort : getMockRide().summaryPort;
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
  if (result.ok && result.data) adoptOffer(result.data);
  return result;
}

/** A tela `/oferta` passou a mostrar esta oferta: é dela que aceitar e recusar tratam. */
export function adoptOffer(offer: RideOffer): RideOffer {
  currentOffer = offer;
  currentTripId = offer.tripId;
  assigned = null;
  return offer;
}

/** A oferta que o app já sabe estar esperando resposta (só http; a tela abre com ela, sem buscar de novo). */
export function getPendingOffer(): RideOffer | null {
  return httpRide ? httpRide.offerFeed.pending() : null;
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

/** A mesma oferta reusa a mesma chave até o servidor responder: ver `createActionKeys`. */
const acceptKeys = createActionKeys(newIdempotencyKey);
/** `true` depois de um aceite SEM resposta: o servidor pode ter atribuído a corrida mesmo assim. */
let acceptUncertain = false;

/**
 * Aceite REAL da oferta do ciclo atual (M06, botão "Aceitar corrida") — delega para
 * `getDriverOfferPort()`, então funciona nos dois modos. `result` NUNCA rejeita (é um `Result`, não
 * uma exceção). O `tripId` da atribuição vem da RESPOSTA do servidor (mock ou http) — nunca um valor
 * fabricado localmente, nem mesmo em mock (onde já é o mesmo `currentTripId` de `startNewOfferCycle`).
 */
export function acceptCurrentOffer(): Promise<Result<{ readonly tripId: TripId }>> {
  const offer = currentOffer;
  if (!offer) throw new Error('acceptCurrentOffer chamado sem oferta do ciclo atual');
  const result = getDriverOfferPort().accept(offer, acceptKeys.keyFor(offer.offerId));
  assigned = result.then((r) => {
    acceptKeys.settle(offer.offerId, r);
    if (r.ok) {
      acceptUncertain = false;
      currentTripId = r.data.tripId;
      if (httpRide) setActiveTripId(r.data.tripId);
    } else if (r.error.kind === 'network' || r.error.kind === 'unavailable') {
      acceptUncertain = true;
    }
  });
  return result;
}

/**
 * A oferta fechou depois de um aceite sem resposta: pergunta ao servidor se a corrida ficou com este motorista e, se
 * ficou, a retoma. "Nenhuma corrida" aqui não mexe em nada (ele continua online).
 */
export function recoverUncertainAccept(): void {
  if (!httpRide || !acceptUncertain) return;
  acceptUncertain = false;
  void acceptRecovery.reconcile();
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
  return httpRide ? httpRide.offerFeed.subscribe(onEvent) : getMockRide().offerPort.subscribeOffers(onEvent);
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
 * O snapshot da corrida que a tela `/corrida` mostra. **http**: a corrida conhecida, ou a que o servidor diz ser a
 * atual; `null` = nenhuma, nunca uma fabricada. **mock**: garante a corrida do ciclo e, com `devPhase` (`?devFase=`),
 * leva o mock até a fase pedida pelas MESMAS chamadas da tela.
 */
export async function loadActiveTrip(devPhase?: RidePhase): Promise<Result<DriverTripSnapshot | null>> {
  const tripPort = getDriverTripPort();
  if (httpRide) {
    const known = getActiveTripId();
    const result = known ? await tripPort.status(known) : await tripPort.current();
    if (result.ok && result.data && !known) {
      currentTripId = result.data.tripId;
      setActiveTripId(result.data.tripId);
    }
    return result;
  }
  await ensureAssignedTrip();
  const tripId = getCurrentTripId();
  if (devPhase === 'arrived' || devPhase === 'in_progress') await tripPort.arrived(tripId, newIdempotencyKey());
  if (devPhase === 'in_progress') await tripPort.start(tripId, { pickupCode: MOCK_PICKUP_CODE }, newIdempotencyKey());
  return tripPort.status(tripId);
}

/** A corrida acabou para este motorista (concluída, cancelada, devolvida): esquece-a e volta à captura de quem está ONLINE. */
export function endActiveTrip(): void {
  currentTripId = null;
  currentOffer = null;
  assigned = null;
  setActiveTripId(null);
  navigationActive = false; // defensivo: a tela deveria ter chamado `setDriverNavigationActive(false)` antes de sair, mas a corrida pode acabar (cancelada pelo passageiro) com o modo navegação ainda ligado.
  lastNavForwardAtMs = 0;
  notifyDriverTripPhaseChanged(false);
}

const onlineMarker = createOnlineMarker(createLocationQueueStorage());

/** `true` só enquanto a captura contínua (http) está ligada — guarda local, nunca reflete o mock. */
let trackingOnline = false;

/** `true` só durante o MODO NAVEGAÇÃO (F4) — ver `setDriverNavigationActive`. */
let navigationActive = false;
/** Última vez que um fix foi de fato repassado ao `LocationSender` em modo navegação — zerado a cada troca de modo. */
let lastNavForwardAtMs = 0;
let lastOnlineForwardAtMs = 0;

function handleLocationFix(fix: DriverPositionFix): void | Promise<void> {
  if (!trackingOnline) return; // leitura que chegou depois de parar
  setDriverFix(fix);
  onlineMarker.touch(Date.now());
  if (navigationActive) {
    // GPS a 1 s (`NAV_LOCATION_INTERVAL_MS`) alimenta `setDriverFix` acima a cada leitura (câmera e motor de
    // guiamento) — mas só repassa ao servidor no ritmo de sempre, nunca 5x mais: "sem aumentar os envios" (F4).
    const now = Date.now();
    if (!shouldForwardNavigationFix(now, lastNavForwardAtMs, TRIP_LOCATION_INTERVAL_MS)) return;
    lastNavForwardAtMs = now;
  } else if (getActiveTripId() === null) {
    const now = Date.now();
    if (!shouldForwardNavigationFix(now, lastOnlineForwardAtMs, ONLINE_FORWARD_INTERVAL_MS)) return httpRide?.locationSender.flushIfDue();
    lastOnlineForwardAtMs = now;
  }
  httpRide?.locationSender.enqueue(fix);
  return httpRide?.locationSender.flushIfDue();
}

/**
 * Liga/desliga o MODO NAVEGAÇÃO (F4, `docs/plano-navegacao-no-app.md` §3) — troca a captura contínua para
 * `NAV_LOCATION_INTERVAL_MS` (1 s) sem mudar o ritmo de envio ao servidor (ver `handleLocationFix`). Fora de
 * uma corrida (`!trackingOnline`) é no-op: quem liga a captura de novo (`startLocationTracking`) decide o
 * intervalo certo na hora. Mock (`!httpRide`): no-op — não há GPS real para acelerar. Chamar com `false` ao
 * sair da tela de navegação é OBRIGATÓRIO: sem isso a captura continua em 1 s pelo resto da corrida (bateria).
 */
export function setDriverNavigationActive(active: boolean): void {
  if (!httpRide || navigationActive === active) return;
  navigationActive = active;
  lastNavForwardAtMs = 0;
  if (!trackingOnline) return;
  startLocationTracking(active ? NAV_LOCATION_INTERVAL_MS : TRIP_LOCATION_INTERVAL_MS);
}

/**
 * Avisa quem está esperando saber que a captura PAROU sozinha, no meio de uma corrida, sem ninguém ter
 * pedido (rodada 2 do F06, achado 2: antes o resultado de `startTracking` era ignorado — o motorista
 * ficava "online" sem mandar posição nenhuma e sumia do despacho em ~30 s). `oferta.tsx`/`corrida.tsx`
 * chamam `notifyDriverTripPhaseChanged` sem esperar resposta (`void`); é por aqui que a Home aprende da
 * falha depois do fato, para mostrar o aviso (`onlineToggleError.ts`) mesmo fora do clique do botão.
 */
type TrackingFailureListener = (reason: DriverPositionFailureReason) => void;
const trackingFailureListeners = new Set<TrackingFailureListener>();

export function onDriverTrackingFailure(listener: TrackingFailureListener): () => void {
  trackingFailureListeners.add(listener);
  return () => trackingFailureListeners.delete(listener);
}

/** Desliga tudo no servidor e localmente quando a captura falha SOZINHA (fora do clique de "ficar online") — nunca
 * deixa o servidor achando que o motorista está online sem ninguém mandando posição de verdade. */
function revertAfterTrackingFailure(reason: DriverPositionFailureReason): void {
  trackingOnline = false;
  onlineMarker.clear();
  httpRide?.locationSender.stop();
  void httpRide?.locationSender.flushNow();
  setDriverOnlineState(false);
  void httpRide?.journeyPort.setAvailability({ online: false });
  trackingFailureListeners.forEach((listener) => listener(reason));
}

/**
 * Liga (ou troca o intervalo d)a captura, SEM esperar o resultado (uso: `notifyDriverTripPhaseChanged`,
 * chamado de `void` por `oferta.tsx`/`corrida.tsx`) — ver `onDriverTrackingFailure` para como o erro chega
 * a quem precisa saber. `setDriverAvailability(true)` usa o caminho que ESPERA o resultado, abaixo.
 */
function startLocationTracking(intervalMs: number): void {
  trackingOnline = true;
  void driverLocationPort.startTracking({ intervalMs, onFix: handleLocationFix }).then((result) => {
    if (!result.ok) revertAfterTrackingFailure(result.reason);
  });
}

/**
 * Para a captura contínua E o serviço em primeiro plano (Android) — chamada de `setDriverAvailability
 * (false)`, do `signOut`/expiração de sessão (`SessionProvider.tsx`, "sair da conta e sessão encerrada
 * param a captura") e defensivamente aqui embaixo, ao carregar o módulo (nunca deixa uma captura órfã
 * de uma execução anterior rodando contra o estado local `online=false` com que toda tela nasce).
 */
export function stopDriverLocationTracking(): void {
  trackingOnline = false;
  navigationActive = false; // mesmo motivo do `endActiveTrip`: nunca um modo navegação "ligado" sobrevivendo à captura parada.
  lastNavForwardAtMs = 0;
  lastOnlineForwardAtMs = 0;
  setDriverFix(null);
  void driverLocationPort.stopTracking();
}

/**
 * M5 §5: troca o intervalo da captura (3 s online sem corrida ↔ 5 s em corrida) — chamada por
 * `oferta.tsx` (aceite) e `corrida.tsx` (fim/cancelamento da corrida). No-op se a captura não está
 * ligada (offline, ou mock), exceto ao ENTRAR em corrida, que sempre precisa da posição.
 */
export function notifyDriverTripPhaseChanged(inTrip: boolean): void {
  if (!httpRide) return;
  if (!trackingOnline) {
    if (!inTrip) return;
    // Aceitou com a captura parada (o servidor recusa "ficar offline" com oferta pendente): a corrida precisa da posição.
    httpRide.locationSender.start();
    setDriverOnlineState(true);
  }
  startLocationTracking(inTrip ? TRIP_LOCATION_INTERVAL_MS : ONLINE_LOCATION_INTERVAL_MS);
}

/** Resultado de `driverLocationPort.startTracking` — reexportado aqui só para o tipo de `revertAfterTrackingFailure`. */
type DriverPositionFailureReason = Extract<DriverTrackingStartResult, { readonly ok: false }>['reason'];

/**
 * Liga a captura e ESPERA o resultado (usado por `setDriverAvailability(true)` e por `reconcileDriverOnlineState`,
 * que precisam saber se deu certo antes de prometer "online" a alguém). Em falha, já desfaz tudo
 * (`revertAfterTrackingFailure`) e devolve o motivo — quem chamou não precisa fazer mais nada no caminho de erro.
 */
async function startLocationTrackingOrRevert(intervalMs: number): Promise<DriverTrackingStartResult> {
  trackingOnline = true;
  const result = await driverLocationPort.startTracking({ intervalMs, onFix: handleLocationFix });
  if (!result.ok) revertAfterTrackingFailure(result.reason);
  return result;
}

/**
 * Liga/desliga (M05) — `PUT /v1/driver/availability`.
 *
 * **mock**: ponto fixo de sempre, sem GPS real.
 *
 * **http**: desligar PARA A CAPTURA E A FILA ANTES de falar com o servidor (rodada 2 do F06, achado 3: a
 * intenção de "sair do ar" é local e imediata — nunca deixa o GPS seguindo capturando/mandando depois que
 * o motorista pediu para sair, e nunca deixa a TELA achando que ainda está online com a captura já parada;
 * por isso o estado compartilhado (`setDriverOnlineState`) também já vira offline aqui, sem esperar a
 * resposta do servidor). Isso sempre "funciona" do ponto de vista do app (R7); o `Result` devolvido ainda
 * reflete se o SERVIDOR confirmou — uma falha de rede aqui é reportada, mas não desfaz o offline local.
 *
 * Ligar lê um ponto FRESCO de verdade (`driverLocationPort.currentPosition`, pede permissão se preciso)
 * antes de mandar `point` ao servidor — sem permissão, GPS desligado ou sem sinal, falha HONESTO
 * (`unavailable`, `code` diz o motivo) em vez de inventar um ponto. Confirmado o ponto pelo servidor, liga
 * a captura contínua a 3 s (`ONLINE_LOCATION_INTERVAL_MS`) e só então marca "online" — se a captura falhar
 * ao ligar (achado 2), desfaz (volta a offline no servidor) e devolve o motivo, em vez de deixar o
 * motorista "online" sem mandar posição nenhuma.
 */
const SUPERSEDED_ERROR = { kind: 'unavailable', retryable: true, code: 'superseded' } as const;
/** `true` enquanto "ficar online" espera GPS ou servidor: sair da conta nesse meio-tempo também precisa avisar o servidor. */
let goingOnline = false;

/** Muda a cada ligar/desligar pedido pelo motorista: descarta leitura do servidor feita antes. */
let availabilityIntent = 0;

export async function setDriverAvailability(online: boolean): Promise<Result<{ readonly phase: DriverPhase }>> {
  availabilityIntent += 1;
  if (!httpRide) {
    const point: GeoPoint = MOCK_PICKUP.point;
    const result = await getMockRide().journeyPort.setAvailability(online ? { online, point } : { online });
    if (result.ok) setDriverOnlineState(online);
    return result;
  }
  // Intenção nova: um "ligar" ou uma reconciliação ainda esperando resposta não pode mais escrever por cima desta.
  const isCurrent = reconciler.begin();
  if (!online) {
    onlineMarker.clear();
    stopDriverLocationTracking();
    httpRide.locationSender.stop();
    void httpRide.locationSender.flushNow();
    setDriverOnlineState(false);
    return httpRide.journeyPort.setAvailability({ online: false });
  }
  goingOnline = true;
  try {
    const position = await driverLocationPort.currentPosition();
    if (!isCurrent()) return failWith(SUPERSEDED_ERROR);
    if (!position.ok) {
      return failWith({ kind: 'unavailable', retryable: true, code: position.reason });
    }
    const result = await httpRide.journeyPort.setAvailability({ online: true, point: position.fix.point });
    if (!isCurrent()) return failWith(SUPERSEDED_ERROR);
    if (!result.ok) {
      if (result.error.kind === 'conflict' && result.error.reason === 'cancel_pause') {
        // Em pausa: o aviso da Home diz até que horas, e só o servidor sabe.
        const state = await httpRide.journeyPort.availability();
        if (isCurrent()) setDriverForcedOffline(state.ok && state.data.phase === 'offline' ? state.data : { reason: 'cancel_limit' });
      }
      return result;
    }
    httpRide.locationSender.enqueue(position.fix);
    httpRide.locationSender.start();
    const started = await startLocationTrackingOrRevert(ONLINE_LOCATION_INTERVAL_MS);
    if (!isCurrent()) return failWith(SUPERSEDED_ERROR);
    if (!started.ok) {
      return failWith({ kind: 'unavailable', retryable: true, code: started.reason });
    }
    setDriverOnlineState(true);
    return result;
  } finally {
    goingOnline = false;
  }
}

/**
 * Melhor esforço, com PRAZO CURTO (rodada 2, achado 5): tenta avisar o servidor que o motorista saiu do ar
 * ANTES do logout de verdade — nunca trava `signOut()` esperando a rede (o prazo vence e segue em frente).
 * Só faz sentido chamar com uma captura achando que está ligada; sem isto, sair da conta enquanto online
 * deixava o servidor pensando que o motorista continua disponível até o próximo "offline" manual.
 */
const SIGN_OUT_OFFLINE_DEADLINE_MS = 3_000;
export async function bestEffortGoOfflineBeforeSignOut(): Promise<void> {
  if (!httpRide || (!trackingOnline && !goingOnline)) return;
  await Promise.race([
    setDriverAvailability(false).then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => setTimeout(resolve, SIGN_OUT_OFFLINE_DEADLINE_MS)),
  ]);
}

/**
 * Zera o que era da conta que saiu: corrida e oferta atuais, estado online e a fila de posição (memória + disco) — sem isto, um fix retido
 * (ex.: rede caiu bem antes do logout) seria mandado sob o TOKEN da PRÓXIMA conta que entrar neste mesmo
 * aparelho. Chamado pelo `SessionProvider` no efeito de `signedOut` (cobre logout E expiração de sessão —
 * nos dois casos, a fila de quem saiu não pode sobreviver para a próxima conta).
 */
export function resetDriverRideOnSignOut(): void {
  if (!httpRide) return;
  reconciler.begin(); // resposta atrasada da conta que saiu não religa nada na próxima
  acceptRecovery.begin();
  onlineMarker.clear();
  acceptUncertain = false;
  setActiveTripId(null);
  setDriverOnlineState(false);
  currentTripId = null;
  currentOffer = null;
  assigned = null;
  void httpRide.locationSender.clear();
}

/**
 * Alinha "ligado/desligado" com o servidor quando uma conta ENTRA ou o app reabre com sessão — chamado pelo
 * `SessionProvider` (antes do login não há token). As regras estão em `onlineReconciler.ts`; aqui só os efeitos.
 * Retomar uma corrida religa a captura (5 s) E o envio da fila: sem o `start()`, os pontos só se acumulariam no aparelho.
 */
function resumeTrip(trip: DriverTripSnapshot): void {
  currentTripId = trip.tripId;
  setActiveTripId(trip.tripId); // leva a Home para `/corrida` (`useActiveTripNavigation`)
  httpRide?.locationSender.start();
  setDriverOnlineState(true);
  startLocationTracking(TRIP_LOCATION_INTERVAL_MS);
}

const reconciler = createOnlineReconciler({
  currentTrip: () => getDriverTripPort().current(),
  resume: resumeTrip,
  wasInterrupted: async () => {
    if (!httpRide) return false;
    const offer = await httpRide.offerPort.current();
    if (offer.ok && offer.data) return true;
    if (!(await onlineMarker.wasRecentlyOnline(Date.now()))) return false;
    const server = await httpRide.journeyPort.availability();
    return server.ok && server.data.phase === 'online';
  },
  resumeOnline: () => {
    // Captura já ligada (app vivo), ou aceitou a oferta enquanto a resposta vinha: o ritmo certo já está valendo.
    if (trackingOnline || getActiveTripId() !== null) return;
    httpRide?.locationSender.start();
    setDriverOnlineState(true);
    startLocationTracking(ONLINE_LOCATION_INTERVAL_MS);
  },
  alignOffline: () => {
    // Tela recriada com o app ainda vivo (fechado pelos recentes e aberto de novo, às vezes pelo aviso de corrida): a
    // captura nunca parou, então ele segue online. Só o servidor pode dizer o contrário.
    if (trackingOnline) {
      void syncAvailabilityFromServer();
      return;
    }
    onlineMarker.clear();
    setDriverOnlineState(false);
    void httpRide?.journeyPort.setAvailability({ online: false });
  },
});

/**
 * O servidor tira o motorista do ar sozinho (ofertas perdidas em sequência, documento vencido, suspensão) e o app só
 * sabe perguntando: sem isto a tela dizia "Você está online" para quem não recebia mais corrida nenhuma. Falha de rede
 * não muda nada, e em corrida não se pergunta. Chamado de tempos em tempos por `useAvailabilityWatch`.
 */
export async function syncAvailabilityFromServer(): Promise<void> {
  const shouldAsk = () => httpRide !== null && trackingOnline && !goingOnline && getActiveTripId() === null;
  if (!httpRide || !shouldAsk()) return;
  const asked = availabilityIntent;
  const result = await httpRide.journeyPort.availability();
  // Ligou, desligou ou aceitou uma corrida enquanto a resposta vinha: ela já é velha.
  if (!result.ok || result.data.phase === 'online' || asked !== availabilityIntent || !shouldAsk()) return;
  onlineMarker.clear();
  stopDriverLocationTracking();
  httpRide.locationSender.stop();
  setDriverForcedOffline(result.data);
}

/** Só para `recoverUncertainAccept`: a mesma leitura com repetição, sem derrubar o motorista quando não há corrida. */
const acceptRecovery = createOnlineReconciler({ currentTrip: () => getDriverTripPort().current(), resume: resumeTrip, alignOffline: () => undefined });

export function reconcileDriverOnlineState(): Promise<void> {
  return httpRide ? reconciler.reconcile() : Promise.resolve(); // mock: nasce offline, nada a reconciliar
}

// Nunca deixa a captura de uma execução anterior (Fast Refresh, processo recriado) rodando sem dono.
if (httpRide) stopDriverLocationTracking();

/** Nunca reusar a mesma chave entre tentativas (cada tentativa de código é uma ação nova). */
export function newIdempotencyKey(): string {
  return `onda4-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// Gancho de prova, SÓ em desenvolvimento no web (igual a `__vuumboraIdentity`): em http, permite
// enfileirar/forçar o envio da fila de posição e fechar o canal de tempo real sem depender de
// desligar a rede de verdade. `setAvailability`/`stopLocationTracking` (F06) expõem o fluxo de GPS real
// mesmo fora da tela Home (útil para provar a captura sem depender do cadastro de motorista). Nunca existe no app da loja.
if (__DEV__ && Platform.OS === 'web') {
  const hooks = globalThis as {
    __vuumboraDriverRide?: {
      readonly mode: 'mock' | 'http';
      readonly locationSender?: LocationSender;
      readonly realtime?: RealtimeConnection<never>;
      readonly setAvailability?: typeof setDriverAvailability;
      readonly stopLocationTracking?: typeof stopDriverLocationTracking;
    };
  };
  hooks.__vuumboraDriverRide = httpRide
    ? {
        mode: 'http',
        locationSender: httpRide.locationSender,
        realtime: httpRide.realtime,
        setAvailability: setDriverAvailability,
        stopLocationTracking: stopDriverLocationTracking,
      }
    : { mode: 'mock' };
}
