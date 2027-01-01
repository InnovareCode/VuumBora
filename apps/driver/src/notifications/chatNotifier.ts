/**
 * Aviso de mensagem nova na conversa da corrida. Em corrida o serviço de localização mantém este app vivo, então ele avisa
 * também de trás de outro app. Fechado de vez, quem avisa é o push do servidor (`notifyTripMessage`), com a mesma
 * etiqueta: um aviso por conversa, que se atualiza.
 */
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

/** O push do servidor usa este mesmo `id`. Som e vibração são os do aparelho. */
const CHANNEL_ID = 'mensagem';
const NOTIFICATION_ID = 'conversa';
const DATA_TYPE = 'trip_message';

/** Chamado junto dos outros canais da corrida, antes de a primeira mensagem poder chegar. */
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

export async function showChatNotification(title: string, text: string): Promise<void> {
  if (Platform.OS === 'web') return;
  await Notifications.scheduleNotificationAsync({
    identifier: NOTIFICATION_ID,
    content: { title, body: text, sound: true, data: { type: DATA_TYPE } },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
  });
}

export async function clearChatNotification(): Promise<void> {
  if (Platform.OS !== 'web') await Notifications.dismissNotificationAsync(NOTIFICATION_ID);
}

/** O aviso tocado é o da conversa? O local traz os dados no conteúdo; o do servidor, conforme o Android, só no gatilho. */
export function isChatNotification(response: Notifications.NotificationResponse): boolean {
  const { content, trigger } = response.notification.request;
  const remote = trigger && 'remoteMessage' in trigger ? trigger.remoteMessage?.data : undefined;
  return content.data?.['type'] === DATA_TYPE || remote?.['type'] === DATA_TYPE;
}
