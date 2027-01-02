import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme } from '@vuumbora/tokens';
import { useLargeText } from './useLargeText';
import { HERO_MAX_FONT_SCALE, tabularNums, textStyle } from './typography';

/** Um horário do canto direito: rótulo pequeno em cima, hora embaixo. */
export interface HeroMetricTime {
  readonly label: string;
  readonly value: string;
}

export interface HeroMetricProps {
  /** Linha curta em cima dizendo o que o número é (ex.: "Chega em", "Procurando motorista"). */
  readonly label: string;
  /** Complemento da linha de cima em branco forte (ex.: a distância que falta). */
  readonly labelDetail?: string;
  /** O ÚNICO dado em destaque da tela (docs/visual-seis-regras.md §1) — sempre em 48. */
  readonly value: string;
  /** Unidade/complemento menor e mais apagado ao lado do número (ex.: "min", "km"). */
  readonly unit?: string;
  /** Linha extra abaixo do número (ex.: endereço, placa) — continua em 16/14, nunca compete com o 48. */
  readonly footnote?: ReactNode;
  /** Quando `value` tem espaçamento visual entre dígitos (código de embarque) — o que o leitor de tela fala por baixo. */
  readonly valueAccessibilityLabel?: string;
  /** Horários no canto direito. Com a letra do aparelho grande, descem para baixo do número. */
  readonly times?: readonly HeroMetricTime[];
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
export const HeroMetric = memo(function HeroMetric({ label, labelDetail, value, unit, footnote, valueAccessibilityLabel, times = [], testID }: HeroMetricProps) {
  const { large } = useLargeText();
  const metric = (
    <View style={times.length > 0 && !large ? styles.metric : undefined} testID={testID}>
      <Text style={styles.label} numberOfLines={2}>
        {label}
        {labelDetail ? <Text style={styles.labelDetail}>{` · ${labelDetail}`}</Text> : null}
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
  if (times.length === 0) return metric;
  return (
    <View style={large ? styles.stacked : styles.row}>
      {metric}
      <View style={large ? styles.timesBelow : styles.times} testID={testID ? `${testID}-horarios` : undefined}>
        {times.map((time) => (
          <View key={time.label} accessible accessibilityLabel={`${time.label}, ${time.value}`}>
            <Text style={[styles.label, large ? undefined : styles.timeText]}>{time.label}</Text>
            <Text style={[styles.time, large ? undefined : styles.timeText, tabularNums]}>{time.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  stacked: { gap: theme.spacing['2'] },
  // Ocupa a sobra: rótulo comprido quebra em duas linhas em vez de empurrar os horários.
  metric: { flex: 1 },
  times: { gap: theme.spacing['1'] },
  timesBelow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: theme.spacing['4'], rowGap: theme.spacing['1'] },
  timeText: { textAlign: 'right' },
  time: { color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  label: { color: theme.role.textSecondary, ...textStyle('medium', 'caption') },
  labelDetail: { color: theme.role.textPrimary, ...textStyle('semibold', 'caption') },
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
