import { memo, useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { theme } from '@vuumbora/tokens';
import { useReducedMotion } from './useReducedMotion';

const EASE_OUT = Easing.bezier(...theme.motion.easing.out);
const USE_NATIVE_DRIVER = Platform.OS !== 'web';

export interface FadeInProps {
  readonly children: ReactNode;
  /** Quanto o conteúdo sobe ao aparecer. 0 = só a opacidade. */
  readonly rise?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Conteúdo que CHEGA depois da tela (resultado de busca, troca de fase): aparece em 200 ms subindo 8, em vez de saltar.
 * Trocar a `key` repete a entrada. Nunca em linha de lista virtualizada, que remonta ao rolar. Com "reduzir movimento",
 * só a opacidade. Só `transform` e `opacity`, fora da thread do JS no nativo.
 */
export const FadeIn = memo(function FadeIn({ children, rise = theme.spacing['2'], style, testID }: FadeInProps) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: theme.motion.duration.base,
      easing: EASE_OUT,
      useNativeDriver: USE_NATIVE_DRIVER,
    });
    animation.start();
    return () => animation.stop();
  }, [progress]);

  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [reduced ? 0 : rise, 0] });
  return (
    <Animated.View style={[style, { opacity: progress, transform: [{ translateY }] }]} testID={testID}>
      {children}
    </Animated.View>
  );
});
