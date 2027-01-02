import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LocateFixed } from 'lucide-react-native';
import { theme, tokens } from '@vuumbora/tokens';
import { PressableScale } from './PressableScale';
import { textStyle } from './typography';
import { focusRingStyle, useKeyboardFocusRing } from './useFocusRing';

const FOCUS_RING = focusRingStyle('outside', theme.radius.pill);

export interface RecenterButtonProps {
  readonly onPress: () => void;
  readonly testID?: string;
}

/**
 * "Recentralizar": aparece só depois que a pessoa arrasta o mapa que segue o carro (`RideRouteMap.onCameraReleased`) — mesmo vidro (`glassOnMap`) e alvo mínimo (44pt de altura)
 * do `GlassIconButton`, mas com rótulo em TEXTO (não só o ícone): é um botão de ação, não um enfeite do mapa.
 */
export const RecenterButton = memo(function RecenterButton({ onPress, testID }: RecenterButtonProps) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  return (
    <PressableScale
      {...focusProps}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Recentralizar o mapa no carro"
      hitSlop={8}
      scaleTo={0.96}
      style={focusVisible && FOCUS_RING}
      testID={testID}
    >
      {({ pressed }) => (
        <View style={[styles.pill, pressed && styles.pressed]}>
          <LocateFixed size={18} color={theme.role.textPrimary} strokeWidth={2} />
          <Text style={styles.label} maxFontSizeMultiplier={1.3}>Recentralizar</Text>
        </View>
      )}
    </PressableScale>
  );
});

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['2'],
    minHeight: theme.layout.touchTarget,
    paddingHorizontal: theme.spacing['4'],
    borderRadius: theme.radius.pill,
    backgroundColor: tokens.color.overlay.glassOnMap,
    borderWidth: 1,
    borderColor: theme.role.border,
  },
  pressed: { backgroundColor: theme.role.surfaceElevated },
  label: { color: theme.role.textPrimary, ...textStyle('semibold', 'small') },
});
