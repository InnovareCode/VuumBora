import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Platform, ScrollView, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { theme, tokens } from '@vuumbora/tokens';
import { FadeIn } from './FadeIn';
import { useReducedMotion } from './useReducedMotion';

/** Margem do painel até as bordas (já seguras, `AppShell padded={false}` dentro da `SafeAreaView`) — ficha §1. */
const PANEL_EDGE = theme.spacing['2'];
/** Margem dos controles flutuantes do topo — ficha §1 ("margem 16"). */
const TOP_EDGE = theme.spacing['4'];
/**
 * Teto da área que ROLA dentro do painel — o painel tem a altura do conteúdo (ficha §1), mas sem
 * teto um painel muito alto cobriria o mapa inteiro. Mesma proporção já usada pelas molduras que
 * este componente substitui (`RideMapLayout`/`RouteMapBanner`: mapa ~45% da janela, painel o
 * resto) — a ação principal (`footer`) fica DEPOIS da rolagem, nunca dentro dela, e por isso nunca
 * é cortada por este teto.
 */
const PANEL_SCROLL_MAX_RATIO = 0.55;
/** Menor área de rolagem do painel: com letra enorme em tela pequena, topo e painel não cabem juntos e ela ainda precisa existir. */
const PANEL_SCROLL_MIN = 120;
/** Janela tão baixa só existe com zoom ou letra de ~200%: aí o painel deixa uma faixa livre para os créditos e o botão do mapa. */
export const CRAMPED_WINDOW_HEIGHT = 480;
const MAP_STRIP_HEIGHT = theme.layout.touchTarget + theme.spacing['3'];
/** Alça com as margens dela (`styles.handle`). */
const HANDLE_HEIGHT = theme.layout.sheetHandleHeight + theme.spacing['3'] + theme.spacing['1'];
/** Quanto o painel sobe na primeira vez que aparece. */
const PANEL_ENTER_RISE = theme.spacing['6'];
/** A medida nova chega logo depois da troca de fase; passado isso, a altura mudou por outro motivo. */
const PHASE_LAYOUT_WINDOW_MS = 400;
const PANEL_EASE = Easing.bezier(...theme.motion.easing.out);
const USE_NATIVE_DRIVER = Platform.OS !== 'web';

export interface MapFrameProps {
  /** Descreve o que o mapa mostra de verdade — repassado para a camada do mapa (`accessibilityRole="image"`). */
  readonly mapAccessibilityLabel: string;
  /** `RideRouteMap` (ou o próprio "Mapa indisponível" dele sem token) — nunca remontado entre fases por quem chama. */
  readonly mapBackground: ReactNode;
  /** Controles flutuantes do topo (menu+busca+sino, voltar+destino...) — ficha §1/§4: margem 16, vidro `glassOnMap`. */
  readonly topContent?: ReactNode;
  /** Conteúdo do painel que PODE rolar (título, avisos, cartões) — ficha §2. */
  readonly children: ReactNode;
  /** Ação fixa do painel, sempre visível (ficha §1: "a ação principal fica sempre visível"). */
  readonly footer?: ReactNode;
  /**
   * Botão(ões) flutuantes sobre o MAPA (ex. "centralizar no meu local") — ancorados no canto
   * inferior direito, erguidos por cima do painel (a altura REAL dele, medida por dentro).
   */
  readonly mapFloatingControls?: ReactNode;
  /** Altura REAL do painel (handle + rolagem visível + rodapé) — para quem enquadra pinos (ficha §8). */
  readonly onPanelHeightChange?: (height: number) => void;
  /** Altura REAL dos controles do topo — mesmo motivo acima, lado de cima do mapa. */
  readonly onTopHeightChange?: (height: number) => void;
  /**
   * Fase do conteúdo (ex.: buscando, a caminho). Quando muda, o conteúdo entra suave e, se o painel cresceu, a borda de
   * cima SOBE do tamanho antigo para o novo em vez de saltar. O mapa não participa: nunca remonta.
   */
  readonly phaseKey?: string;
  readonly testID?: string;
}

/**
 * Moldura única dos apps para telas com mapa (`docs/layout-mapa-painel.md`, aprovado pelo
 * dono em 30/12/2026): mapa em tela cheia atrás de tudo, controles flutuantes no topo, painel único
 * flutuante embaixo (8 das bordas, raio 36, alça 36×4). Substitui `RideMapLayout` (corrida),
 * `RouteMapBanner` (categoria/confirmação) e `HomeMapPreview` (início) — uma moldura só para as
 * telas de corrida dos dois apps, cada uma decidindo o PRÓPRIO conteúdo do topo/painel.
 *
 * Não decide hierarquia de conteúdo (título/subtítulo/botão amarelo, ficha §2): isso é de quem
 * monta `children`/`footer`. Só resolve a CHAPA: tamanho, vidro, raio, rolagem.
 */
export const MapFrame = memo(function MapFrame({
  mapAccessibilityLabel,
  mapBackground,
  topContent,
  children,
  footer,
  mapFloatingControls,
  onPanelHeightChange,
  onTopHeightChange,
  phaseKey = 'panel',
  testID,
}: MapFrameProps) {
  const { height: windowHeight } = useWindowDimensions();
  const [panelHeight, setPanelHeight] = useState(0);
  const [rootHeight, setRootHeight] = useState(0);
  const [topHeight, setTopHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);

  // O painel nunca passa por cima dos controles do topo: com zoom ou letra de 200% o teto proporcional sozinho os cobria.
  const mapStrip = windowHeight < CRAMPED_WINDOW_HEIGHT ? MAP_STRIP_HEIGHT : theme.spacing['2'];
  const freeHeight =
    (rootHeight || windowHeight) - (topHeight > 0 ? TOP_EDGE + topHeight : 0) - mapStrip - PANEL_EDGE - HANDLE_HEIGHT - footerHeight;
  const scrollMaxHeight = Math.min(Math.round(windowHeight * PANEL_SCROLL_MAX_RATIO), Math.max(freeHeight, PANEL_SCROLL_MIN));

  const reducedMotion = useReducedMotion();
  const panelShift = useRef(new Animated.Value(PANEL_ENTER_RISE)).current;
  const lastHeight = useRef(0);
  const phaseChangedAt = useRef(0);

  function settlePanel() {
    Animated.timing(panelShift, {
      toValue: 0,
      duration: theme.motion.duration.panel,
      easing: PANEL_EASE,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }

  useEffect(() => {
    phaseChangedAt.current = Date.now();
  }, [phaseKey]);

  useEffect(() => {
    if (reducedMotion) panelShift.setValue(0);
  }, [reducedMotion, panelShift]);

  function handlePanelLayout(event: LayoutChangeEvent) {
    const height = Math.round(event.nativeEvent.layout.height);
    // Só a fase move o painel: um aviso que aparece no meio do conteúdo (rede caiu) não pode balançar a tela. Encolher
    // também não anima — deslocar para cima deixaria um vão embaixo do painel.
    const grew = height - lastHeight.current;
    if (lastHeight.current === 0) {
      settlePanel();
    } else if (grew > 0 && !reducedMotion && Date.now() - phaseChangedAt.current < PHASE_LAYOUT_WINDOW_MS) {
      panelShift.setValue(grew);
      settlePanel();
    }
    lastHeight.current = height;
    setPanelHeight(height);
    onPanelHeightChange?.(height);
  }

  function handleTopLayout(event: LayoutChangeEvent) {
    const height = Math.round(event.nativeEvent.layout.height);
    setTopHeight(height);
    onTopHeightChange?.(height);
  }

  return (
    <View style={styles.root} testID={testID} onLayout={(event) => setRootHeight(Math.round(event.nativeEvent.layout.height))}>
      <View style={StyleSheet.absoluteFill} accessibilityRole="image" accessibilityLabel={mapAccessibilityLabel}>
        {mapBackground}
      </View>

      {topContent ? (
        <View style={styles.topLayer} pointerEvents="box-none" onLayout={handleTopLayout}>
          {topContent}
        </View>
      ) : null}

      {mapFloatingControls ? (
        <View style={[styles.mapFloatingLayer, { bottom: panelHeight + PANEL_EDGE + theme.spacing['3'] }]} pointerEvents="box-none">
          {mapFloatingControls}
        </View>
      ) : null}

      <Animated.View
        style={[styles.panel, { transform: [{ translateY: panelShift }] }]}
        onLayout={handlePanelLayout}
        testID={testID ? `${testID}-panel` : undefined}
      >
        <View style={styles.handle} accessibilityElementsHidden importantForAccessibility="no" />
        <ScrollView
          style={{ maxHeight: scrollMaxHeight }}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <FadeIn key={phaseKey} rise={0} style={styles.phase}>
            {children}
          </FadeIn>
        </ScrollView>
        {footer ? (
          <View style={styles.footer} onLayout={(event) => setFooterHeight(Math.round(event.nativeEvent.layout.height))}>
            {footer}
          </View>
        ) : null}
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  // O painel entra vindo de baixo: sem isto a parte ainda fora da tela criaria rolagem no navegador.
  root: { flex: 1, overflow: 'hidden', backgroundColor: tokens.color.map.land },
  topLayer: {
    position: 'absolute',
    top: TOP_EDGE,
    left: TOP_EDGE,
    right: TOP_EDGE,
    gap: theme.spacing['3'],
  },
  mapFloatingLayer: {
    position: 'absolute',
    right: theme.spacing['4'],
    alignItems: 'flex-end',
  },
  panel: {
    position: 'absolute',
    left: PANEL_EDGE,
    right: PANEL_EDGE,
    bottom: PANEL_EDGE,
    borderRadius: tokens.radius.panel,
    backgroundColor: tokens.color.overlay.glassPanel,
    // Chapado, sem sombra (proposta aprovada 30/12/2026, "sem... brilho nem sombra... também no
    // painel") — o vidro quase opaco (`glassPanel`) já separa o painel do mapa por cor, sem precisar
    // de elevação.
    overflow: 'hidden',
  },
  handle: {
    alignSelf: 'center',
    width: theme.layout.sheetHandleWidth,
    height: theme.layout.sheetHandleHeight,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.role.borderControl,
    marginTop: theme.spacing['3'],
    marginBottom: theme.spacing['1'],
  },
  scrollContent: {
    paddingHorizontal: theme.spacing['4'],
    paddingBottom: theme.spacing['4'],
  },
  phase: { gap: theme.spacing['4'] },
  footer: {
    paddingHorizontal: theme.spacing['4'],
    paddingTop: theme.spacing['3'],
    paddingBottom: theme.spacing['4'],
    gap: theme.spacing['3'],
  },
});
