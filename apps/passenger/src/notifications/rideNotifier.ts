/**
 * Notificação LOCAL da corrida: quem dispara é o próprio app, com a corrida que ele já acompanha. Só chega com o app vivo
 * (aberto ou há pouco em segundo plano); com ele fechado é preciso push remoto (Firebase, fatia C13).
 *
 * O MESMO evento também pode chegar pelo push remoto (`notifyPassengerRideAccepted`/`DriverArrived`/`RideEnded`,
 * C13) enquanto o app já está na frente mostrando este aviso local — sem a checagem abaixo
 * (`shouldSuppressForegroundPush`) a pessoa veria/ouviria em dobro, porque o Android entrega a notificação do
 * FCM à bandeja mesmo com o app aberto.
 */
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { createChatChannel, isChatMessage, shouldShowChatPush } from './chatNotifier';
import { isRemotePushTrigger, shouldSuppressForegroundPush } from './pushForeground';
import type { RideAlertKind } from './rideAlerts';
import { playRideSound, stopRideSound } from './rideSound';
import { createSoundTurn } from './soundTurn';

/**
 * Um canal por aviso: no Android é o canal que tem o som, e ele não muda depois de criado (som novo = `id` novo).
 * Arquivos de `assets/sounds` (`tools/brand-assets/ride-sounds.py`; o de corrida aceita é a voz "VuumBoraaaa"), embutidos pelo plugin no `app.config.ts`.
 */
const CHANNELS: Record<RideAlertKind, { readonly id: string; readonly name: string; readonly sound?: string; readonly soundMs?: number; readonly vibrationPattern: number[] }> = {
  accepted: { id: 'corrida-aceita', name: 'Corrida aceita', sound: 'corrida_aceita.wav', soundMs: 2_300, vibrationPattern: [0, 250, 150, 250] },
  near: { id: 'corrida', name: 'Motorista perto', vibrationPattern: [0, 250, 150, 250] },
  arrived: { id: 'motorista-chegou', name: 'Motorista chegou', sound: 'motorista_chegou.wav', soundMs: 2_300, vibrationPattern: [0, 400, 200, 400, 200, 400] },
};
/** Com o app na frente: a faixa aparece, e quem toca e vibra é o app (`rideSound.ts`). Canal mudo não gasta a cota de som do Android. */
const ON_SCREEN_CHANNEL_ID = 'corrida-na-tela';
/** Um aviso só, que se atualiza: "a caminho" some quando vira "chegou". */
const NOTIFICATION_ID = 'corrida-atual';
const soundTurn = createSoundTurn();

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

/** Canal e permissão. Chamado ao pedir a corrida: é quando o aviso faz sentido para a pessoa. Recusada, a corrida segue igual. */
export async function prepareRideNotifications(): Promise<void> {
  if (Platform.OS === 'android') {
    // O canal vem antes: no Android 13+ o sistema só pergunta quando já existe um.
    for (const { id, sound, soundMs: _soundMs, ...channel } of Object.values(CHANNELS)) {
      await Notifications.setNotificationChannelAsync(id, {
        ...channel,
        ...(sound ? { sound } : {}),
        importance: Notifications.AndroidImportance.HIGH,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    }
  }
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(ON_SCREEN_CHANNEL_ID, {
      name: 'Corrida, com o app aberto',
      sound: null,
      enableVibrate: false,
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (!current.granted && current.canAskAgain) await Notifications.requestPermissionsAsync();
}

/**
 * `imageUri` (`docs/contrato-foto-motorista.md`): a MESMA etiqueta (`NOTIFICATION_ID`/`tag:
 * 'corrida-atual'`, `apps/api/src/services/push-notification-service.ts`) do push remoto — este
 * aviso LOCAL substitui o remoto na bandeja do Android assim que é agendado. Sem repassar a foto
 * aqui, um aviso remoto com foto seria apagado por um local sem ela. `content.image` é lido pelo
 * nativo do `expo-notifications` (`ArgumentsNotificationContentBuilder.java`, `IMAGE_KEY`), que
 * baixa a própria URL (https, até 8s) — não precisa ser um arquivo local.
 */
export async function showRideNotification(
  kind: RideAlertKind,
  text: { readonly title: string; readonly body: string },
  imageUri?: string,
): Promise<void> {
  const { id, sound, soundMs = 0, vibrationPattern } = CHANNELS[kind];
  if (!(await soundTurn.take(soundMs))) return;
  const onScreen = AppState.currentState === 'active';
  // Antes do aviso e sem depender dele: com a permissão de avisos negada, o som ainda toca.
  if (onScreen) await playRideSound(kind, vibrationPattern).catch(() => undefined);
  // Canal diferente do aviso anterior: tira o antigo, para o novo tocar em vez de só trocar o texto.
  await Notifications.dismissNotificationAsync(NOTIFICATION_ID).catch(() => undefined);
  await Notifications.scheduleNotificationAsync({
    identifier: NOTIFICATION_ID,
    content: { title: text.title, body: text.body, ...(onScreen ? {} : { sound: sound ?? true }), ...(imageUri ? { image: imageUri } : {}) },
    trigger: Platform.OS === 'android' ? { channelId: onScreen ? ON_SCREEN_CHANNEL_ID : id } : null,
  });
}

export async function clearRideNotification(): Promise<void> {
  soundTurn.reset();
  stopRideSound();
  await Notifications.dismissNotificationAsync(NOTIFICATION_ID);
}
