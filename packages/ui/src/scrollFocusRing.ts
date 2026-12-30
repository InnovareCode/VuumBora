import { useCallback, useRef, useState } from 'react';
import { Platform, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { theme } from '@vuumbora/tokens';
import { isFocusVisibleEvent, isOwnFocusEvent } from './linkKeyboard';
import { focusRingLayerStyle } from './useFocusRing';

// Anel do contêiner de rolagem focado por teclado: 2pt para DENTRO da área rolável (ela encosta nas bordas da tela, um anel
// por fora sairia da janela), com o raio de um campo.
export const SCROLL_FOCUS_RING = focusRingLayerStyle('inside', theme.radius.md);

// `scroll-padding` (só web): quando o Tab leva o foco a um alvo no pé (ou no topo) da área rolável, o navegador rola só o
// bastante para a CAIXA do alvo aparecer — o anel, 4pt por fora dela, ficava cortado pela borda da rolagem (Íris: "Sair
// da conta" da M13 e "Ajuda com esta corrida" da P10b a 320, base do anel 4pt além da borda).
//  - Topo, 8pt: o anel (2 de vão + 2 de traço) e mais 4 de respiro.
//  - Pé, 24pt: com 8 o anel cabia, mas ficava DENTRO da sombra do rodapé (`elevation.3`, 12pt para cima com desfoque de
//    28) — medido rgb(169,135,0) na M13. A 24pt do rodapé a sombra quase sumiu (mesma família do R1 da camada da rolagem).
// O tipo de estilo do RN não conhece a propriedade; o react-native-web a repassa ao CSS.
export const WEB_SCROLL_PADDING = (Platform.OS === 'web'
  ? { scrollPaddingTop: theme.spacing['2'], scrollPaddingBottom: theme.spacing['6'] }
  : {}) as ViewStyle;

interface ScrollFrame {
  readonly y: number;
  readonly height: number;
}

const NO_SCROLL_PROPS = {};

/**
 * Anel de foco do contêiner de rolagem (dívida da onda 4: P07, P07c, P08, M06). O Chromium torna focável por teclado o
 * contêiner rolável que não tem nenhum alvo focável dentro ("keyboard-focusable scrollers") — certo, é como quem usa
 * teclado rola com as setas. Mas o contorno dele é o `auto` do navegador, quase preto sobre o fundo escuro: o Tab
 * parava num lugar invisível.
 *
 * O anel NÃO é `outline` no próprio `ScrollView`: no react-native-web os filhos (mapa, cartões) são pintados por cima do
 * contorno do pai (mesma causa do anel do CTA, `focusRingLayerStyle`). Ele é uma camada irmã, DEPOIS da rolagem, na
 * posição e altura que o `onLayout` dela mediu — sem embrulhar a rolagem num `View` novo (o layout das telas não muda).
 * Só no web: fora dele não há foco de teclado de navegador e `scrollProps` fica vazio.
 */
export function useScrollFocusRing() {
  const isWeb = Platform.OS === 'web';
  const frameRef = useRef<ScrollFrame | null>(null);
  const [ring, setRing] = useState<ScrollFrame | null>(null);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    frameRef.current = { y, height };
    setRing((current) => (current ? { y, height } : current));
  }, []);
  const onFocus = useCallback((event: unknown) => {
    if (isOwnFocusEvent(event) && isFocusVisibleEvent(event) && frameRef.current) setRing(frameRef.current);
  }, []);
  const onBlur = useCallback((event: unknown) => {
    if (isOwnFocusEvent(event)) setRing(null);
  }, []);

  const scrollProps = isWeb ? { onLayout, onFocus, onBlur } : NO_SCROLL_PROPS;
  return { ring: isWeb ? ring : null, scrollProps };
}
