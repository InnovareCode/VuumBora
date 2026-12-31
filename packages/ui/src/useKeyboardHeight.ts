import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * Altura do teclado aberto no Android, já sem a barra do sistema; 0 com ele fechado e nas outras plataformas.
 *
 * Com a tela de borda a borda (`edgeToEdgeEnabled`), o Android não encolhe mais a janela quando o teclado abre: ele cobre
 * o que estiver embaixo, e o campo focado some. Quem desenha a tela precisa reservar esta altura. No iOS a rolagem já se
 * ajusta sozinha (`automaticallyAdjustKeyboardInsets`).
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const show = Keyboard.addListener('keyboardDidShow', (event) => setHeight(Math.max(0, Math.round(event.endCoordinates.height))));
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}
