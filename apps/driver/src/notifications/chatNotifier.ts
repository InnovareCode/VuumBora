/**
 * Aviso de mensagem nova na conversa da corrida: um por mensagem, em qualquer tela do app menos na própria conversa. Com o
 * app atrás de outro ou fechado, quem avisa é o push do servidor (`notifyTripMessage`), com a mesma etiqueta.
 */
import { AppState, Platform, Vibration } from 'react-native';
import * as Notifications from 'expo-notifications';
import { chatNotificationId, claimChatAlert, isChatIdentifier } from './chatAlerts';

/** O push do servidor usa este mesmo `id`. Som e vibração são os do aparelho. */
const CHANNEL_ID = 'mensagem';
const DATA_TYPE = 'trip_message';
/** Com o app atrás de outro, quanto esperar pelo push do servidor antes de avisar por aqui. */
const PUSH_WAIT_MS = 3_000;
const VIBRATION = [0, 250, 120, 250];

let chatOnScreen = (): boolean => false;
/** Quem sabe se a conversa está aberta é `rideChat.ts`, que já importa este arquivo. */
export function setChatOnScreenCheck(check: () => boolean): void {
  chatOnScreen = check;
}

/** Na abertura do app: sem o canal, o Android põe o push da mensagem num canal padrão que não aparece na tela. */
export async function createChatChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Mensagens da corrida',
    vibrationPattern: [0, 200],
    importance: Notifications.AndroidImportance.HIGH,
    // O texto é conversa de duas pessoas: na tela bloqueada, quem decide se aparece é o aparelho.
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

export async function showChatNotification(title: string, text: string, messageId: string): Promise<void> {
  if (Platform.OS === 'web') return;
  const identifier = chatNotificationId(messageId);
  if (AppState.currentState !== 'active') {
    await new Promise<void>((resolve) => setTimeout(resolve, PUSH_WAIT_MS));
    // A pessoa voltou ao app nesse meio tempo: já viu o push, ou ele aparece por `shouldShowChatPush`.
    if ((AppState.currentState as string) === 'active') return;
    const shown = await Notifications.getPresentedNotificationsAsync().catch(() => []);
    if (shown.some((item) => item.request.identifier.includes(identifier))) return;
  }
  if (!claimChatAlert(messageId)) return;
  // O Android 15+ abaixa o som de avisos seguidos do mesmo app; a vibração do próprio app não entra nessa conta.
  if (AppState.currentState === 'active') Vibration.vibrate(VIBRATION);
  await Notifications.scheduleNotificationAsync({
    identifier,
    content: { title, body: text, sound: true, data: { type: DATA_TYPE } },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
  });
}

/** Push de mensagem com o app na frente: aparece, a não ser que a conversa esteja aberta ou o próprio app já tenha avisado. */
export function shouldShowChatPush(notification: Notifications.Notification): boolean {
  const messageId = chatDataOf(notification)?.['messageId'];
  return typeof messageId === 'string' && !chatOnScreen() && claimChatAlert(messageId);
}

/** Tira da barra todos os avisos da conversa. */
export async function clearChatNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  const shown = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(
    shown.filter((item) => isChatIdentifier(item.request.identifier) || chatDataOf(item)).map((item) => Notifications.dismissNotificationAsync(item.request.identifier)),
  );
}

/** Dados do aviso, se for da conversa. O local os traz no conteúdo; o do servidor, conforme o Android, só no gatilho. */
function chatDataOf({ request: { content, trigger } }: Notifications.Notification): Record<string, unknown> | undefined {
  const remote = trigger && 'remoteMessage' in trigger ? trigger.remoteMessage?.data : undefined;
  return [content.data, remote].find((data) => data?.['type'] === DATA_TYPE);
}

export function isChatMessage(notification: Notifications.Notification): boolean {
  return chatDataOf(notification) !== undefined;
}

/** O aviso tocado é o da conversa? */
export function isChatNotification(response: Notifications.NotificationResponse): boolean {
  return isChatMessage(response.notification);
}
