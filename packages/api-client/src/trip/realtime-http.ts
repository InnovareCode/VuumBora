/**
 * Adaptador `http` de `RealtimeConnection` (M5, fatia C7 — `docs/plano-m5.md` §4.1/§4.2/§12 linha C7).
 * **Protocolo lido do código do servidor** (`apps/api/src/realtime/{types,route}.ts`, 02/12/2026), não do
 * plano — onde os dois divergem, o servidor manda:
 *
 * - `ServerFrame.sentAt`/`serverTime` chegam como NÚMERO (epoch ms, `Date.now()` cru no JSON) — o contrato
 *   do api-client (`RealtimeServerEvent`) usa ISO 8601 (`string`), mesmo padrão do resto do pacote. Este
 *   arquivo é quem converte na fronteira (`new Date(ms).toISOString()`); nenhuma outra camada vê o número.
 * - `subscribe` do servidor NUNCA confirma nem responde com o estado atual (`route.ts::handleSubscribe` só
 *   registra) — ao contrário do mock (`realtime-mock.ts`, que ecoa via `TripStore.subscribe`). Por isso a
 *   ressincronização "ao assinar/reconectar/ver buraco" (doc de `TripRealtimePort`) é feita pela PORTA
 *   (`./realtime-subscription.ts`), nunca aqui: esta conexão só entrega o que o servidor manda, cru.
 * - Da oferta vem só `offer.changed` (qual e como está), sem `offer.created`/`offer.revoked` nem o conteúdo. Por isso esta fábrica só produz `RealtimeConnection<never>`
 *   (nunca um `TExtra`): o app do motorista usa a MESMA conexão para corrida e lê a
 *   oferta em `../driver/ride-http-adapter.ts::createDriverOfferHttpAdapter`, que usa o quadro para não esperar a vez.
 *
 * Reconexão com espera crescente (§4.2: "0,5→1→2→4→8 s") é **desta camada**, não da conexão em si (a
 * `RealtimeConnection` do mock não reconecta sozinha, de propósito — ver JSDoc em `./types.ts`). `401` no
 * quadro `auth` (4401) nunca chama `POST /refresh` por conta própria: todo token sai de
 * `session.getValidAccessToken()`, que já serializa a renovação (voo único) — ver
 * `identity/session-manager.ts`.
 */
import type { TripId, TripStatus } from '@vuumbora/domain';
import type { SessionManager } from '../identity/session-manager';
import type { RealtimeCloseReason, RealtimeConnection, RealtimeConnectionState, RealtimeServerEvent } from './types';

/**
 * Só o pedaço do `WebSocket` padrão (browser/RN/Node ≥ 22) que este módulo usa — API de propriedades
 * (`onopen`/`onmessage`/...), não a de `EventEmitter` (`ws` cru). Qualquer coisa com esta forma serve: o
 * `WebSocket` global de verdade e um objeto fake de teste, os dois.
 */
export interface RealtimeSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: ((event: { readonly code: number; readonly reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type RealtimeSocketFactory = (url: string) => RealtimeSocketLike;

export interface RealtimeHttpOptions {
  /** Mesma base da API REST (http/https) — a URL do socket é derivada trocando o esquema (ws/wss). */
  readonly baseUrl: string;
  /** Só `getValidAccessToken` — esta conexão nunca lê/grava a sessão, nunca chama `refresh` sozinha. */
  readonly session: Pick<SessionManager, 'getValidAccessToken'>;
  /** Aceita `ws:` (texto claro). SÓ desenvolvimento — mesmo padrão de `AuthedHttpOptions`. */
  readonly allowInsecureHttp?: boolean;
  /** Padrão: `WebSocket` global. Testes injetam um fake. */
  readonly createSocket?: RealtimeSocketFactory;
  readonly clock?: () => number;
  /** Política de espera antes de cada tentativa de reconexão (§4.2). Último valor repete indefinidamente. */
  readonly backoffMs?: readonly number[];
  /** Sem NENHUM quadro do servidor (nem `ping`) por este tempo: a conexão é considerada morta (padrão 45 s — batimento de 20 s + 2 perdidos, §14). */
  readonly heartbeatTimeoutMs?: number;
  /** Prazo para o `auth.ok` chegar depois do `auth` (padrão 5 s, igual ao servidor). */
  readonly authAckTimeoutMs?: number;
}

const DEFAULT_BACKOFF_MS: readonly number[] = [500, 1000, 2000, 4000, 8000];
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000;
const DEFAULT_AUTH_ACK_TIMEOUT_MS = 5_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function isString(value: unknown): value is string {
  return typeof value === 'string';
}

/** `ServerFrame` cru (vem do fio, campos de tempo em epoch ms) → `RealtimeServerEvent` do contrato (ISO). `null` = quadro desconhecido/malformado: ignorado, nunca derruba a conexão. */
function parseServerFrame(raw: unknown): RealtimeServerEvent | null {
  if (!isRecord(raw)) return null;
  switch (raw['type']) {
    case 'auth.ok': {
      const { accountType, tokenExpiresAt, serverTime } = raw;
      if ((accountType !== 'passenger' && accountType !== 'driver') || !isString(tokenExpiresAt) || !isNumber(serverTime)) return null;
      return { type: 'auth.ok', accountType, tokenExpiresAt, serverTime: new Date(serverTime).toISOString() };
    }
    case 'trip.status': {
      const { tripId, seq, status, sentAt } = raw;
      if (!isString(tripId) || !isNumber(seq) || !isString(status) || !isNumber(sentAt)) return null;
      return { type: 'trip.status', tripId: tripId as TripId, seq, status: status as TripStatus, sentAt: new Date(sentAt).toISOString() };
    }
    case 'trip.location': {
      const { tripId, seq, point, at, sentAt, heading } = raw;
      if (!isString(tripId) || !isNumber(seq) || !isRecord(point) || !isNumber(point['latitude']) || !isNumber(point['longitude']) || !isString(at) || !isNumber(sentAt)) return null;
      if (heading !== undefined && !isNumber(heading)) return null;
      return {
        type: 'trip.location',
        tripId: tripId as TripId,
        seq,
        point: { latitude: point['latitude'], longitude: point['longitude'] },
        at,
        sentAt: new Date(sentAt).toISOString(),
        ...(heading !== undefined ? { heading } : {}),
      };
    }
    case 'offer.changed': {
      const { offerId, result } = raw;
      return isString(offerId) && isString(result) ? { type: 'offer.changed', offerId, result } : null;
    }
    case 'chat.changed': {
      const { tripId } = raw;
      return isString(tripId) ? { type: 'chat.changed', tripId: tripId as TripId } : null;
    }
    case 'resync':
      return { type: 'resync' };
    default:
      return null; // inclui `ping` (interno; nunca repassado — ver `handleFrame`)
  }
}

function closeReasonFromCode(code: number): RealtimeCloseReason {
  switch (code) {
    case 4401:
      return 'auth_invalid';
    case 4408:
      return 'auth_timeout';
    case 4409:
      return 'replaced';
    case 4429:
      return 'rate_limited';
    case 1012:
      return 'server_restart';
    default:
      return 'network';
  }
}

function wsUrlOf(baseUrl: string, allowInsecureHttp: boolean | undefined, factory: string): string {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new Error(`${factory}: baseUrl não é uma URL válida.`);
  }
  if (base.protocol === 'http:' || base.protocol === 'ws:') {
    if (allowInsecureHttp !== true) throw new Error(`${factory}: baseUrl deve ser https. http/ws só com allowInsecureHttp (apenas desenvolvimento).`);
  } else if (base.protocol !== 'https:' && base.protocol !== 'wss:') {
    throw new Error(`${factory}: baseUrl deve ser http(s).`);
  }
  const wsProtocol = base.protocol === 'https:' || base.protocol === 'wss:' ? 'wss:' : 'ws:';
  const origin = wsProtocol + '//' + base.host + base.pathname.replace(/\/+$/, '');
  return `${origin}/v1/realtime`;
}

function defaultSocketFactory(url: string): RealtimeSocketLike {
  const SocketCtor = (globalThis as { WebSocket?: new (url: string) => RealtimeSocketLike }).WebSocket;
  if (!SocketCtor) throw new Error('createRealtimeConnection: sem WebSocket global — injete createSocket.');
  return new SocketCtor(url);
}

/**
 * Uma conexão por app (§4.1). `connect()` liga a reconexão automática com espera crescente; `close()` é
 * definitivo (desliga a reconexão) — quem quer voltar chama `connect()` de novo, igual ao mock.
 */
export function createRealtimeConnection(options: RealtimeHttpOptions): RealtimeConnection<never> {
  const factory = options.createSocket ?? defaultSocketFactory;
  const clock = options.clock ?? Date.now;
  const backoff = options.backoffMs ?? DEFAULT_BACKOFF_MS;
  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;
  const authAckTimeoutMs = options.authAckTimeoutMs ?? DEFAULT_AUTH_ACK_TIMEOUT_MS;
  const url = wsUrlOf(options.baseUrl, options.allowInsecureHttp, 'createRealtimeConnection');

  let state: RealtimeConnectionState = 'idle';
  let socket: RealtimeSocketLike | null = null;
  let closedByClient = true; // só passa a false dentro de connect()
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  let authAckTimer: ReturnType<typeof setTimeout> | null = null;
  const desired = new Set<TripId>();
  const stateListeners = new Set<(state: RealtimeConnectionState, reason?: RealtimeCloseReason) => void>();
  const eventListeners = new Set<(event: RealtimeServerEvent) => void>();

  function setState(next: RealtimeConnectionState, reason?: RealtimeCloseReason): void {
    state = next;
    for (const listener of [...stateListeners]) listener(next, reason);
  }
  function emitEvent(event: RealtimeServerEvent): void {
    for (const listener of [...eventListeners]) listener(event);
  }
  function armHeartbeatWatchdog(): void {
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    heartbeatTimer = setTimeout(() => {
      // Sem NENHUM quadro (nem `ping`) por `heartbeatTimeoutMs`: trata como rede morta — fecha sem
      // código do servidor, o que `handleClose` lê como `network` e agenda reconexão.
      socket?.close();
    }, heartbeatTimeoutMs);
  }

  function clearAllTimers(): void {
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    if (authAckTimer) clearTimeout(authAckTimer);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    heartbeatTimer = null;
    authAckTimer = null;
    reconnectTimer = null;
  }

  function scheduleReconnect(): void {
    if (closedByClient) return;
    const delay = backoff[Math.min(attempt, backoff.length - 1)] ?? 0;
    attempt += 1;
    reconnectTimer = setTimeout(() => void openSocket(), delay);
  }

  function handleFrame(data: unknown): void {
    let parsed: unknown;
    try {
      parsed = typeof data === 'string' ? JSON.parse(data) : JSON.parse(String(data));
    } catch {
      return; // quadro ilegível isolado: ignora, não derruba a conexão
    }
    armHeartbeatWatchdog(); // QUALQUER quadro (inclusive `ping`) prova que a conexão está viva
    if (isRecord(parsed) && parsed['type'] === 'ping') return; // interno — nunca repassado (não existe em `RealtimeServerEvent`)
    const event = parseServerFrame(parsed);
    if (!event) return;
    if (event.type === 'auth.ok') {
      if (authAckTimer) clearTimeout(authAckTimer);
      authAckTimer = null;
      attempt = 0; // conexão de verdade estabelecida: a próxima queda recomeça a espera do zero
      setState('open');
      for (const tripId of desired) socket?.send(JSON.stringify({ type: 'subscribe', tripId })); // re-assina tudo que era desejado (reconexão)
    }
    emitEvent(event);
  }

  function handleClose(code: number): void {
    clearAllTimers();
    socket = null;
    if (closedByClient) {
      setState('closed', 'client');
      return;
    }
    setState('closed', closeReasonFromCode(code));
    scheduleReconnect();
  }

  async function openSocket(): Promise<void> {
    if (closedByClient || state === 'connecting' || state === 'open') return;
    setState('connecting');
    const tokenResult = await options.session.getValidAccessToken();
    if (closedByClient) return; // `close()` chamado enquanto esperávamos o token
    if (!tokenResult.ok) {
      setState('closed', 'auth_invalid');
      // `unauthorized` = sessão de verdade acabou (sem sessão, ou o refresh foi recusado DEFINITIVAMENTE,
      // ver `session-manager.ts`): não adianta tentar de novo até o app chamar `connect()` depois de um
      // login novo. Qualquer outro `kind` (network/unavailable/rate_limited) é FALHA TRANSITÓRIA do
      // próprio `getValidAccessToken` — vale reconectar com a mesma espera crescente de uma queda de
      // socket (nunca chamamos `refresh` por conta própria aqui: é sempre o `SessionManager` decidindo).
      if (tokenResult.error.kind !== 'unauthorized') scheduleReconnect();
      return;
    }
    let sock: RealtimeSocketLike;
    try {
      sock = factory(url);
    } catch {
      setState('closed', 'network');
      scheduleReconnect();
      return;
    }
    socket = sock;
    sock.onopen = () => {
      if (socket !== sock) return;
      sock.send(JSON.stringify({ type: 'auth', token: tokenResult.data }));
      authAckTimer = setTimeout(() => sock.close(), authAckTimeoutMs);
    };
    sock.onmessage = (ev) => {
      if (socket !== sock) return;
      handleFrame(ev.data);
    };
    sock.onclose = (ev) => {
      if (socket !== sock) return;
      handleClose(ev.code);
    };
    sock.onerror = () => undefined; // o `close` que segue faz a limpeza (mesmo padrão do servidor)
  }

  return {
    getState: () => state,
    onStateChange(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
    connect() {
      if (!closedByClient && (state === 'connecting' || state === 'open')) return;
      closedByClient = false;
      attempt = 0;
      void openSocket();
    },
    subscribeTrip(tripId) {
      desired.add(tripId);
      if (state === 'open') socket?.send(JSON.stringify({ type: 'subscribe', tripId }));
    },
    unsubscribeTrip(tripId) {
      desired.delete(tripId);
      if (state === 'open') socket?.send(JSON.stringify({ type: 'unsubscribe', tripId }));
    },
    close() {
      closedByClient = true;
      clearAllTimers();
      desired.clear();
      socket?.close();
      socket = null;
      setState('closed', 'client');
    },
  };
}
