import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { theme, tokens } from '@vuumbora/tokens';
import { PressableScale } from './PressableScale';
import { focusRingStyle, useKeyboardFocusRing } from './useFocusRing';

const FOCUS_RING = focusRingStyle('outside', theme.layout.touchTarget / 2);

export interface GlassIconButtonProps {
  readonly onPress?: (() => void) | undefined;
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly children: ReactNode;
  readonly testID?: string;
}

/**
 * Botão circular de vidro (`glassOnMap`, ficha §7) sobre o mapa — voltar, centralizar, qualquer
 * ícone solto flutuando em cima do mapa cheio (`docs/layout-mapa-painel.md`). Toque mínimo 44
 * (ficha §4). Pequeno de propósito: reaproveitado por `HomeHeader`, `MapFrame` (botão "Centralizar
 * no meu local"), o topo de categoria/confirmação e o voltar do `PanelScreen`.
 */
export const GlassIconButton = memo(function GlassIconButton({ onPress, accessibilityLabel, disabled = false, children, testID }: GlassIconButtonProps) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  return (
    <PressableScale
      {...focusProps}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={8}
      scaleTo={0.92}
      style={focusVisible && FOCUS_RING}
      testID={testID}
    >
      {({ pressed }) => <View style={[styles.button, pressed && styles.pressed]}>{children}</View>}
    </PressableScale>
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
  pressed: { backgroundColor: theme.role.surfaceElevated },
});
