/**
 * Sons da corrida com o app NA FRENTE: quem toca é o app, não o aviso do sistema. O Android 15+ abaixa o som de avisos
 * seguidos do mesmo app e, se vierem colados, emudece ("intervalo entre notificações"): o "chegou" saía mudo (dono, 01/01/2027).
 * Com o app atrás ou fechado só existe o aviso do sistema, que continua com o som do canal.
 */
import { Vibration } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import acceptedSound from '../../assets/sounds/corrida_aceita.wav';
import arrivedSound from '../../assets/sounds/motorista_chegou.wav';
import type { RideAlertKind } from './rideAlerts';

const SOUNDS: Partial<Record<RideAlertKind, number>> = { accepted: acceptedSound, arrived: arrivedSound };

let player: AudioPlayer | null = null;

export function stopRideSound(): void {
  // `remove()` só larga o tocador, que segue até ser coletado: pausa antes (mesma armadilha do app do motorista).
  player?.pause();
  player?.remove();
  player = null;
}

/** Som que falhar não atrapalha: a vibração, a faixa do aviso e a tela valem sozinhas. */
export async function playRideSound(kind: RideAlertKind, vibrationPattern: number[]): Promise<void> {
  stopRideSound();
  Vibration.vibrate(vibrationPattern);
  const source = SOUNDS[kind];
  if (source === undefined) return;
  const current = createAudioPlayer(source);
  player = current;
  current.addListener('playbackStatusUpdate', (status) => {
    if (status.didJustFinish && player === current) stopRideSound();
  });
  await setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'duckOthers', shouldPlayInBackground: false }).catch(() => undefined);
  if (player === current) current.play();
}
