/**
 * `GET /v1/realtime` (M5, fatia C6 — `docs/plano-m5.md` §4.2/§4.3). Monta o barramento de `NOTIFY`
 * PRÓPRIO (conexão dedicada, `jobs/event-bus.ts`) e o endpoint de WebSocket; fecha os dois no `onClose`
 * do app. Zero dependência de `trips/**`/`dispatch/**` fora de LEITURA (`getTripById`, já existente):
 * esta fatia nunca escreve estado de corrida, só projeta o que `trip_events`/`trip_location_points` já
 * gravaram, via `NOTIFY` (0032) — ver o handoff para o trecho exato de registro em `app.ts`.
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { env } from '../env.js';
import { authConfigProblems, loadAuthConfig, type AuthConfig } from '../lib/auth-config.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { rateLimitKey } from '../lib/ip-bucket.js';
import { createPostgresEventBus, type EventBus } from '../jobs/event-bus.js';
import { isSessionLive } from '../repositories/identity-repository.js';
import { offerResult } from '../dispatch/offer-service.js';
import { findOfferById } from '../dispatch/repository.js';
import { getTripById } from '../trips/repository.js';
import { authenticateRealtimeToken } from './auth.js';
import { Connection, type SocketLike } from './connection.js';
import { ConnectionRegistry } from './connection-registry.js';
import { parseClientFrame } from './frame-parsing.js';
import { getLatestTripLocation } from './location-query.js';
import { FrameRateLimiter } from './rate-limiter.js';
import {
  AUTH_FRAME_TIMEOUT_MS,
  CLOSE_CODES,
  HEARTBEAT_INTERVAL_MS,
  LOCATION_THROTTLE_MS,
  LOCATION_VISIBLE_STATUSES,
  MAX_FRAMES_PER_SECOND,
  SESSION_RECHECK_INTERVAL_MS,
} from './types.js';
import { isTripVisibleTo } from './visibility.js';

export interface RealtimeRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyInstance['log'];
  /**
   * Só os testes: o `EventBus` já pronto (dedicado, LISTEN). Omitido = cria um próprio com
   * `env.DATABASE_URL` e o fecha no `onClose` do app (mesmo padrão de `runWorker`, `jobs/runner.ts`).
   */
  readonly eventBus?: EventBus;
  /**
   * Só os testes: os prazos do protocolo (§4.2) são constantes fixas (`types.ts`) em produção — esperar
   * 5 s de timeout de `auth` ou 60 s de reconferência de sessão em teste de verdade é inviável. Omitido
   * = os valores do protocolo.
   */
  readonly timings?: {
    readonly authFrameTimeoutMs?: number;
    readonly heartbeatIntervalMs?: number;
    readonly locationThrottleMs?: number;
    readonly sessionRecheckIntervalMs?: number;
    readonly maxFramesPerSecond?: number;
  };
}

function logError(log: FastifyInstance['log'], event: string, err: unknown): void {
  log.error({ event, ...describeErrorForLog(err) });
}

export function registerRealtimeRoute(app: FastifyInstance, setup: RealtimeRouteSetup): void {
  const routeRateLimit = { config: { rateLimit: { max: env.REALTIME_ROUTES_RATE_LIMIT_MAX, timeWindow: '1 minute', keyGenerator: rateLimitKey } } };

  const loadedAuthConfig = loadAuthConfig();
  if (!loadedAuthConfig) {
    app.log.error({ event: 'realtime_route_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    app.get('/v1/realtime', routeRateLimit, async (_request, reply) => {
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: 'Tempo real indisponível.' } };
    });
    return;
  }
  // Religado a uma NOVA constante (nunca nula): `function` aninhada hoisteia, e o TypeScript não
  // confia na narração de `authConfig` por `if (!authConfig) return` através de uma closure hoisted —
  // só através de uma ligação cujo TIPO já nasceu não-nulo (achado ao compilar, não suposição).
  const authConfig: AuthConfig = loadedAuthConfig;

  const authFrameTimeoutMs = setup.timings?.authFrameTimeoutMs ?? AUTH_FRAME_TIMEOUT_MS;
  const heartbeatIntervalMs = setup.timings?.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
  const locationThrottleMs = setup.timings?.locationThrottleMs ?? LOCATION_THROTTLE_MS;
  const sessionRecheckIntervalMs = setup.timings?.sessionRecheckIntervalMs ?? SESSION_RECHECK_INTERVAL_MS;
  const maxFramesPerSecond = setup.timings?.maxFramesPerSecond ?? MAX_FRAMES_PER_SECOND;

  const pool = setup.pool;
  const registry = new ConnectionRegistry<Connection>();
  const eventBus = setup.eventBus ?? createPostgresEventBus(env.DATABASE_URL);
  const ownsEventBus = !setup.eventBus;

  // ---------- NOTIFY (0032) → quadro no socket ----------

  async function onTripEvent(tripId: string): Promise<void> {
    const interested = [...registry.all()].filter((conn) => conn.subscriptions.has(tripId));
    if (interested.length === 0) return;
    const trip = await getTripById(pool, tripId);
    const sentAt = Date.now();
    for (const conn of interested) {
      if (!isTripVisibleTo(trip, conn.accountType, conn.accountId)) {
        // Regra R1 (visibility.ts): o motorista que devolveu a corrida (driver_id limpo) PARA de
        // receber — sem aviso, sem fechar a conexão, só sai da lista de quem recebe este trip_id.
        conn.subscriptions.delete(tripId);
        continue;
      }
      conn.sendFrame({ type: 'trip.status', tripId, seq: trip!.stateSeq, status: trip!.status, sentAt });
    }
  }

  async function sendLatestLocation(conn: Connection, tripId: string): Promise<void> {
    if (conn.closed || !conn.subscriptions.has(tripId)) return;
    const [trip, point] = await Promise.all([getTripById(pool, tripId), getLatestTripLocation(pool, tripId)]);
    if (!isTripVisibleTo(trip, conn.accountType, conn.accountId)) {
      conn.subscriptions.delete(tripId);
      return;
    }
    if (!point || !LOCATION_VISIBLE_STATUSES.has(trip!.status)) return; // ainda inscrito; só não é hora de mostrar posição
    conn.sendFrame({
      type: 'trip.location',
      tripId,
      seq: trip!.stateSeq,
      point: { latitude: point.lat, longitude: point.lng },
      ...(point.heading !== null ? { heading: point.heading } : {}),
      at: point.at.toISOString(),
      sentAt: Date.now(),
    });
  }

  /** Teto de §4.2/§5 ("no máximo 1 a cada 2 s por corrida"): coalesce vários `NOTIFY` na mesma janela num envio só, com o ponto mais fresco na hora de enviar (nunca o da notificação que abriu a janela). */
  function scheduleLocation(conn: Connection, tripId: string): void {
    const sub = conn.subscriptions.get(tripId);
    if (!sub) return;
    const now = Date.now();
    const elapsed = now - sub.lastLocationSentAtMs;
    if (elapsed >= locationThrottleMs) {
      sub.lastLocationSentAtMs = now;
      void sendLatestLocation(conn, tripId).catch((err) => logError(setup.log, 'realtime_location_send_error', err));
      return;
    }
    if (sub.pendingLocationTimer) return; // já tem um envio final agendado para esta corrida
    sub.pendingLocationTimer = setTimeout(() => {
      sub.pendingLocationTimer = null;
      sub.lastLocationSentAtMs = Date.now();
      void sendLatestLocation(conn, tripId).catch((err) => logError(setup.log, 'realtime_location_send_error', err));
    }, locationThrottleMs - elapsed);
  }

  function onTripLocation(tripId: string): void {
    for (const conn of registry.all()) {
      if (conn.accountType !== 'passenger') continue; // §5: motorista nunca recebe posição (nem a própria)
      if (conn.subscriptions.has(tripId)) scheduleLocation(conn, tripId);
    }
  }

  /** Oferta nova ou encerrada (0066): avisa o motorista dela na hora, em vez de esperar o app perguntar. */
  async function onDriverOffer(offerId: string): Promise<void> {
    const offer = await findOfferById(pool, offerId);
    if (!offer) return;
    for (const conn of registry.of(offer.driverId)) conn.sendFrame({ type: 'offer.changed', offerId, result: offerResult(offer) });
  }

  /** Conversa da corrida (0067): avisa os dois lados, inscritos ou não (o app pode estar em outra tela). */
  async function onTripMessage(tripId: string): Promise<void> {
    const trip = await getTripById(pool, tripId);
    for (const accountId of [trip?.passengerId, trip?.driverId]) {
      if (accountId) for (const conn of registry.of(accountId)) conn.sendFrame({ type: 'chat.changed', tripId });
    }
  }

  function broadcastResync(): void {
    // "ao reconectar" (§4.2) é a ESCUTA do servidor, não o socket do app — qualquer conexão viva pode
    // ter perdido avisos durante a queda, inscrita ou não: manda para todas, o adaptador decide o que
    // ressincronizar.
    for (const conn of registry.all()) conn.sendFrame({ type: 'resync' });
  }

  const unsubscribeTripEvent = eventBus.subscribe('trip_event', (tripId) => {
    void onTripEvent(tripId).catch((err) => logError(setup.log, 'realtime_trip_event_error', err));
  });
  const unsubscribeTripLocation = eventBus.subscribe('trip_location', (tripId) => onTripLocation(tripId));
  const unsubscribeRevoked = eventBus.subscribe('account_revoked', (accountId) => {
    registry.closeAccount(accountId, CLOSE_CODES.UNAUTHORIZED, 'sessão revogada');
  });
  const unsubscribeDriverOffer = eventBus.subscribe('driver_offer', (offerId) => {
    void onDriverOffer(offerId).catch((err) => logError(setup.log, 'realtime_driver_offer_error', err));
  });
  const unsubscribeTripMessage = eventBus.subscribe('trip_message', (tripId) => {
    void onTripMessage(tripId).catch((err) => logError(setup.log, 'realtime_trip_message_error', err));
  });
  const unsubscribeReconnect = eventBus.onReconnect(broadcastResync);

  app.addHook('onClose', async () => {
    unsubscribeTripEvent();
    unsubscribeTripLocation();
    unsubscribeRevoked();
    unsubscribeDriverOffer();
    unsubscribeTripMessage();
    unsubscribeReconnect();
    for (const conn of registry.all()) conn.close(CLOSE_CODES.SERVER_RESTART, 'servidor reiniciando');
    if (ownsEventBus) await eventBus.close();
  });

  // ---------- quadro do cliente → ação ----------

  async function handleAuth(conn: Connection, token: string): Promise<void> {
    const result = await authenticateRealtimeToken(pool, authConfig, token);
    if (!result) {
      conn.close(CLOSE_CODES.UNAUTHORIZED, 'token inválido ou sessão revogada');
      return;
    }
    if (conn.isAuthenticated && conn.accountId !== result.accountId) {
      // Reautenticação com OUTRA conta não existe no protocolo (o app renova o MESMO login) — defensivo.
      conn.close(CLOSE_CODES.UNAUTHORIZED, 'reautenticação com outra conta');
      return;
    }
    const isFirstAuth = !conn.isAuthenticated;
    conn.accountId = result.accountId;
    conn.familyId = result.familyId;
    conn.accountType = result.accountType;
    conn.tokenExpiresAtMs = result.tokenExpiresAtMs;

    if (isFirstAuth) {
      if (conn.authTimeoutTimer) {
        clearTimeout(conn.authTimeoutTimer);
        conn.authTimeoutTimer = null;
      }
      // "substituído por conexão mais nova da MESMA conta" (§4.2, 4409) — a antiga fecha aqui.
      registry.replace(result.accountId, conn, CLOSE_CODES.REPLACED, 'substituído por conexão mais nova da mesma conta');
      conn.heartbeatTimer = setInterval(() => conn.sendFrame({ type: 'ping', serverTime: Date.now() }), heartbeatIntervalMs);
      conn.sessionRecheckTimer = setInterval(() => {
        void (async () => {
          if (conn.closed || !conn.familyId || !conn.accountId) return;
          if (!(await isSessionLive(pool, conn.familyId, conn.accountId))) {
            conn.close(CLOSE_CODES.UNAUTHORIZED, 'sessão revogada (reconferência periódica)');
          }
        })().catch((err) => logError(setup.log, 'realtime_session_recheck_error', err));
      }, sessionRecheckIntervalMs);
    }
    if (conn.tokenExpiryTimer) clearTimeout(conn.tokenExpiryTimer);
    conn.tokenExpiryTimer = setTimeout(
      () => conn.close(CLOSE_CODES.UNAUTHORIZED, 'token vencido sem reautenticação'),
      Math.max(0, result.tokenExpiresAtMs - Date.now()),
    );
    conn.sendFrame({
      type: 'auth.ok',
      accountType: result.accountType,
      tokenExpiresAt: new Date(result.tokenExpiresAtMs).toISOString(),
      serverTime: Date.now(),
    });
  }

  async function handleSubscribe(conn: Connection, tripId: string): Promise<void> {
    if (conn.subscriptions.has(tripId)) return;
    const trip = await getTripById(pool, tripId);
    // "corrida não visível: não entrega nada e não diz por quê" (§4.2) — nem confirma nem nega a assinatura.
    if (!isTripVisibleTo(trip, conn.accountType, conn.accountId)) return;
    conn.subscriptions.set(tripId, { lastLocationSentAtMs: 0, pendingLocationTimer: null });
  }

  function handleUnsubscribe(conn: Connection, tripId: string): void {
    const sub = conn.subscriptions.get(tripId);
    if (sub?.pendingLocationTimer) clearTimeout(sub.pendingLocationTimer);
    conn.subscriptions.delete(tripId);
  }

  async function handleMessage(conn: Connection, raw: unknown): Promise<void> {
    if (!conn.rateLimiter.allow()) {
      conn.close(CLOSE_CODES.RATE_LIMITED, `mais de ${maxFramesPerSecond} quadros por segundo`);
      return;
    }
    const frame = parseClientFrame(raw);
    if (!frame) return; // quadro malformado isolado: ignora (não é motivo para fechar a conexão)
    if (frame.type === 'auth') {
      await handleAuth(conn, frame.token);
      return;
    }
    if (!conn.isAuthenticated) return; // protocolo exige `auth` primeiro; silencioso até lá
    if (frame.type === 'subscribe') {
      await handleSubscribe(conn, frame.tripId);
    } else {
      handleUnsubscribe(conn, frame.tripId);
    }
  }

  app.get('/v1/realtime', { websocket: true, ...routeRateLimit }, (socket: SocketLike) => {
    const conn = new Connection(socket, new FrameRateLimiter(maxFramesPerSecond));
    conn.authTimeoutTimer = setTimeout(() => conn.close(CLOSE_CODES.AUTH_TIMEOUT, 'sem auth a tempo'), authFrameTimeoutMs);

    socket.on('message', (raw: Buffer) => {
      void handleMessage(conn, raw).catch((err) => logError(setup.log, 'realtime_message_error', err));
    });
    socket.on('close', () => {
      conn.closed = true;
      conn.clearTimers();
      if (conn.accountId) registry.remove(conn.accountId, conn);
    });
    // `@fastify/websocket` já liga um `error` próprio (fecha a conexão); este é só para nunca sobrar
    // um `error` sem nenhum listener (o `close` que segue faz a limpeza de verdade).
    socket.on('error', () => undefined);
  });
}
