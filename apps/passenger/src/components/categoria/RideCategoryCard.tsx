import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { radioSpaceKeyProps } from '../../lib/radioSpaceKey';
import { SurfaceRaised, focusRingStyle, theme, textStyle, tabularNums, useKeyboardFocusRing, useLargeText } from '@vuumbora/ui';

/** Anel de foco de teclado (G-22): sem ele o Chromium pintava o `outline: auto` escuro, invisível no fundo escuro. */
const CARD_FOCUS_RING = focusRingStyle('outside', theme.radius.lg);

export interface RideCategoryCardProps {
  readonly name: string;
  /** Preço FECHADO da cotação (ex.: "R$ 15,37", D-06). */
  readonly priceLabel: string;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly testID?: string;
}

/**
 * Categoria de corrida — LADO A LADO, só nome + preço, sem miniatura (proposta aprovada em
 * 30/12/2026, `docs/layout-mapa-painel.md`). Substitui a decisão anterior do dono (20/11/2026:
 * "cinco cards lado a lado não cabem com o nome legível" — card sempre em linha cheia, com
 * ilustração do veículo/ícone, legenda e "chega em N min"); a decisão MAIS NOVA vale. O carro da
 * categoria ESCOLHIDA aparece ao lado do preço grande no topo do painel (`categoria.tsx`), não
 * mais dentro de cada card — é por isso que a miniatura some daqui.
 *
 * Selecionado: borda amarela CHAPADA (proposta aprovada 30/12/2026, "sem... brilho nem sombra...
 * também no cartão selecionado") — sem o halo (`boxShadow`) que o card usava antes.
 */
export const RideCategoryCard = memo(function RideCategoryCard({ name, priceLabel, selected, onPress, testID }: RideCategoryCardProps) {
  const accessibilityLabel = `${name}, ${priceLabel}`;
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const { large, lines } = useLargeText();

  return (
    <Pressable
      {...focusProps}
      {...radioSpaceKeyProps(onPress)}
      onPress={onPress}
      // Opção do `radiogroup` da P05: role `radio` + `aria-checked` DIRETO. O react-native-web 0.21 ignora
      // `accessibilityState` (o DOM saía sem estado e o leitor não sabia qual categoria estava escolhida); o RN 0.88 lê
      // `aria-checked` também no iOS/Android.
      accessibilityRole="radio"
      aria-checked={selected}
      accessibilityLabel={accessibilityLabel}
      style={[styles.pressable, large && styles.pressableWide, focusVisible && CARD_FOCUS_RING]}
      testID={testID}
    >
      <SurfaceRaised style={[styles.card, selected && styles.cardSelected]}>
        {selected ? (
          <View style={styles.checkBadge}>
            <Check size={13} color={theme.role.ctaText} strokeWidth={3} />
          </View>
        ) : null}
        <Text style={styles.name} numberOfLines={lines(1)}>
          {name}
        </Text>
        <Text style={styles.price} numberOfLines={lines(1)}>
          {priceLabel}
        </Text>
      </SurfaceRaised>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  // Metade da linha (gap do pai cobre o vão entre os dois) — 2 colunas, nunca 1 cheia.
  pressable: { flexBasis: '48%', flexGrow: 1 },
  pressableWide: { flexBasis: '100%' },
  card: {
    minHeight: theme.layout.touchTarget,
    borderRadius: theme.radius.lg,
    borderWidth: 1.5,
    // Borda iluminada de cima (direção de arte §4/§9 item 2).
    borderTopColor: theme.role.edgeTop,
    borderColor: theme.role.edgeBottom,
    padding: theme.spacing['3'],
    gap: theme.spacing['1'],
  },
  // Chapado (sem glow): borda 2pt amarela só. Fundo continua `gradient.surface.raised`
  // (SurfaceRaised é opaco; `backgroundColor` aqui não apareceria por baixo do gradiente).
  cardSelected: {
    borderWidth: 2,
    borderTopColor: theme.role.ctaBackground,
    borderColor: theme.role.ctaBackground,
  },
  checkBadge: {
    position: 'absolute',
    top: theme.spacing['2'],
    right: theme.spacing['2'],
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: theme.role.ctaBackground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: theme.role.textPrimary, ...textStyle('semibold', 'small') },
  price: { color: theme.role.textPrimary, ...textStyle('bold', 'body'), ...tabularNums },
});
