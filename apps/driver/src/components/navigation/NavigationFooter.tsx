import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { X } from 'lucide-react-native';
import { GlassIconButton, theme, textStyle, tabularNums } from '@vuumbora/ui';
import { formatClockTime, formatPickupEta, formatRemainingDistance } from '../../utils/offerFormat';

export interface NavigationFooterProps {
  /** `null` sem rota calculada ainda — mostra só o aviso e a ação da fase. */
  readonly etaMs: number | null;
  readonly durationRemainingS: number | null;
  readonly distanceRemainingM: number | null;
  readonly onExit: () => void;
  /**
   * "Cheguei ao embarque" (en_route) ou o que abre o diálogo de "Finalizar corrida" (in_progress) — EXATAMENTE
   * o mesmo botão de largura cheia de sempre (`corrida.tsx` é o dono do rótulo/loading); nunca encolhido para
   * caber ao lado de outra coisa — é a mesma lição do achado da conferência em "Cheguei"/"Navegar" trocando de lugar.
   */
  readonly actionButton: ReactNode;
  /**
   * Selo de demonstração (`MockBadge`), quando existe — dentro deste rodapé, não numa peça de vidro
   * própria flutuando sozinha sobre o mapa (achado da conferência, 31/12/2026: "pílula só com a etiqueta de
   * demonstração" era um CARTÃO A MAIS, separado do rodapé de verdade).
   */
  readonly badge?: ReactNode;
  readonly testID?: string;
}

/**
 * Rodapé do modo navegação (F4, `docs/plano-navegacao-no-app.md` §3): "chegada prevista (hora local), minutos
 * restantes e km restantes... os botões da fase atual ficam como estão" — mais "Sair" do modo. "Sair" é um
 * ícone pequeno ao lado da hora (não um botão de largura cheia disputando espaço com a ação da fase): a ação
 * da fase continua EXATAMENTE do tamanho de sempre, em 320 px.
 */
export const NavigationFooter = memo(function NavigationFooter({ etaMs, durationRemainingS, distanceRemainingM, onExit, actionButton, badge, testID }: NavigationFooterProps) {
  return (
    <View style={styles.root} testID={testID}>
      {badge}
      <View style={styles.etaRow}>
        {etaMs !== null && durationRemainingS !== null && distanceRemainingM !== null ? (
          <View style={styles.etaTexts} testID={testID ? `${testID}-eta` : undefined}>
            <Text style={[styles.etaClock, tabularNums]}>{formatClockTime(new Date(etaMs))}</Text>
            <Text style={styles.etaSeparator}>·</Text>
            <Text style={[styles.etaDetail, tabularNums]}>{formatPickupEta(durationRemainingS)}</Text>
            <Text style={styles.etaSeparator}>·</Text>
            <Text style={[styles.etaDetail, tabularNums]}>{formatRemainingDistance(distanceRemainingM)}</Text>
          </View>
        ) : (
          <Text style={styles.etaUnknown}>Sem rota calculada — siga pelo pino no mapa.</Text>
        )}
        <GlassIconButton onPress={onExit} accessibilityLabel="Sair do modo navegação" {...(testID ? { testID: `${testID}-sair` } : {})}>
          <X size={20} color={theme.role.textPrimary} strokeWidth={2} />
        </GlassIconButton>
      </View>
      {actionButton}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { gap: theme.spacing['3'] },
  etaRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  etaTexts: { flex: 1, flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: theme.spacing['2'] },
  etaClock: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), letterSpacing: -0.4 },
  etaDetail: { color: theme.role.textSecondary, ...textStyle('semibold', 'body') },
  etaSeparator: { color: theme.role.textMuted, ...textStyle('regular', 'body') },
  etaUnknown: { flex: 1, color: theme.role.textSecondary, ...textStyle('regular', 'small') },
});
