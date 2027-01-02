import { memo } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { focusRingStyle, theme, textStyle, tokens, useKeyboardFocusRing, useLargeText } from '@vuumbora/ui';

/** Anel de foco de teclado em volta da pílula (G-22), no raio dela. */
const BAR_FOCUS_RING = focusRingStyle('outside', theme.radius.xl);

export interface DestinationSearchBarProps {
  readonly onPress?: () => void;
  /** Endereço de destino já escolhido (P04) — quando presente, substitui o convite padrão. */
  readonly destinationAddress?: string | undefined;
}

/**
 * Entrada de destino em destaque — ponto de partida do fluxo de busca (P04).
 * Botão de navegação (não campo de texto): a edição de verdade acontece na tela de destino.
 *
 * Pílula de VIDRO (`glassOnMap`, ficha §7), uma linha só, SEM ícone: medido (Playwright, 320px)
 * que a versão clara de 2 linhas (título+apoio, `subtitle`=18pt — fora da escala de 4 tamanhos da
 * ficha §6) truncava "Para onde va…" no corredor estreito entre os dois botões circulares do topo
 * — e que mesmo a pílula de 1 linha ainda truncava ENQUANTO tinha a lupa à esquerda (achado do
 * dono, 30/12/2026: "'Para onde vamos?' inteiro em 320"). Sem o ícone, cabe: o formato de pílula
 * sobre o mapa já basta como affordance de toque, igual ao resto dos controles flutuantes.
 */
export const DestinationSearchBar = memo(function DestinationSearchBar({ onPress, destinationAddress }: DestinationSearchBarProps) {
  const hasDestination = Boolean(destinationAddress);
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const { lines } = useLargeText();

  return (
    <Pressable
      {...focusProps}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={hasDestination ? `Destino: ${destinationAddress}. Tocar para alterar` : 'Para onde vamos? Informe seu destino'}
      style={({ pressed }) => [styles.bar, pressed && styles.barPressed, focusVisible && BAR_FOCUS_RING]}
    >
      <Text style={styles.title} numberOfLines={lines(1)}>
        {hasDestination ? destinationAddress : 'Para onde vamos?'}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minHeight: theme.layout.touchTarget,
    borderRadius: theme.radius.xl,
    paddingHorizontal: theme.spacing['3'],
    paddingVertical: theme.spacing['1'],
    backgroundColor: tokens.color.overlay.glassOnMap,
    borderWidth: 1,
    borderColor: theme.role.border,
  },
  barPressed: { opacity: 0.88 },
  title: { flex: 1, color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
});
