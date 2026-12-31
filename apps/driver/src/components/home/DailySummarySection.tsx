import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatBRL, tabularNums, textStyle, theme } from '@vuumbora/ui';
import type { DailySummaryLabels } from './dailySummary';

const PLACEHOLDER = '—';

/**
 * Ganhos, corridas, avaliação e tempo online de hoje (ficha M05 §2/§4), sempre 2×2 dos 320 aos 430 px. Tudo vem do servidor
 * (`useDailySummary`); sem dado, "—": número nunca é inventado aqui.
 */
export const DailySummarySection = memo(function DailySummarySection({ earningsCents, rides, rating, onlineTime }: DailySummaryLabels) {
  return (
    <View style={styles.grid}>
      <Metric label="Ganhos hoje" value={earningsCents === null ? PLACEHOLDER : formatBRL(earningsCents / 100)} testID="metric-earnings" />
      <Metric label="Corridas hoje" value={rides ?? PLACEHOLDER} testID="metric-rides" />
      <Metric label="Avaliação" value={rating ?? PLACEHOLDER} testID="metric-rating" />
      <Metric label="Tempo online hoje" value={onlineTime ?? PLACEHOLDER} testID="metric-online-time" />
    </View>
  );
});

function Metric({ label, value, testID }: { readonly label: string; readonly value: string; readonly testID: string }) {
  return (
    <View style={styles.cell} testID={testID} accessible accessibilityLabel={`${label}: ${value === PLACEHOLDER ? 'sem dados' : value}`}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Duas colunas que viram uma quando a letra cresce (base de 120), sem cartão por número.
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: theme.spacing['4'],
    rowGap: theme.spacing['3'],
    paddingTop: theme.spacing['4'],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.role.border,
  },
  cell: { flexGrow: 1, flexBasis: '40%', minWidth: 120, gap: 2 },
  label: { color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
  value: { color: theme.role.textPrimary, ...textStyle('semibold', 'body'), ...tabularNums },
});
