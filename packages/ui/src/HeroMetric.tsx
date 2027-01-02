import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme } from '@vuumbora/tokens';
import { HERO_MAX_FONT_SCALE, tabularNums, textStyle } from './typography';

export interface HeroMetricProps {
  /** Linha curta em cima dizendo o que o número é (ex.: "Chega em", "Procurando motorista"). */
  readonly label: string;
  /** O ÚNICO dado em destaque da tela (docs/visual-seis-regras.md §1) — sempre em 48. */
  readonly value: string;
  /** Unidade/complemento menor e mais apagado ao lado do número (ex.: "min", "km"). */
  readonly unit?: string;
  /** Linha extra abaixo do número (ex.: endereço, placa) — continua em 16/14, nunca compete com o 48. */
  readonly footnote?: ReactNode;
  /** Quando `value` tem espaçamento visual entre dígitos (código de embarque) — o que o leitor de tela fala por baixo. */
  readonly valueAccessibilityLabel?: string;
  readonly testID?: string;
}

/**
 * O "número que manda na tela" (docs/visual-seis-regras.md §1, pedido do dono em 31/12/2026, a
 * partir de um vídeo de referência): cada tela de corrida/oferta tem UM dado em 48 — preço, ETA,
 * código, ganho — com uma linha curta em cima dizendo o que ele é, e a unidade (quando existe)
 * menor e apagada ao lado, nunca do mesmo tamanho. Em dinheiro, `MoneyText` já resolve sozinho
 * (rótulo em cima + número grande) — use `size="hero"` nele em vez deste componente. `HeroMetric`
 * é para os demais destaques (minutos, código, distância).
 */
export const HeroMetric = memo(function HeroMetric({ label, value, unit, footnote, valueAccessibilityLabel, testID }: HeroMetricProps) {
  return (
    <View testID={testID}>
      <Text style={styles.label} numberOfLines={2}>
        {label}
      </Text>
      <View style={styles.valueRow}>
        <Text
          style={[styles.value, tabularNums]}
          maxFontSizeMultiplier={HERO_MAX_FONT_SCALE}
          accessibilityRole="header"
          {...(valueAccessibilityLabel ? { accessibilityLabel: valueAccessibilityLabel } : {})}
        >
          {value}
        </Text>
        {unit ? <Text style={styles.unit}>{unit}</Text> : null}
      </View>
      {footnote ? <View style={styles.footnote}>{footnote}</View> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  label: { color: theme.role.textSecondary, ...textStyle('medium', 'caption') },
  // `baseline` (não `flex-end`): com dois tamanhos de letra tão diferentes (48 vs 14), alinhar pela
  // base da CAIXA deixa a unidade visivelmente abaixo da linha do número (lineHeight do hero é ~62,
  // bem maior que o glifo) — achado ao vivo (motorista, "6"/"min" torto), docs/visual-seis-regras.md
  // "nada torto". `baseline` alinha pela base do texto de verdade, não da caixa.
  valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: theme.spacing['2'] },
  value: { color: theme.role.textPrimary, ...textStyle('bold', 'hero') },
  // Apagada (textMuted) e um tamanho abaixo do corpo (caption, 12) — nunca disputa com o 48 ao lado.
  unit: { color: theme.role.textMuted, ...textStyle('medium', 'small') },
  footnote: { marginTop: theme.spacing['1'] },
});
