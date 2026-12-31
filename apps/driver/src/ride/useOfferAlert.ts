import { useEffect } from 'react';
import { AppState, Vibration } from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import offerSound from '../../assets/sounds/offer.wav';
import { clearOfferNotification, showOfferNotification } from './offerNotifier';

/** Mesma duração do toque (2 s), para os dois recomeçarem juntos: dois pulsos longos e uma pausa. */
const VIBRATION_PATTERN = [0, 500, 200, 500, 800];

/** Com a tela da oferta à vista: toque e vibração repetindo, inclusive no silencioso. Devolve como parar. */
function ring(): () => void {
  let stopped = false;
  const player = createAudioPlayer(offerSound);
  player.loop = true;
  player.volume = 1;
  void setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers', shouldPlayInBackground: false })
    .catch(() => undefined)
    .then(() => {
      if (!stopped) player.play();
    });
  Vibration.vibrate(VIBRATION_PATTERN, true);
  return () => {
    stopped = true;
    Vibration.cancel();
    // `remove()` só larga o tocador, que segue em volta até ser coletado: sem pausar, o toque continuava depois do aceite.
    player.pause();
    player.remove();
  };
}

/** Com outro app na frente ou a tela apagada: aviso do sistema, que é o único jeito de aparecer e tocar. Devolve como tirar. */
function notify(): () => void {
  const shown = showOfferNotification().catch(() => undefined);
  // Espera o aviso subir antes de tirar: respondida no meio do caminho, ele ficaria preso na barra.
  return () => void shown.then(clearOfferNotification).catch(() => undefined);
}

/**
 * Chama a atenção do motorista enquanto houver corrida esperando resposta (pedido do dono, 30/12/2026), até `active` virar
 * falso, trocando de jeito quando ele sai do app ou volta. Som ou aviso que falhar não derruba a oferta: a tela vale sozinha.
 */
export function useOfferAlert(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    let visible = AppState.currentState === 'active';
    let stop = visible ? ring() : notify();
    const subscription = AppState.addEventListener('change', (state) => {
      // `inactive` é passagem (iOS): só conta sair de vez ou voltar.
      if (state === 'inactive' || (state === 'active') === visible) return;
      visible = state === 'active';
      stop();
      stop = visible ? ring() : notify();
    });
    return () => {
      subscription.remove();
      stop();
    };
  }, [active]);
}
