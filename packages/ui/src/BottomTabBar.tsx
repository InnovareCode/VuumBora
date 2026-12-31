import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '@vuumbora/tokens';
import { textStyle } from './typography';
import { FOCUS_RING_WIDTH, NO_BROWSER_OUTLINE, useKeyboardFocusRing } from './useFocusRing';

export interface BottomTabBarItem {
  readonly key: string;
  readonly label: string;
  /** Ícone já resolvido pelo app (lib de ícone é decisão do app, não da `ui`). */
  readonly icon: (props: { readonly active: boolean; readonly color: string }) => ReactNode;
  /** Contagem de não-lidos (ex.: mensagens). Omitir quando não houver nada pendente. */
  readonly badgeCount?: number;
  readonly onPress: () => void;
  readonly accessibilityLabel?: string;
}

export interface BottomTabBarProps {
  readonly items: readonly BottomTabBarItem[];
  readonly activeKey: string;
  /** Layout "mapa e painel": sem borda nem sombra, a barra é parte do fundo da tela. */
  readonly flat?: boolean;
  readonly testID?: string;
}

/** Navegação inferior fixa de 4 abas (ou menos). Ícone é injetado pelo app consumidor. */
export const BottomTabBar = memo(function BottomTabBar({ items, activeKey, flat = false, testID }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  // `tablist` em volta das abas: `role="tab"` sem dono não é uma aba para o leitor de tela (ARIA exige o pai).
  return (
    <View
      style={[styles.root, flat && styles.flat, { paddingBottom: Math.max(insets.bottom, theme.spacing['2']) }]}
      testID={testID}
      accessibilityRole="tablist"
    >
      {items.map((item) => (
        <TabButton key={item.key} item={item} active={item.key === activeKey} />
      ))}
    </View>
  );
});

// Anel de foco da aba: um contorno 2pt DENTRO da caixa, recuado 2pt da borda, desenhado por uma camada própria por CIMA de
// tudo (último filho). Não é o `outline` do `Pressable` como nos outros alvos, por duas coisas que moram nas bordas da aba e
// que um contorno do próprio `Pressable` não cobre: a marca amarela da aba ATIVA (3pt colada na base, mesma cor do anel) e o
// contador de não-lidas (círculo vermelho no canto de cima). Por baixo deles o anel sumia nesses trechos (medido: 64% e 88% da
// borda); por cima, e recuado, é contínuo. Dentro da caixa, e não fora: as abas dividem a largura toda e a barra encosta na base.
const FOCUS_INSET = 2;
const FOCUS_RING_LAYER = {
  position: 'absolute',
  top: FOCUS_INSET,
  right: FOCUS_INSET,
  bottom: FOCUS_INSET,
  left: FOCUS_INSET,
  borderWidth: FOCUS_RING_WIDTH,
  borderColor: theme.role.ctaBackground,
  borderRadius: theme.radius.md,
  pointerEvents: 'none',
} as const;
// A camada substitui o contorno padrão do navegador (que ficaria por baixo dela, em dobro, no Chromium): `NO_BROWSER_OUTLINE`.

interface TabButtonProps {
  readonly item: BottomTabBarItem;
  readonly active: boolean;
}

/** Uma aba. Componente à parte: cada uma tem o próprio estado de foco de teclado, e trocar o foco não renderiza as outras. */
const TabButton = memo(function TabButton({ item, active }: TabButtonProps) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const color = active ? theme.role.ctaBackground : theme.role.textMuted;
  return (
    <Pressable
      {...focusProps}
      onPress={item.onPress}
      accessibilityRole="tab"
      // `aria-selected`, e não `accessibilityState={{ selected }}`: o react-native-web 0.21 não traduz
      // `accessibilityState` para `aria-*` (achado da Íris, onda 5 — nenhuma aba tinha `aria-selected` no DOM, o leitor de
      // tela não sabia qual estava ativa). No iOS/Android o RN 0.88 lê `aria-selected` como o `selected` do estado.
      aria-selected={active}
      accessibilityLabel={item.accessibilityLabel ?? item.label}
      style={[styles.tab, focusVisible && NO_BROWSER_OUTLINE]}
    >
      <View style={styles.iconSlot}>
        {item.icon({ active, color })}
        {item.badgeCount && item.badgeCount > 0 ? (
          <View style={styles.badge} accessibilityLabel={`${item.badgeCount} não lidas`}>
            <Text style={styles.badgeText}>{item.badgeCount > 9 ? '9+' : item.badgeCount}</Text>
          </View>
        ) : null}
      </View>
      <Text style={[styles.label, { color }]} numberOfLines={1}>
        {item.label}
      </Text>
      {active ? <View style={styles.activeMark} /> : null}
      {focusVisible ? <View style={FOCUS_RING_LAYER} /> : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    minHeight: theme.layout.bottomNavigationHeight,
    borderTopWidth: 1,
    // Direção de arte §4/§9 item 6: superfície translúcida (surface.tabBar) + sombra
    // para cima (elevation.3) + borda superior em edgeBottom (não edgeTop — a luz
    // vem do conteúdo acima, não da própria barra).
    borderTopColor: theme.role.edgeBottom,
    backgroundColor: theme.role.tabBarSurface,
    boxShadow: theme.elevation['3'],
    paddingTop: theme.spacing['2'],
  },
  flat: { borderTopWidth: 0, backgroundColor: 'transparent', boxShadow: 'none', paddingTop: 0 },
  tab: {
    flex: 1,
    minHeight: theme.layout.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  iconSlot: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  label: textStyle('semibold', 'caption'),
  activeMark: {
    position: 'absolute',
    bottom: 0,
    width: 24,
    height: 3,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.role.ctaBackground,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -8,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: theme.role.dangerFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Fonte da marca (docs/visual-seis-regras.md "identidade própria") — sem sobrescrever fontSize/
  // lineHeight do `textStyle`: a escala de 4 tamanhos (§3) não tem o 10 que havia aqui antes.
  badgeText: { color: theme.role.textPrimary, ...textStyle('bold', 'caption') },
});
