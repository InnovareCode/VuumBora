import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { focusRingStyle, theme, tokens, useKeyboardFocusRing } from '@vuumbora/ui';

const FOCUS_RING = focusRingStyle('outside', theme.layout.touchTarget / 2);

export interface GlassIconButtonProps {
  readonly onPress?: (() => void) | undefined;
  readonly accessibilityLabel: string;
  readonly children: ReactNode;
  readonly testID?: string;
}

/**
 * Botão circular de vidro (`glassOnMap`, ficha §7) sobre o mapa — voltar, centralizar, qualquer
 * ícone solto flutuando em cima do mapa cheio (`docs/layout-mapa-painel.md`). Toque mínimo 44
 * (ficha §4). Pequeno de propósito: reaproveitado por `HomeHeader`, `MapFrame` (botão "Centralizar
 * no meu local") e o topo de categoria/confirmação (voltar).
 */
export const GlassIconButton = memo(function GlassIconButton({ onPress, accessibilityLabel, children, testID }: GlassIconButtonProps) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  return (
    <Pressable
      {...focusProps}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={8}
      style={[styles.button, focusVisible && FOCUS_RING]}
      testID={testID}
    >
      {children}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  button: {
    width: theme.layout.touchTarget,
    height: theme.layout.touchTarget,
    borderRadius: theme.layout.touchTarget / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.color.overlay.glassOnMap,
    borderWidth: 1,
    borderColor: theme.role.border,
  },
});
