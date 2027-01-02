/**
 * Aviso de corrida nova pelo sistema do Android: aparece e toca com qualquer app na frente. Enquanto o motorista está
 * online o serviço de localização mantém este app vivo, então o aviso é local; com o app fechado, só o push remoto (C13).
 *
 * O MESMO evento também pode chegar pelo push remoto (`notifyDriverNewOffer`, C13) enquanto o app já está na
 * frente mostrando este aviso local — sem a checagem abaixo (`shouldSuppressForegroundPush`) a pessoa veria/
 * ouviria em dobro, porque o Android entrega a notificação do FCM à bandeja mesmo com o app aberto.
 */
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { createChatChannel, isChatMessage, shouldShowChatPush } from '../notifications/chatNotifier';
import { offerScreen } from './offerScreen';
import { isRemotePushTrigger, shouldSuppressForegroundPush } from '../notifications/pushForeground';

/** O canal guarda som, volume e vibração, e não muda depois de criado (mudou, `id` novo). O push do servidor usa o mesmo `id`. */
const CHANNEL_ID = 'corrida-nova';
/** Mudo de propósito: o aviso só aparece, quem toca é o app (`useOfferAlert.ts`). Mesma etiqueta do push, então o substitui e cala. */
const SILENT_CHANNEL_ID = 'corrida-nova-na-tela';
const NOTIFICATION_ID = 'corrida-nova';
/** Só o servidor usa: o passageiro cancelou com o app do motorista fechado. */
const CANCELLED_CHANNEL_ID = 'corrida-cancelada';

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const suppress = shouldSuppressForegroundPush({
      isRemotePush: isRemotePushTrigger(notification.request.trigger),
      appIsActive: AppState.currentState === 'active',
    }) && !(isChatMessage(notification) && shouldShowChatPush(notification));
    return { shouldShowBanner: !suppress, shouldShowList: !suppress, shouldPlaySound: !suppress, shouldSetBadge: false };
  },
});

void createChatChannel().catch(() => undefined);

/** Canal e permissão, pedidos quando o motorista fica online. Recusada, só resta o toque da tela da oferta (`useOfferAlert.ts`). */
export async function prepareOfferNotifications(): Promise<void> {
  if (Platform.OS === 'android') {
    // O canal vem antes: no Android 13+ o sistema só pergunta quando já existe um.
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Corrida nova',
      // O toque aprovado (`offer.wav`) repetido por 14 s, quase o prazo da oferta (`tools/brand-assets/ride-sounds.py`).
      sound: 'corrida_nova.mp3',
      // Volume de alarme, que quase ninguém deixa no zero. Android novo troca pelo de notificação e respeita o silencioso.
      audioAttributes: { usage: Notifications.AndroidAudioUsage.ALARM, contentType: Notifications.AndroidAudioContentType.SONIFICATION },
      vibrationPattern: Array.from({ length: 7 }, () => [800, 500, 200, 500]).flat(),
      importance: Notifications.AndroidImportance.MAX,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
    await Notifications.setNotificationChannelAsync(SILENT_CHANNEL_ID, {
      name: 'Corrida nova (o app toca)',
      sound: null,
      enableVibrate: false,
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
    await Notifications.setNotificationChannelAsync(CANCELLED_CHANNEL_ID, {
      name: 'Corrida cancelada',
      vibrationPattern: [0, 400, 200, 400],
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (!current.granted && current.canAskAgain) await Notifications.requestPermissionsAsync();
}

/** `silent`: o app já está tocando. Sem isso, quem toca é o canal do sistema. */
export async function showOfferNotification(silent: boolean): Promise<void> {
  if (Platform.OS === 'web') return;
  const title = 'Corrida nova!';
  const body = 'Toque para ver e aceitar antes que o tempo acabe.';
  // No Android o aviso também acende a tela e abre a oferta por cima do bloqueio, coisa que o expo-notifications não faz.
  if (offerScreen) return offerScreen.present(silent ? SILENT_CHANNEL_ID : CHANNEL_ID, NOTIFICATION_ID, title, body);
  await Notifications.scheduleNotificationAsync({
    identifier: NOTIFICATION_ID,
    content: { title, body, sound: silent ? false : 'corrida_nova.mp3' },
    trigger: Platform.OS === 'android' ? { channelId: silent ? SILENT_CHANNEL_ID : CHANNEL_ID } : null,
  });
}

export async function clearOfferNotification(): Promise<void> {
  if (Platform.OS !== 'web') await Notifications.dismissNotificationAsync(NOTIFICATION_ID);
}
