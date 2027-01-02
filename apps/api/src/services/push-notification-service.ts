/**
 * Push remoto (M5, fatia C13 — docs/plano-m5.md §12; decisão M5-3, docs/decisoes-do-dono.md). Android mata
 * o app pouco depois de sair da tela (provado hoje, 30/12/2026) — sem isto, oferta e mudança de fase só
 * chegam com o processo vivo (socket, §4.2). Best-effort de propósito, mesmo espírito do e-mail
 * (`lib/background-tasks.ts`): as cinco funções `notify*` exportadas NUNCA lançam e NUNCA são `await`adas
 * pelo chamador — cada uma já embrulha o próprio envio em `runInBackground`. "Falha de push nunca atrasa
 * nem derruba a corrida" (aceite do C13) é garantido NESTE arquivo, não em quem chama.
 *
 * FCM HTTP v1 (`https://fcm.googleapis.com/v1/projects/{id}/messages:send`), autenticado por OAuth2 da
 * CONTA DE SERVIÇO (RS256, `node:crypto`, sem dependência nova) — nunca a legada Server Key. Sem
 * `FCM_SERVICE_ACCOUNT_JSON` (`lib/push-config.ts`), toda função aqui é um no-op silencioso.
 *
 * Conteúdo do push: sem endereço nem código de embarque. Os dois avisos do passageiro sobre o motorista levam nome, carro,
 * placa e foto (pedido do dono, 01/01/2027): é por eles que a pessoa confere quem chegou, mesmo com o app fechado.
 *
 * Idempotência: cada chamador só invoca a função certa no PRÓPRIO ponto da transição de estado (uma vez
 * por mudança real) — não há deduplicação aqui dentro; é a mesma garantia que já impede e-mail duplicado em
 * `relation-service.ts` (chamar só quando a escrita foi a PRIMEIRA a fazer a mudança, não num replay).
 */
import { createSign } from 'node:crypto';
import { pool } from '../db.js';
import { runInBackground, withTimeout } from '../lib/background-tasks.js';
import { loadPushConfig, type PushConfig } from '../lib/push-config.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { driverPhotoUrl } from '../lib/driver-photo-url.js';
import { firstNameOf } from '../trips/mapping.js';
import { findDriverSummaryForTripVehicle, getTripById } from '../trips/repository.js';
import { deletePushDeviceTokenByValue, findPushTokensForAccount } from '../repositories/push-device-repository.js';

export interface PushLog {
  warn(obj: Record<string, unknown>): void;
}

const consoleLog: PushLog = { warn: (obj) => console.warn(`[push] ${JSON.stringify(obj)}`) };

const OAUTH_TIMEOUT_MS = 5_000;
const SEND_TIMEOUT_MS = 5_000;
const OAUTH_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';

/** Injetáveis só para teste (FCM/Google falsos, banco falso) — em produção usam o padrão. */
export interface PushSendDeps {
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  /** Chamado quando o FCM diz "token não registrado" — padrão: apaga de verdade (`push_device_tokens`). */
  readonly deleteInvalidToken?: (pushToken: string) => Promise<void>;
}

function base64url(input: string | Buffer): string {
  return (typeof input === 'string' ? Buffer.from(input, 'utf8') : input).toString('base64url');
}

/** JWT assinado (RS256) que prova ser a conta de serviço — trocado por um token de acesso em `getAccessToken`. */
function signServiceAccountJwt(config: PushConfig, nowSeconds: number): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: config.clientEmail,
      scope: OAUTH_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signingInput = `${header}.${claims}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(config.privateKey);
  return `${signingInput}.${base64url(signature)}`;
}

interface CachedToken {
  readonly token: string;
  readonly expiresAtMs: number;
}
let accessTokenCache: CachedToken | null = null;
/**
 * Promessa EM VOO (mesmo padrão do voo único de refresh da identidade, `session-manager.ts`): um lote
 * manda `Promise.all` sobre vários tokens (`sendToTokens`, abaixo) e cada chamada confere o cache ANTES de
 * qualquer uma terminar de buscar — sem isto, N tokens no mesmo lote pediam OAuth N vezes.
 */
let accessTokenInFlight: Promise<string> | null = null;

/** Só para teste: o token de uma conta de serviço falsa não deve sobreviver para o próximo teste. */
export function resetPushAccessTokenCacheForTest(): void {
  accessTokenCache = null;
  accessTokenInFlight = null;
}

async function fetchAccessToken(config: PushConfig, deps: PushSendDeps, nowMs: number): Promise<string> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const assertion = signServiceAccountJwt(config, Math.floor(nowMs / 1000));
  const response = await withTimeout(
    fetchImpl(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    }),
    OAUTH_TIMEOUT_MS,
  );
  if (!response.ok) throw Object.assign(new Error('fcm_oauth_failed'), { code: `oauth_${response.status}` });
  const data = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw Object.assign(new Error('fcm_oauth_no_token'), { code: 'oauth_no_token' });
  accessTokenCache = { token: data.access_token, expiresAtMs: nowMs + (data.expires_in ?? 3600) * 1000 };
  return accessTokenCache.token;
}

async function getAccessToken(config: PushConfig, deps: PushSendDeps): Promise<string> {
  const now = deps.now ?? Date.now;
  const nowMs = now();
  if (accessTokenCache && accessTokenCache.expiresAtMs - 60_000 > nowMs) return accessTokenCache.token;
  if (accessTokenInFlight) return accessTokenInFlight;

  const flight = fetchAccessToken(config, deps, nowMs).finally(() => {
    if (accessTokenInFlight === flight) accessTokenInFlight = null;
  });
  accessTokenInFlight = flight;
  return flight;
}

export type PushPriority = 'high' | 'normal';

export interface PushPayload {
  /** Canal do Android no app (aceite do C13: `corrida-nova`, `corrida-aceita`, `motorista-chegou`, `corrida`). */
  readonly channelId: string;
  /**
   * Etiqueta do aviso na barra: igual ao `identifier` do aviso LOCAL do app. Com o app atrás e ainda vivo chegam os dois,
   * e a mesma etiqueta faz um substituir o outro em vez de aparecer em dobro.
   */
  readonly tag: string;
  readonly title: string;
  readonly body: string;
  /** Endereço da imagem; o próprio Android baixa (até 1 MB) e, se falhar, mostra o aviso sem ela. */
  readonly imageUrl?: string;
  /** SEM endereço, nome ou código (aceite) — só o tipo do evento e ids. */
  readonly data: Readonly<Record<string, string>>;
  readonly priority: PushPriority;
  readonly ttlSeconds: number;
}

type SendOutcome = 'ok' | 'invalid_token' | 'error';

async function sendToToken(config: PushConfig, token: string, payload: PushPayload, deps: PushSendDeps): Promise<SendOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const accessToken = await getAccessToken(config, deps);
  const body = JSON.stringify({
    message: {
      token,
      android: {
        priority: payload.priority === 'high' ? 'high' : 'normal',
        ttl: `${Math.max(0, Math.round(payload.ttlSeconds))}s`,
        notification: { channel_id: payload.channelId, tag: payload.tag, title: payload.title, body: payload.body, ...(payload.imageUrl ? { image: payload.imageUrl } : {}) },
      },
      data: payload.data,
    },
  });
  const response = await withTimeout(
    fetchImpl(`https://fcm.googleapis.com/v1/projects/${config.projectId}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body,
    }),
    SEND_TIMEOUT_MS,
  );
  if (response.ok) return 'ok';
  if (response.status === 400 || response.status === 404) {
    // Vocabulário do FCM HTTP v1 para "este token não serve mais" — UNREGISTERED (desinstalou/trocou de
    // conta no Firebase) e o 404 cru do endpoint; INVALID_ARGUMENT cobre token mal formado.
    const problem = (await response.json().catch(() => null)) as { error?: { status?: string } } | null;
    const status = problem?.error?.status;
    if (response.status === 404 || status === 'UNREGISTERED' || status === 'INVALID_ARGUMENT' || status === 'NOT_FOUND') {
      return 'invalid_token';
    }
  }
  return 'error';
}

/**
 * O ENVIO em si, dada a lista de tokens já lida do banco — separado de `sendPushToAccount` (abaixo) para
 * ser testável com FCM/OAuth FALSOS (`deps.fetchImpl`) sem precisar de um Postgres de verdade: é esta
 * função que o teste `push-notification-service.test.ts` exercita. Nunca lança — qualquer falha (FCM fora
 * do ar, timeout) vira, no máximo, um `log.warn`. Token "não registrado" é apagado na hora (não espera o
 * próximo login) — é o terceiro gatilho de limpeza do aceite ("token inválido").
 */
export async function sendToTokens(
  config: PushConfig,
  tokens: readonly { readonly platform: string; readonly pushToken: string }[],
  payload: PushPayload,
  log: PushLog = consoleLog,
  deps: PushSendDeps = {},
): Promise<void> {
  await Promise.all(
    tokens.map(async (row) => {
      try {
        const outcome = await sendToToken(config, row.pushToken, payload, deps);
        if (outcome === 'invalid_token') await (deps.deleteInvalidToken ?? ((token: string) => deletePushDeviceTokenByValue(pool, token)))(row.pushToken);
        else if (outcome === 'error') log.warn({ event: 'push_send_failed', channel: payload.channelId, platform: row.platform });
        // NUNCA logar `row.pushToken` nem o corpo da resposta do FCM (pode conter o token de volta).
      } catch (err) {
        log.warn({ event: 'push_send_failed_internal', channel: payload.channelId, platform: row.platform, ...describeErrorForLog(err) });
      }
    }),
  );
}

/** Envia a TODOS os aparelhos vivos da conta (lê o banco, depois `sendToTokens`). Nunca lança. */
export async function sendPushToAccount(accountId: string, payload: PushPayload, log: PushLog = consoleLog, deps: PushSendDeps = {}): Promise<void> {
  const { config } = loadPushConfig();
  if (!config) return; // desligado em silêncio (lib/push-config.ts já logou o motivo uma vez)

  let tokens;
  try {
    tokens = await findPushTokensForAccount(pool, accountId);
  } catch (err) {
    log.warn({ event: 'push_token_lookup_failed', channel: payload.channelId, ...describeErrorForLog(err) });
    return;
  }
  if (tokens.length === 0) return;
  await sendToTokens(config, tokens, payload, log, deps);
}

function fireAndForget(accountId: string, payload: PushPayload | (() => Promise<PushPayload>), log: PushLog | undefined, kind: string): void {
  const effectiveLog = log ?? consoleLog;
  runInBackground(
    async () => sendPushToAccount(accountId, typeof payload === 'function' ? await payload() : payload, effectiveLog),
    (err) => effectiveLog.warn({ event: 'push_notify_failed_internal', kind, ...describeErrorForLog(err) }),
  );
}

// ==================================================================== motorista (aceite: 2 eventos)

/** "Corrida nova" — prioridade ALTA, validade igual à da oferta (expira junto, nunca depois). */
export function notifyDriverNewOffer(driverId: string, offerId: string, offerTtlSeconds: number, log?: PushLog): void {
  fireAndForget(
    driverId,
    {
      channelId: 'corrida-nova',
      tag: 'corrida-nova',
      title: 'Nova corrida disponível',
      body: 'Toque para ver os detalhes.',
      data: { type: 'ride_new_offer', offerId },
      priority: 'high',
      ttlSeconds: offerTtlSeconds,
    },
    log,
    'ride_new_offer',
  );
}

/** Passageiro cancelou (ou a corrida terminou) enquanto este motorista estava atribuído. */
export function notifyDriverRideCancelled(driverId: string, tripId: string, log?: PushLog): void {
  fireAndForget(
    driverId,
    {
      channelId: 'corrida-cancelada',
      tag: 'corrida-cancelada',
      title: 'Corrida cancelada',
      body: 'O passageiro cancelou esta corrida.',
      data: { type: 'ride_cancelled', tripId },
      priority: 'high',
      ttlSeconds: 60,
    },
    log,
    'ride_cancelled_for_driver',
  );
}

// ==================================================================== passageiro (aceite: 3 eventos)

/** Nome, carro, placa e foto do motorista da corrida. Falhou a consulta, o aviso sai sem eles: perder o aviso é pior. */
export async function withDriver(payload: PushPayload, tripId: string, bodyOf: (driver: { readonly name: string; readonly car: string; readonly plate: string }) => string): Promise<PushPayload> {
  try {
    const trip = await getTripById(pool, tripId);
    const driver = trip?.driverId && trip.vehicleId ? await findDriverSummaryForTripVehicle(pool, trip.driverId, trip.vehicleId) : null;
    if (!driver) return payload;
    const imageUrl = driverPhotoUrl(driver.photo_document_id);
    const body = bodyOf({ name: firstNameOf(driver.full_name), car: `${driver.model} ${driver.color.toLowerCase()}`, plate: driver.plate });
    return { ...payload, body, ...(imageUrl ? { imageUrl } : {}) };
  } catch {
    return payload;
  }
}

export function notifyPassengerRideAccepted(passengerId: string, tripId: string, log?: PushLog): void {
  fireAndForget(
    passengerId,
    () => withDriver({
      channelId: 'corrida-aceita',
      tag: 'corrida-atual',
      title: 'Motorista a caminho',
      body: 'Seu motorista aceitou a corrida.',
      data: { type: 'ride_accepted', tripId },
      priority: 'high',
      ttlSeconds: 120,
    }, tripId, ({ name, car, plate }) => `${name} vem de ${car}, placa ${plate}.`),
    log,
    'ride_accepted',
  );
}

export function notifyPassengerDriverArrived(passengerId: string, tripId: string, log?: PushLog): void {
  fireAndForget(
    passengerId,
    () => withDriver({
      channelId: 'motorista-chegou',
      tag: 'corrida-atual',
      title: 'Seu motorista chegou',
      body: 'Seu motorista espera no ponto de embarque.',
      data: { type: 'driver_arrived', tripId },
      priority: 'high',
      ttlSeconds: 120,
    }, tripId, ({ name, car, plate }) => `Confira a foto e a placa ${plate}. ${name} espera com ${car}.`),
    log,
    'driver_arrived',
  );
}

/** `reason`: `'cancelled'` (motorista ou admin cancelou) ou `'no_driver_found'` (busca esgotou sem candidato). */
export function notifyPassengerRideEnded(passengerId: string, tripId: string, reason: 'cancelled' | 'no_driver_found', log?: PushLog): void {
  fireAndForget(
    passengerId,
    {
      channelId: 'corrida',
      tag: 'corrida-atual',
      title: reason === 'no_driver_found' ? 'Nenhum motorista disponível' : 'Corrida cancelada',
      body: reason === 'no_driver_found' ? 'Não encontramos um motorista desta vez. Tente de novo.' : 'Sua corrida foi cancelada.',
      data: { type: 'ride_ended', tripId, reason },
      priority: 'high',
      ttlSeconds: 120,
    },
    log,
    'ride_ended_for_passenger',
  );
}

// ==================================================================== conversa da corrida

/**
 * Mensagem nova, para quem NÃO escreveu. O texto aparece no aviso, como em qualquer conversa, mas só no corpo: `data` leva
 * só a corrida e a mensagem. Uma etiqueta POR MENSAGEM: cada uma aparece e toca (pedido do dono, 01/01/2027).
 */
export function notifyTripMessage(recipientId: string, senderRole: 'passenger' | 'driver', tripId: string, messageId: string, text: string, log?: PushLog): void {
  const shown = [...text.replace(/\s+/g, ' ')];
  fireAndForget(
    recipientId,
    {
      channelId: 'mensagem',
      tag: `conversa-${messageId}`,
      title: senderRole === 'driver' ? 'Mensagem do motorista' : 'Mensagem do passageiro',
      body: shown.length > 140 ? `${shown.slice(0, 139).join('')}…` : shown.join(''),
      data: { type: 'trip_message', tripId, messageId },
      priority: 'high',
      ttlSeconds: 300,
    },
    log,
    'trip_message',
  );
}
