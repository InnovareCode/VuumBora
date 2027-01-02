import { useWindowDimensions } from 'react-native';

/** A partir daqui as linhas de texto não cabem mais lado a lado nos celulares de 360. */
const LARGE_TEXT_SCALE = 1.3;

/**
 * Letra do aparelho aumentada pela pessoa (acessibilidade). `lines` afrouxa o corte por reticências: quem precisa de letra
 * grande precisa ler o texto inteiro, mesmo que a tela role.
 */
export function useLargeText(): { readonly large: boolean; readonly lines: (normal: number) => number } {
  const large = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  return { large, lines: (normal) => (large ? normal * 3 : normal) };
}
