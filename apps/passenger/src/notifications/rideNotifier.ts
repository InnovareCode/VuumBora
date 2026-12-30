/**
 * Notificação LOCAL da corrida: quem dispara é o próprio app, com a corrida que ele já acompanha. Só chega com o app vivo
 * (aberto ou há pouco em segundo plano); com ele fechado é preciso push remoto (Firebase, fatia C13).
 */
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

const CHANNEL_ID = 'corrida';
/** Um aviso só, que se atualiza: "a caminho" some quando vira "chegou". */
const NOTIFICATION_ID = 'corrida-atual';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/** Canal e permissão. Chamado ao pedir a corrida: é quando o aviso faz sentido para a pessoa. Recusada, a corrida segue igual. */
export async function prepareRideNotifications(): Promise<void> {
  if (Platform.OS === 'android') {
    // O canal vem antes: no Android 13+ o sistema só pergunta quando já existe um.
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Sua corrida',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (!current.granted && current.canAskAgain) await Notifications.requestPermissionsAsync();
}

export async function showRideNotification(text: { readonly title: string; readonly body: string }): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    identifier: NOTIFICATION_ID,
    content: { title: text.title, body: text.body, sound: true },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
  });
}

export async function clearRideNotification(): Promise<void> {
  await Notifications.dismissNotificationAsync(NOTIFICATION_ID);
}
