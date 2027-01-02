import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MockBadge, SurfaceRaised, focusRingStyle, theme, textStyle, useKeyboardFocusRing, useLargeText } from '@vuumbora/ui';

/** Anel de foco de teclado em volta do atalho (G-22), no raio do cartão. */
const TILE_FOCUS_RING = focusRingStyle('outside', theme.radius.lg);

export interface QuickAccessItem {
  readonly key: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly onPress?: () => void;
  /** Quando o toque faz outra coisa que o rótulo não diz (ex.: salvar o endereço de casa). */
  readonly accessibilityLabel?: string;
  /** `true` quando o atalho ainda não existe de verdade — mostra `MockBadge`. */
  readonly mock?: boolean;
}

export interface QuickAccessGridProps {
  readonly items: readonly QuickAccessItem[];
}

/**
 * Linha de atalhos (Casa, Trabalho, Favoritos — ficha P03 §2/§11: a prancha tem 3, sem
 * subtítulo de endereço e sem "Agendar"). Chips BAIXOS (ícone + texto lado a lado, não ícone em
 * cima do texto) — proposta aprovada 30/12/2026: o ícone usa a MESMA cor do texto (nunca amarelo;
 * o amarelo é só do CTA). 1 linha de N colunas em qualquer largura (320 a 430).
 *
 * O rótulo não muda para "Salvar Casa" quando falta o endereço: em 320 px "Salvar Trabalho" seria cortado. Quem ouve a
 * tela recebe a diferença pelo `accessibilityLabel`.
 */
export const QuickAccessGrid = memo(function QuickAccessGrid({ items }: QuickAccessGridProps) {
  const { large } = useLargeText();
  return (
    <View style={[styles.row, large && styles.rowWrap]}>
      {items.map(({ key, ...item }) => (
        <QuickAccessButton key={key} {...item} large={large} />
      ))}
    </View>
  );
});

function QuickAccessButton({ label, icon, onPress, accessibilityLabel, mock, large }: Omit<QuickAccessItem, 'key'> & { readonly large: boolean }) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  return (
    <Pressable
      {...focusProps}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={mock ? `${label}, recurso de demonstração` : (accessibilityLabel ?? label)}
      style={[large ? styles.pressableWrap : styles.pressable, focusVisible && TILE_FOCUS_RING]}
    >
      {({ pressed }) => (
        <SurfaceRaised style={[styles.card, large && styles.cardWrap, pressed && styles.cardPressed]}>
          <View style={styles.icon}>{icon}</View>
          <Text style={styles.label} numberOfLines={1}>
            {label}
          </Text>
          {mock ? <MockBadge label="demo" /> : null}
        </SurfaceRaised>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: theme.spacing['2'] },
  // Letra grande: cada atalho com a largura do seu texto, e o que não couber desce.
  rowWrap: { flexWrap: 'wrap' },
  pressable: { flex: 1 },
  pressableWrap: { flexGrow: 1 },
  cardWrap: { paddingHorizontal: theme.spacing['3'] },
  card: {
    flexDirection: 'row',
    minHeight: theme.layout.touchTarget,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    // Borda iluminada de cima (direção de arte §4/§9 item 2). Fundo: item 6
    // (`gradient.surface.raised`, ver SurfaceRaised).
    borderTopColor: theme.role.edgeTop,
    borderColor: theme.role.edgeBottom,
    paddingVertical: theme.spacing['2'],
    // Preenchimento MÍNIMO (não `spacing['2']`): medido (Playwright, 320px) que "Favoritos" — a
    // mais longa das 3 — cortava com reticências na 3ª coluna (achado do dono, 30/12/2026). 3
    // colunas de ~90pt não sobram muito pro texto depois do ícone; cada ponto aqui conta.
    paddingHorizontal: theme.spacing['1'],
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  cardPressed: { opacity: 0.85 },
  icon: { width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  label: { color: theme.role.textPrimary, ...textStyle('semibold', 'caption') },
});
