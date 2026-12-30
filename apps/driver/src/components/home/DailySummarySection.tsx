import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { tabularNums, textStyle, theme } from '@vuumbora/ui';

export interface DailySummarySectionProps {
  /** "1h 20min"/"0 min" — fato real (D-17), nunca indisponível: ver `useOnlineDurationSeconds`. */
  readonly onlineTimeLabel: string;
}

const PLACEHOLDER = '—';

/**
 * Grade 2×2 de métricas do dia (ganhos, corridas, avaliação, tempo online).
 * Reescrita na onda 2 (reorganização, ficha M05 §2/§4) e corrigida de novo (03/12/2026,
 * lacunas 7/D-17 e dado falso fora do modo simulado):
 * - **Sempre 2×2** nos 4 breakpoints-alvo (320 a 430): a versão anterior virava 4
 *   numa linha só a partir de 360px, contrariando a própria auditoria que mediu
 *   corte de valor até 430px (lacuna 9 da ficha). Sem `useWindowDimensions`: não há
 *   mais variação por largura.
 * - **Ganhos/corridas/avaliação são sempre `PLACEHOLDER`** — não existe endpoint de
 *   ganhos (M11), nem de contagem de corridas, nem de avaliação do motorista hoje.
 *   A versão antiga mostrava "R$ 247,90"/"12"/"4,95" fabricados, fora de qualquer
 *   `sessionMode==='mock'`, com só um selo "dados de exemplo" avisando — o Atlas
 *   pediu o estado vazio HONESTO no lugar (03/12/2026): sem inventar origem para o
 *   número. Quando um endpoint real existir, estes 3 cards passam a receber valor.
 * - **"Taxa de aceitação" (também fabricada, "92%") virou "Tempo online hoje"**
 *   (D-17, `docs/padrao-premium-telas.md:637`): a única das 4 métricas que o
 *   dispositivo mede de verdade, sem servidor — nunca indisponível.
 * - **Ícone 20px, sempre `textSecondary`** (carteira, carro, relógio) — a carteira
 *   era `ctaBackground` (amarelo) e violava a regra de 1 bloco amarelo por tela
 *   (lacuna 4, M7). A estrela da avaliação segue amarela: é sinal permitido pela
 *   própria regra (§2 do padrão — "estrela de avaliação").
 * - **Sem `trend` (▲/▼) e sem título de seção/selo próprios.** O selo "dados de
 *   exemplo" saiu: nenhum valor nesta grade é mais fabricado (os 3 primeiros são
 *   `PLACEHOLDER` honesto, o 4º é real) — não há mais nada para rotular de mock.
 * - **Sem `compact`:** a ficha pede valor em `subtitle` (não a fonte reduzida do
 *   compacto) e aceita cair para `body` só se medir corte — ainda não medido em
 *   aparelho, só no navegador via `tools/qualidade-tela` (ver handoff).
 */
export const DailySummarySection = memo(function DailySummarySection({ onlineTimeLabel }: DailySummarySectionProps) {
  return (
    <View style={styles.grid}>
      <Metric label="Ganhos hoje" value={PLACEHOLDER} testID="metric-earnings" />
      <Metric label="Corridas hoje" value={PLACEHOLDER} testID="metric-rides" />
      <Metric label="Avaliação" value={PLACEHOLDER} testID="metric-rating" />
      <Metric label="Tempo online hoje" value={onlineTimeLabel} testID="metric-online-time" />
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
  cell: { flexGrow: 1, flexBasis: 120, gap: 2 },
  label: { color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
  value: { color: theme.role.textPrimary, ...textStyle('semibold', 'body'), ...tabularNums },
});
