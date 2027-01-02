/**
 * Cliente ÚNICO de registro de PUSH REMOTO deste app (M5, fatia C13) — porta `DevicePushPort`
 * (`@vuumbora/api-client/devices`), compartilhada pelo passageiro e pelo motorista (o conteúdo do push é
 * decisão só do servidor, `apps/api/src/services/push-notification-service.ts`).
 *
 * Mock/http decidido pelo MESMO modo já resolvido pela identidade (`identity.mode`), sem precisar de uma
 * troca de módulo própria: ao contrário do mock da corrida (`ride/mode.mock.ts`, com simulador e timers,
 * grande o bastante para exigir sumir do bundle de produção), o mock daqui (`createMockDevicePushPort`)
 * é só um registro em memória — trivial, sem nada sensível, inofensivo mesmo se sobrasse no bundle.
 *
 * Decide SOZINHO quando falar com o servidor — nenhuma tela chama a porta direto:
 *  - registra quando a sessão fica `signed_in` (login OU restauração da sessão ao abrir o app —
 *    `identity.session` não distingue as duas, e não precisa: o efeito é o mesmo);
 *  - ao voltar para a frente, se ainda não conseguiu: a permissão só é pedida DEPOIS do login (e a própria
 *    pergunta do Android tira o app da frente e devolve), então no primeiro uso é aqui que ele registra;
 *  - registra de novo quando o SO entrega um token NOVO (`addPushTokenListener`, rotação do Firebase),
 *    se a sessão está aberta;
 *  - `bestEffortUnregisterPushBeforeSignOut()`: chamado pelo `SessionProvider` ANTES do `identity.logout()`
 *    (exigência da revisão de segurança — nunca deixar o token de quem saiu registrado no servidor). Prazo
 *    curto e nunca lança: rede ruim não pode atrasar a saída (mesmo espírito de
 *    `bestEffortGoOfflineBeforeSignOut`, `ride/driverRideClient.ts`).
 *  - toque no aviso (local ou remoto) abre a oferta ou a corrida atuais (`pushTapRoute.ts`).
 *
 * NUNCA pede permissão (só lê o que `prepareOfferNotifications` já conseguiu); sem permissão concedida,
 * no web, ou sem `EXPO_PUBLIC_API_URL`/Firebase configurados, tudo aqui vira no-op silencioso. O TOKEN
 * NUNCA é logado.
 */
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import {
  createDevicePushHttpAdapter,
  createMockDevicePushPort,
  type DevicePushPlatform,
  type DevicePushPort,
} from '@vuumbora/api-client/devices';
import { identity } from '../identity/identityClient';
import { getActiveTripId } from '../ride/activeRideStore';
import { getPendingOffer } from '../ride/driverRideClient';
import { clearOfferNotification } from '../ride/offerNotifier';
import { openRideChat } from '../ride/rideChat';
import { isChatNotification } from './chatNotifier';
import { devicePushPlatformOf } from './devicePushPlatform';
import { driverPushTapRoute } from './pushTapRoute';

/** Mesmo prazo de espírito do `SIGN_OUT_OFFLINE_DEADLINE_MS` do motorista: sair nunca espera a rede. */
const SIGN_OUT_UNREGISTER_DEADLINE_MS = 1_500;

function requiredApiBaseUrl(): string {
  const url = process.env['EXPO_PUBLIC_API_URL'];
  if (typeof url !== 'string' || url.length === 0) {
    throw new Error('devicePushClient: EXPO_PUBLIC_API_URL não está definida (ver apps/driver/.env.example).');
  }
  return url;
}

function requiredAppVersion(): string {
  const version = Constants.expoConfig?.version;
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('devicePushClient: expoConfig.version ausente — defina "version" em apps/driver/app.config.ts.');
  }
  return version;
}

function createDevicePort(): DevicePushPort {
  if (identity.mode === 'mock') return createMockDevicePushPort().port;
  return createDevicePushHttpAdapter({
    baseUrl: requiredApiBaseUrl(),
    appVersion: requiredAppVersion(),
    session: identity.session,
    allowInsecureHttp: __DEV__,
  });
}

const port: DevicePushPort = createDevicePort();

/** O token hoje registrado no servidor por este processo — `null` se nunca registrou ou já foi apagado. */
let registeredToken: string | null = null;
/** O servidor confirmou o registro desta sessão. Falso faz a volta ao app tentar de novo. */
let confirmed = false;

async function registerToken(platform: DevicePushPlatform, token: string): Promise<void> {
  if (identity.session.getState().status !== 'signed_in') return;
  const permission = await Notifications.getPermissionsAsync().catch(() => null);
  if (permission?.granted !== true) return; // nunca pede: só registra o que já foi concedido
  registeredToken = token;
  // Melhor esforço: nenhuma tela espera por isto, e a volta ao app tenta de novo.
  confirmed = await port.registerToken({ token, platform }).then(
    (result) => result.ok,
    () => false,
  );
}

async function registerCurrentDeviceToken(): Promise<void> {
  const platform = devicePushPlatformOf(Platform.OS);
  if (!platform) return; // web/outros: sem token nativo de push
  const native = await Notifications.getDevicePushTokenAsync().catch(() => null);
  const token = native && typeof native.data === 'string' ? native.data : null;
  if (!token) return;
  await registerToken(platform, token);
}

/** ANTES do `identity.logout()` — ver JSDoc do arquivo. Nunca lança, nunca atrasa a saída. */
export async function bestEffortUnregisterPushBeforeSignOut(): Promise<void> {
  const token = registeredToken;
  confirmed = false;
  if (!token) return;
  registeredToken = null;
  await Promise.race([
    port.unregisterToken(token).then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => setTimeout(resolve, SIGN_OUT_UNREGISTER_DEADLINE_MS)),
  ]);
}

if (Platform.OS === 'android' || Platform.OS === 'ios') {
  // Login, restauração: as duas viram a MESMA transição de estado (`signed_in`) — um só ponto de entrada.
  identity.session.subscribe((state) => {
    confirmed = false;
    if (state.status === 'signed_in') void registerCurrentDeviceToken();
  });

  AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    // Aberto pelo ícone, o aviso de uma corrida que já passou ficaria preso na barra; a pendente toca na própria tela.
    void clearOfferNotification().catch(() => undefined);
    if (!confirmed) void registerCurrentDeviceToken();
  });

  // Rotação do Firebase: o token do EVENTO é usado direto — chamar `getDevicePushTokenAsync` aqui dentro
  // reaciona o próprio listener (nota da documentação do expo-notifications) e faria um laço.
  Notifications.addPushTokenListener((next) => {
    const platform = devicePushPlatformOf(Platform.OS);
    const token = typeof next.data === 'string' ? next.data : null;
    if (platform && token) void registerToken(platform, token);
  });

  // Toque no aviso (local ou remoto): abre a oferta pendente ou a corrida ativa.
  Notifications.addNotificationResponseReceivedListener((response) => {
    const target = driverPushTapRoute({ hasCurrentOffer: getPendingOffer() !== null, hasActiveTrip: getActiveTripId() !== null });
    if (target === '/corrida' && isChatNotification(response)) openRideChat();
    if (target) router.navigate(target); // `navigate`: já nela, não empilha outra (a oferta vencida ficava por baixo)
  });

  // App morto, aberto pelo toque no aviso: a corrida volta sozinha, e a conversa abre assim que ela estiver na tela.
  const openedBy = Notifications.getLastNotificationResponse();
  if (openedBy && isChatNotification(openedBy)) openRideChat();
}
