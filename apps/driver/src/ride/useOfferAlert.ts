import { useEffect } from 'react';
import { AppState, Vibration } from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import offerSound from '../../assets/sounds/offer.wav';
import { clearOfferNotification, showOfferNotification } from './offerNotifier';

/** Mesma duração do toque (2 s), para os dois recomeçarem juntos: dois pulsos longos e uma pausa. */
const VIBRATION_PATTERN = [0, 500, 200, 500, 800];

/** Quanto esperar o toque do app começar, com ele atrás, antes de deixar o som com o sistema. */
const RING_START_LIMIT_MS = 1_500;

interface Ring {
  /** `true` quando o som saiu de fato; `false` se não começou no prazo. */
  readonly started: Promise<boolean>;
  readonly stop: () => void;
}

/** Toque e vibração repetindo, inclusive no silencioso. */
function ring(behind: boolean): Ring {
  let stopped = false;
  const player = createAudioPlayer(offerSound);
  player.loop = true;
  player.volume = 1;
  void setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers', shouldPlayInBackground: behind })
    .catch(() => undefined)
    .then(() => {
      if (!stopped) player.play();
    });
  Vibration.vibrate(VIBRATION_PATTERN, true);
  const started = new Promise<boolean>((resolve) => {
    player.addListener('playbackStatusUpdate', (status) => {
      if (status.playing && status.currentTime > 0) resolve(true);
    });
    setTimeout(() => resolve(false), RING_START_LIMIT_MS);
  });
  const stop = () => {
    if (stopped) return;
    stopped = true;
    Vibration.cancel();
    // `remove()` só larga o tocador, que segue em volta até ser coletado: sem pausar, o toque continuava depois do aceite.
    player.pause();
    player.remove();
  };
  return { started, stop };
}

/**
 * Com outro app na frente ou a tela apagada: aviso do sistema para aparecer, e o toque é do app. O Android 15+ abaixa os
 * avisos seguidos do mesmo app e emudece os colados, e aqui são dois por corrida (push e este): a oferta saía baixa ou
 * cortada (medido em 01/01/2027). Se o toque do app não sair, o canal do sistema toca. Devolve como tirar.
 */
function notify(): () => void {
  const own = ring(true);
  let over = false;
  const shown = own.started
    .then((ringing) => {
      if (over) return undefined;
      if (!ringing) own.stop();
      return showOfferNotification(ringing);
    })
    .catch(() => undefined);
  return () => {
    over = true;
    own.stop();
    // Espera o aviso subir antes de tirar: respondida no meio do caminho, ele ficaria preso na barra.
    void shown.then(clearOfferNotification).catch(() => undefined);
  };
}

/**
 * Chama a atenção do motorista enquanto houver corrida esperando resposta (pedido do dono, 30/12/2026), até `active` virar
 * falso, trocando de jeito quando ele sai do app ou volta. Som ou aviso que falhar não derruba a oferta: a tela vale sozinha.
 */
export function useOfferAlert(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    let visible = AppState.currentState === 'active';
    let stop = visible ? ring(false).stop : notify();
    const subscription = AppState.addEventListener('change', (state) => {
      // `inactive` é passagem (iOS): só conta sair de vez ou voltar.
      if (state === 'inactive' || (state === 'active') === visible) return;
      visible = state === 'active';
      stop();
      stop = visible ? ring(false).stop : notify();
    });
    return () => {
      subscription.remove();
      stop();
    };
  }, [active]);
}
