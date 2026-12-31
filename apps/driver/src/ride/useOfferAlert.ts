import { useEffect } from 'react';
import { Vibration } from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import offerSound from '../../assets/sounds/offer.wav';

/** Mesma duração do toque (2 s), para os dois recomeçarem juntos: dois pulsos longos e uma pausa. */
const VIBRATION_PATTERN = [0, 500, 200, 500, 800];

/**
 * Chama a atenção do motorista enquanto houver corrida esperando resposta (pedido do dono, 30/12/2026): toque e vibração
 * repetindo até `active` virar falso. Toca no volume de mídia e abaixa a música ou o navegador que estiver tocando.
 * Som ou vibração que falhar não derruba a oferta: a tela continua valendo sozinha.
 */
export function useOfferAlert(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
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
      player.remove();
    };
  }, [active]);
}
