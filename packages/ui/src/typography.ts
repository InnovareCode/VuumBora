/**
 * Composição central de tipografia — ninguém combina fontFamily/fontSize/lineHeight
 * à mão num componente. Fonte da marca: Plus Jakarta Sans, 4 TTFs estáticos (ver
 * docs/tipografia.md). Fonte variável não é confiável no Android (o eixo `wght` não
 * mapeia por `fontWeight`), por isso `theme.typography.family` é um nome de família
 * POR PESO, não uma família só — nunca combine `fontFamily` de um peso com
 * `fontWeight` de outro.
 *
 * Regra do Apolo: nunca `regular` (400) vira peso mais fino que isso sobre fundo
 * escuro — por isso não existe peso "light"/"thin" no token nem aqui.
 *
 * Símbolos decorativos (✓ ✕ ! i • ▲ ▼ ○ ‹) ficam DE FORA da família da marca de
 * propósito: Plus Jakarta Sans é um charset latino, sem garantia de cobrir dingbats/
 * setas, e RN nativo (ao contrário da Web) não faz fallback de glifo por caractere —
 * um glifo ausente vira "tofu" (caixa vazia) em vez de cair pra fonte do sistema.
 * Por isso esses glifos continuam só com `fontWeight` (fonte do sistema), nunca com
 * `fontFamily` da marca. Ver [[licoes-tipografia-plus-jakarta-sans]] na memória.
 */
import { PixelRatio, Platform, type TextStyle } from 'react-native';
import { theme } from '@vuumbora/tokens';
import { lineHeightFor } from './lineHeight';

export type TextWeightKey = keyof typeof theme.typography.family;
export type TextSizeKey = keyof typeof theme.typography.size;
export type NumericFontWeight = (typeof theme.typography.weight)[keyof typeof theme.typography.weight];

/** O número de 48 já é enorme: em 200% "R$ 118,33" não caberia na tela e quebrava no meio. */
export const HERO_MAX_FONT_SCALE = 1.3;

/** Lido uma vez, ao abrir o app: os estilos são montados uma vez só (quem muda a letra do aparelho reabre o app). */
const SCALING = { fontScale: PixelRatio.getFontScale(), nonLinear: Platform.OS === 'android' && Number(Platform.Version) >= 34 };

/**
 * fontFamily (peso certo) + fontSize + lineHeight explícito — para todo texto de
 * palavra/frase (rótulo, título, corpo, descrição). NÃO usar em glifo/símbolo
 * decorativo isolado (ver nota do módulo).
 */
export function textStyle(weight: TextWeightKey, sizeKey: TextSizeKey): TextStyle {
  const fontSize = theme.typography.size[sizeKey];
  return {
    fontFamily: theme.typography.family[weight],
    fontSize,
    lineHeight: lineHeightFor(fontSize, SCALING),
  };
}

/** Mesma ideia de `textStyle`, mas para um `fontSize` calculado em runtime (ex.: BrandLogo). */
export function textStyleForSize(weight: TextWeightKey, fontSize: number): TextStyle {
  return {
    fontFamily: theme.typography.family[weight],
    fontSize,
    lineHeight: lineHeightFor(fontSize, SCALING),
  };
}

/**
 * Achado do dono em 31/12/2026 (`.scratch-visual/prova-fonte.png`): o recurso OpenType
 * `tabular-nums` troca o "1" da Plus Jakarta Sans por uma variante com base (serifa),
 * que destoa de todo "1" escrito sem o recurso — a fonte passa a "parecer duas". Por
 * isso `tabularNums` NÃO pede mais `tabular-nums` (fica um `fontVariant` vazio, de
 * propósito: existe só pra quem já espalhou `...tabularNums` pelo código não precisar
 * tirar o import). A largura fixa de bloco que isto dava deixou de existir — quem tem
 * um contador que muda a cada segundo reserva a LARGURA MÍNIMA DO BLOCO (`minWidth`
 * medido no texto mais largo esperado), não mais a largura de cada dígito. Ver
 * docs/tipografia.md.
 */
export const tabularNums: TextStyle = { fontVariant: [] };

/**
 * fontSize + lineHeight explícito + fontWeight — para glifo/símbolo decorativo
 * (✓ ✕ ! i • ▲ ▼ ○ ‹) que fica de propósito na fonte do sistema (ver nota do
 * módulo). `lineHeight` é regra do Apolo pra todo estilo de texto, sem exceção —
 * inclusive quem não leva a fonte da marca.
 */
export function glyphStyle(weight: NumericFontWeight, sizeKey: TextSizeKey): TextStyle {
  const fontSize = theme.typography.size[sizeKey];
  return {
    fontSize,
    fontWeight: weight,
    lineHeight: lineHeightFor(fontSize, SCALING),
  };
}
