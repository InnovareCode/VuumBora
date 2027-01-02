import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MockBadge, theme, textStyle, useLargeText } from '@vuumbora/ui';

export interface GreetingRowProps {
  /** Primeiro nome da conta; ausente enquanto carrega ou se a leitura falhar (a saudação sai sem nome). */
  readonly passengerName?: string | undefined;
  /** Conta simulada: o nome é de exemplo. */
  readonly example?: boolean;
  /**
   * Linha de apoio do painel (ficha `docs/layout-mapa-painel.md` §2: "título (28) + linha de apoio
   * (16, textSecondary)") — o embarque ("Embarque em {lugar}"), ou um convite neutro sem localização.
   * Decidido por quem chama (`index.tsx`): este componente não fabrica endereço nenhum.
   */
  readonly supportLine: string;
}

/**
 * Título do painel da Home (ficha §"Início"): "Olá, {nome}!" em destaque (28) — a pergunta "Para
 * onde vamos?" saiu daqui, já é o placeholder da busca flutuante do topo (`DestinationSearchBar`,
 * dentro de `HomeHeader`), e repeti-la no painel seria redundante. Era "saudação pequena + título
 * grande com a pergunta"; virou "saudação grande + embarque", seguindo a referência aprovada.
 */
export const GreetingRow = memo(function GreetingRow({ passengerName, example = false, supportLine }: GreetingRowProps) {
  const { lines } = useLargeText();
  return (
    <View style={styles.block}>
      <View style={styles.titleRow}>
        {/* Texto longo (G-10): nome de até ~30 caracteres quebra em 2 linhas, nunca corta. */}
        <Text style={styles.title} accessibilityRole="header" numberOfLines={lines(2)}>
          {passengerName ? `Olá, ${passengerName}!` : 'Olá!'}
        </Text>
        {example ? <MockBadge label="nome de exemplo" /> : null}
      </View>
      <Text style={styles.support} numberOfLines={lines(2)}>
        {supportLine}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  block: { gap: theme.spacing['1'] },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'], flexWrap: 'wrap' },
  title: { color: theme.role.textPrimary, ...textStyle('bold', 'heading') },
  support: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
});
