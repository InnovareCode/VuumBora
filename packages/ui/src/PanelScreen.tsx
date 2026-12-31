import { memo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { theme, tokens } from '@vuumbora/tokens';
import { GlassIconButton } from './GlassIconButton';
import { SCROLL_FOCUS_RING, useScrollFocusRing, WEB_SCROLL_PADDING } from './scrollFocusRing';
import { textStyle } from './typography';
import { NO_BROWSER_OUTLINE } from './useFocusRing';
import { useKeyboardHeight } from './useKeyboardHeight';

/** Abaixo desta altura o título vai para a linha do voltar: em 568 de altura ele tomaria o lugar da lista. */
const SHORT_WINDOW_HEIGHT = 700;
/** Com o teclado aberto e menos que isto de altura livre, a ação do pé rola junto: fixa, ela esconderia o campo. */
const FIXED_FOOTER_MIN_HEIGHT = 420;

export interface PanelScreenProps {
  readonly title: string;
  /** Linha de apoio (16, `textSecondary`) sob o título. */
  readonly support?: string;
  readonly onBack?: (() => void) | undefined;
  /** Ocupa o lugar do voltar quando a tela não tem para onde voltar (selo de sucesso, por exemplo). */
  readonly leading?: ReactNode;
  /** Ação do canto oposto ao voltar (`GlassIconButton`). */
  readonly rightSlot?: ReactNode;
  /** Força o título na linha do voltar (teclado aberto, por exemplo). Padrão: só em janela baixa. */
  readonly compact?: boolean;
  /** Conteúdo entre o título e o painel que não rola (campos da busca, filtros). */
  readonly top?: ReactNode;
  readonly children: ReactNode;
  /** Ação principal, fixa no pé do painel. */
  readonly footer?: ReactNode;
  /** Aviso curto por cima do painel, logo acima do pé (`Toast`). */
  readonly overlay?: ReactNode;
  /** Barra de abas (`BottomTabBar flat`), fora do painel e de borda a borda. */
  readonly tabBar?: ReactNode;
  readonly testID?: string;
}

/**
 * Tela SEM mapa da família "mapa e painel" (`docs/layout-mapa-painel.md`): voltar em disco, título 28 à esquerda e um
 * painel só (raio 36, a 8 das bordas) que rola por dentro, com a ação principal fixa no pé. Substitui o par
 * `AppShell` + `ScreenHeader` + cartões soltos nas telas que adotam o layout novo.
 */
export const PanelScreen = memo(function PanelScreen({
  title,
  support,
  onBack,
  leading,
  rightSlot,
  compact = false,
  top,
  children,
  footer,
  overlay,
  tabBar,
  testID,
}: PanelScreenProps) {
  const { height } = useWindowDimensions();
  // Não usar SafeAreaView aqui: no Android, logo após `router.replace`, ela mede no meio da troca e fica sem margem nenhuma.
  const insets = useSafeAreaInsets();
  const scrollFocus = useScrollFocusRing();
  const inline = compact || height < SHORT_WINDOW_HEIGHT;
  const keyboardHeight = useKeyboardHeight();
  const footerScrolls = keyboardHeight > 0 && height - keyboardHeight < FIXED_FOOTER_MIN_HEIGHT;

  return (
    <View
      style={[
        styles.root,
        // Com abas, a margem segura de baixo é da própria barra.
        { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: tabBar ? 0 : insets.bottom },
      ]}
      testID={testID}
    >
      <View style={[styles.column, keyboardHeight > 0 ? { paddingBottom: keyboardHeight } : undefined]}>
        <View style={styles.header}>
          {inline || onBack || leading || rightSlot ? (
            <View style={styles.bar}>
              {onBack ? (
                <GlassIconButton onPress={onBack} accessibilityLabel="Voltar" {...(testID ? { testID: `${testID}-back` } : {})}>
                  <ChevronLeft size={22} color={theme.role.textPrimary} strokeWidth={1.75} />
                </GlassIconButton>
              ) : (
                leading
              )}
              {inline ? (
                <Text style={styles.titleInline} accessibilityRole="header" numberOfLines={2}>
                  {title}
                </Text>
              ) : (
                <View style={styles.fill} />
              )}
              {rightSlot}
            </View>
          ) : null}
          {inline ? null : (
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
          )}
          {support ? <Text style={styles.support}>{support}</Text> : null}
          {top}
        </View>

        <View style={styles.panel}>
          <ScrollView
            {...scrollFocus.scrollProps}
            style={[styles.scroll, WEB_SCROLL_PADDING, scrollFocus.ring ? NO_BROWSER_OUTLINE : undefined]}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
          >
            {children}
            {footer && footerScrolls ? <View style={styles.footerInScroll}>{footer}</View> : null}
          </ScrollView>
          {overlay ? (
            <View style={styles.overlayAnchor}>
              <View style={styles.overlay} pointerEvents="box-none">
                {overlay}
              </View>
            </View>
          ) : null}
          {footer && !footerScrolls ? <View style={styles.footer}>{footer}</View> : null}
          {scrollFocus.ring ? (
            <View style={[styles.focusFrame, { top: scrollFocus.ring.y, height: scrollFocus.ring.height }]}>
              <View style={[SCROLL_FOCUS_RING, styles.focusRing]} />
            </View>
          ) : null}
        </View>
      </View>
      {tabBar}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.role.screen },
  column: { flex: 1, width: '100%', maxWidth: theme.layout.contentMaxWidth, alignSelf: 'center' },
  header: { paddingHorizontal: theme.spacing['4'], paddingTop: theme.spacing['4'], paddingBottom: theme.spacing['4'], gap: theme.spacing['3'] },
  bar: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'], minHeight: theme.layout.touchTarget },
  fill: { flex: 1 },
  title: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), letterSpacing: -0.4 },
  titleInline: { flex: 1, color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  support: { color: theme.role.textSecondary, ...textStyle('regular', 'body'), marginTop: -theme.spacing['2'] },
  panel: {
    flex: 1,
    marginHorizontal: theme.spacing['2'],
    marginBottom: theme.spacing['2'],
    borderRadius: tokens.radius.panel,
    backgroundColor: theme.role.surface,
    overflow: 'hidden',
  },
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1, padding: theme.spacing['4'], gap: theme.spacing['4'] },
  focusFrame: { position: 'absolute', left: 0, right: 0, pointerEvents: 'none' },
  focusRing: { borderRadius: tokens.radius.panel },
  overlayAnchor: { height: 0 },
  overlay: { position: 'absolute', left: 0, right: 0, bottom: theme.spacing['3'] },
  footerInScroll: { gap: theme.spacing['3'] },
  footer: { paddingHorizontal: theme.spacing['4'], paddingTop: theme.spacing['3'], paddingBottom: theme.spacing['4'], gap: theme.spacing['3'] },
});
