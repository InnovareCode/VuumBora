import { createMockDriverRidePort, type DriverTripPort, type MockDriverRide, type OfferEvent } from '@vuumbora/api-client/driver';
import type { Result } from '@vuumbora/api-client';
import type { GeoPoint, Place, TripId } from '@vuumbora/domain';
import type { DriverPhase, RideOffer } from '@vuumbora/domain/driver';

/**
 * Cliente mock da corrida do motorista (onda 4, M06-M10; C10 ligou a oferta e o liga/desliga de
 * verdade) — singleton do MÓDULO (sobrevive à navegação client-side entre `/oferta` → `/corrida` →
 * `/finalizada`, reseta a cada `page.goto` de verdade, igual à sessão de identidade).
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
 */
const MOCK_PICKUP_CODE = '0000';

let ride: MockDriverRide | null = null;
/** Id da corrida ATUAL — muda a cada nova oferta (`startNewOfferCycle`), nunca fixo entre sessões. */
let currentTripId: TripId = generateTripId();
/** A oferta REAL deste ciclo (criada por `startNewOfferCycle`), ou a que `ensureAssignedTrip` criou
 *  sozinha para quem chega direto em `/corrida` por link, sem passar pela `/oferta`. */
let currentOffer: RideOffer | null = null;
/** `null` = ninguém pediu a atribuição ainda para `currentTripId`; some quando um novo ciclo começa. */
let assigned: Promise<void> | null = null;
/**
 * Desvio do relógio do SERVIDOR (mock) contra o do aparelho (`Date.now()`), em ms — positivo quando
 * o servidor está ADIANTADO. Medido uma vez por carregamento de página, pelo `auth.ok.serverTime`
 * da conexão de tempo real (M5 §4.2) — é o MESMO sinal que o adaptador `http` (C7) vai usar quando
 * existir; aqui o mock emite `auth.ok` de forma síncrona a `connect()`.
 */
let serverClockOffsetMs = 0;

function generateTripId(): TripId {
  return `onda4-trip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` as TripId;
}

/**
 * Mede o desvio de relógio UMA vez, ao criar a instância do mock — `clockSkewMs` (só em DEV, via
 * `?devSkewMs=` na `/oferta`) desloca o relógio INTERNO do mock, não só a leitura: é o mock quem
 * decide quando uma oferta expira (`clock() >= expiresAtMs`), então o desvio tem de valer para a
 * decisão real, não só para a conta que a tela mostra — senão o teste de ±30 s provaria a correção
 * da TELA contra um relógio que, por baixo, nunca discordou dela.
 */
function createRide(clockSkewMs: number): MockDriverRide {
  const r = createMockDriverRidePort({
    nextPickupCode: () => MOCK_PICKUP_CODE,
    ...(clockSkewMs !== 0 ? { clock: () => Date.now() + clockSkewMs } : {}),
  });
  const stopListening = r.realtimeConnection.onEvent((event) => {
    if (event.type !== 'auth.ok') return;
    serverClockOffsetMs = Date.parse(event.serverTime) - Date.now();
    stopListening();
  });
  r.realtimeConnection.connect(); // o mock emite `auth.ok` de forma SÍNCRONA dentro deste connect()
  return r;
}

function getRide(clockSkewMs = 0): MockDriverRide {
  if (!ride) {
    ride = createRide(clockSkewMs);
  } else if (__DEV__ && clockSkewMs !== 0) {
    // eslint-disable-next-line no-console -- aviso de dev: o desvio só vale na CRIAÇÃO da instância.
    console.warn('[driver] ?devSkewMs= ignorado: o mock desta sessão já existia com outro relógio.');
  }
  return ride;
}

/** Desvio medido do relógio do servidor (ms) — ver `createRide`. 0 antes de qualquer sincronização. */
export function getServerClockOffsetMs(): number {
  return serverClockOffsetMs;
}

/**
 * Começa um ciclo de oferta NOVO (M06) e já cria a oferta REAL no mock — `control.offer(...)`, com
 * o `expiresAt` que o `OfferCountdown` da tela usa de verdade. Troca `currentTripId` e esquece a
 * atribuição anterior: sem isto, uma 2ª corrida na MESMA sessão (ex.: terminar uma, voltar à M05 e
 * receber outra oferta) reusava o `tripId` da primeira — já `completed`/`in_progress` no mock — e
 * tudo que viesse depois (`arrived`/`start`) quebrava com `409`/`404` silenciosos.
 *
 * `clockSkewMs` e `ttlMs` só existem para a ferramenta de qualidade-tela / os roteiros de prova
 * (`__DEV__`): o primeiro desloca o relógio do SERVIDOR (ver `createRide`); o segundo deixa criar
 * uma oferta JÁ expirada (`?devEstado=zero`) sem fabricar um `expiresAt` local — a tela sempre lê o
 * que o mock devolveu, nunca um valor próprio.
 */
export function startNewOfferCycle(options?: { readonly clockSkewMs?: number; readonly ttlMs?: number; readonly longText?: boolean }): RideOffer {
  currentTripId = generateTripId();
  assigned = null;
  const r = getRide(options?.clockSkewMs ?? 0);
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

export function getCurrentOffer(): RideOffer | null {
  return currentOffer;
}

export function getCurrentTripId(): TripId {
  return currentTripId;
}

/**
 * Aceite REAL da oferta do ciclo atual (M06, botão "Aceitar corrida"). `result` NUNCA rejeita (é um
 * `Result`, não uma exceção) — por isso dá para `ensureAssignedTrip` marcar o ciclo como "atribuição
 * em andamento" sem precisar tratar erro aqui: quem precisa saber se deu `offer_taken`/`offer_expired`
 * é quem chamou (a tela), pelo `Result` devolvido.
 */
export function acceptCurrentOffer(): Promise<Result<{ readonly tripId: TripId }>> {
  const offer = currentOffer;
  if (!offer) throw new Error('acceptCurrentOffer chamado sem oferta do ciclo atual');
  const result = getRide().offerPort.accept(offer, newIdempotencyKey());
  assigned = result.then(() => undefined);
  return result;
}

/** Recusa REAL da oferta do ciclo atual (M06, botão "Recusar") — idempotente, sempre sucesso. */
export function declineCurrentOffer(): Promise<Result<void>> {
  const offer = currentOffer;
  if (!offer) return Promise.resolve({ ok: true, data: undefined, origin: 'mock' });
  return getRide().offerPort.decline(offer);
}

/**
 * Assina `offer.created`/`offer.revoked` da instância atual (M06) — é por aqui que `?devEstado=
 * tomada`/`expirou` chegam à tela: forçam o mock de verdade (`forceOfferTakenForDev`/
 * `expireCurrentOffer` abaixo) e a tela reage pela MESMA assinatura que reagiria a uma revogação
 * genuína, nunca por um atalho que só muda o estado local (a armadilha da C9: um `devEstado` que
 * diverge do que o mock realmente diz).
 */
export function subscribeCurrentOffer(onEvent: (event: OfferEvent) => void): () => void {
  return getRide().offerPort.subscribeOffers(onEvent);
}

/**
 * Marca a oferta atual como EXPIRADA no mock. Não é `__DEV__`-only: nesta fatia (contra o mock) não
 * existe o trabalho `expire_offer` do servidor rodando sozinho em segundo plano — é o PRÓPRIO APP
 * quem avisa o mock que o tempo acabou, tanto quando o contador chega a 0 de verdade (3 s de espera
 * pela resposta do servidor, M06 §5) quanto por `?devEstado=expirou`. Sem isto, um `accept()`
 * tentado depois do grace period teria uma resposta diferente do que a tela já mostrou.
 */
export function expireCurrentOffer(): void {
  if (!currentOffer) return;
  getRide().control.expireOffer(currentOffer.offerId);
}

/**
 * `__DEV__` only — simula outro motorista vencendo a oferta primeiro. Sem equivalente de produção
 * aqui (só o despacho real, fora desta fatia, decide isso); por isso fica como atalho de dev mesmo,
 * mas reage pela MESMA assinatura (`subscribeCurrentOffer`) que uma oferta tomada de verdade usaria.
 */
export function forceOfferTakenForDev(): void {
  if (!__DEV__ || !currentOffer) return;
  getRide().control.takeOffer(currentOffer.offerId);
}

/**
 * Garante que a corrida ATUAL existe e está ATRIBUÍDA a este motorista (`driver_en_route`) —
 * idempotente e seguro para chamar de qualquer tela/efeito quantas vezes precisar DENTRO do MESMO
 * ciclo de oferta. Reaproveita a oferta que `startNewOfferCycle` já criou (fluxo normal, vindo da
 * `/oferta`); quem chega direto em `/corrida` por link (decisão 10 não se aplica aqui — é o deep
 * link de abrir o app numa corrida já em andamento) ainda não tem oferta nenhuma: cria e aceita uma
 * na hora, mesmo comportamento de antes.
 */
export function ensureAssignedTrip(): Promise<void> {
  if (!assigned) {
    if (!currentOffer) startNewOfferCycle();
    acceptCurrentOffer(); // efeito colateral síncrono: já grava `assigned` (ver acima)
  }
  return assigned ?? Promise.resolve();
}

export function getDriverTripPort(): DriverTripPort {
  return getRide().tripPort;
}

/** Liga/desliga (M05) — `PUT /v1/driver/availability` real do mock; posição fixa (sem GPS real nesta fatia). */
export function setDriverAvailability(online: boolean): Promise<Result<{ readonly phase: DriverPhase }>> {
  const point: GeoPoint = MOCK_PICKUP.point;
  return getRide().journeyPort.setAvailability(online ? { online, point } : { online });
}

/** Nunca reusar a mesma chave entre tentativas (cada tentativa de código é uma ação nova). */
export function newIdempotencyKey(): string {
  return `onda4-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
