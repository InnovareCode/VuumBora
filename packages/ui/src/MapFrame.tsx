import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type PanResponderGestureState,
} from 'react-native';
import { theme, tokens } from '@vuumbora/tokens';
import { FadeIn } from './FadeIn';
import { useReducedMotion } from './useReducedMotion';
import { useKeyboardFocusRing, focusRingStyle } from './useFocusRing';
import { dragProgress, nextCollapsedAfterRelease } from './collapsePanelGesture';

/** Margem do painel até as bordas (já seguras, `AppShell padded={false}` dentro da `SafeAreaView`) — ficha §1. */
const PANEL_EDGE = theme.spacing['2'];
/**
 * Vão ENTRE as peças de vidro flutuantes (docs/visual-seis-regras.md §5, pedido do dono em
 * 31/12/2026: "o cartão grande vira duas ou três peças... separadas por 8"). Quando há `footer`, ele
 * vira uma peça de vidro PRÓPRIA (preço/ação), abaixo da peça principal (número e trajeto) — nunca
 * dentro do mesmo retângulo.
 */
const PANEL_GAP = theme.spacing['2'];
/** Margem dos controles flutuantes do topo — ficha §1 ("margem 16"). */
const TOP_EDGE = theme.spacing['4'];
/**
 * Teto da área que ROLA dentro do painel — o painel tem a altura do conteúdo (ficha §1), mas sem
 * teto um painel muito alto cobriria o mapa inteiro. A ação principal (`footer`) fica DEPOIS da
 * rolagem, nunca dentro dela, e por isso nunca é cortada por este teto.
 *
 * Janela baixa usa um teto menor (31/12/2026): em P05 a 320×568, com 0,55 o painel passava da área que o
 * `clampFitPadding` reserva para o mapa, e passageiro e carros nasciam atrás dele. Em janela normal o teto
 * continua 0,55: com 0,38 em todas, a forma de pagamento da P05 sumia da primeira vista em 390×844.
 */
const PANEL_SCROLL_MAX_RATIO = 0.55;
const PANEL_SCROLL_MAX_RATIO_SHORT = 0.38;
/** Mesmo corte de janela baixa das telas (`shortWindow`). */
const SHORT_WINDOW_HEIGHT = 700;
/** Menor área de rolagem do painel: com letra enorme em tela pequena, topo e painel não cabem juntos e ela ainda precisa existir. */
const PANEL_SCROLL_MIN = 120;
/** Janela tão baixa só existe com zoom ou letra de ~200%: aí o painel deixa uma faixa livre para os créditos e o botão do mapa. */
export const CRAMPED_WINDOW_HEIGHT = 480;
const MAP_STRIP_HEIGHT = theme.layout.touchTarget + theme.spacing['3'];
/** Alça com as margens dela (`styles.handle`) — slot DECORATIVO, usado quando `collapsible` é falso. */
const HANDLE_HEIGHT = theme.layout.sheetHandleHeight + theme.spacing['3'] + theme.spacing['1'];
/** Quanto o painel sobe na primeira vez que aparece. */
const PANEL_ENTER_RISE = theme.spacing['6'];
/** A medida nova chega logo depois da troca de fase; passado isso, a altura mudou por outro motivo. */
const PHASE_LAYOUT_WINDOW_MS = 400;
const PANEL_EASE = Easing.bezier(...theme.motion.easing.out);
/** Abre/fecha o painel recolhível com a MESMA curva de "painel inferior abre/fecha" do token (`duration.panel`). */
const SHEET_EASE = Easing.bezier(...theme.motion.easing.inOut);
const USE_NATIVE_DRIVER = Platform.OS !== 'web';
/**
 * Alvo de toque da alça quando ela vira botão (recolher/expandir) — maior que `theme.layout.touchTarget`
 * (44) por pedido explícito do dono para esta interação. `hitSlop` sozinho não basta (RNW não cresce o
 * retângulo medido, ver memória `bug_touch_target_hitslop_insuficiente`): o próprio elemento mede 48.
 */
const HANDLE_TOUCH_TARGET = 48;
/** Slot da alça quando ela é tocável — maior que o decorativo (`HANDLE_HEIGHT`) para caber o alvo de 48. */
const HANDLE_INTERACTIVE_HEIGHT = Math.max(HANDLE_TOUCH_TARGET, HANDLE_HEIGHT);
/** Abaixo disso, um toque na alça é tratado como TOQUE (alterna), não como arrasto. */
const COLLAPSE_TAP_SLOP = 6;
/** Velocidade (px/ms) acima da qual o solte decide pela direção do gesto, mesmo sem cruzar a metade do caminho. */
const COLLAPSE_FLING_VELOCITY = 0.5;
/** Altura do corpo recolhido antes da primeira medição real (1ª vez que a pessoa recolhe nesta sessão). */
const DEFAULT_COLLAPSED_BODY_HEIGHT = theme.layout.touchTarget + theme.spacing['4'];

interface MapFrameBaseProps {
  /** Descreve o que o mapa mostra de verdade — repassado para a camada do mapa (`accessibilityRole="image"`). */
  readonly mapAccessibilityLabel: string;
  /** `RideRouteMap` (ou o próprio "Mapa indisponível" dele sem token) — nunca remontado entre fases por quem chama. */
  readonly mapBackground: ReactNode;
  /** Controles flutuantes do topo (menu+busca+sino, voltar+destino...) — ficha §1/§4: margem 16, vidro `glassOnMap`. */
  readonly topContent?: ReactNode;
  /** Conteúdo do painel que PODE rolar (título, avisos, cartões) — ficha §2. Some quando o painel está recolhido. */
  readonly children: ReactNode;
  /** Ação fixa do painel, sempre visível (ficha §1: "a ação principal fica sempre visível"). Some quando recolhido. */
  readonly footer?: ReactNode;
  /**
   * Botão(ões) flutuantes sobre o MAPA (ex. "centralizar no meu local") — ancorados no canto
   * inferior direito, erguidos por cima do painel (a altura REAL dele, medida por dentro).
   */
  readonly mapFloatingControls?: ReactNode;
  /** Altura REAL do painel (alça + conteúdo visível no momento — recolhido ou não) — para quem enquadra pinos (ficha §8). */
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
 * Recolhimento do painel — desligado por padrão (as 4 telas de corrida continuam exatamente como
 * eram). Quando ligado, a alça vira um botão de verdade (arrasta OU toca) e a pessoa que chama
 * decide o que cabe recolhido (`collapsedContent`) — ex.: só o estado e a chave, na Home do
 * motorista. Controlado por fora (`collapsed`/`onCollapsedChange`) de propósito: "a escolha dura
 * enquanto o app está aberto" é um fato que sobrevive a esta tela remontar (troca de aba), então
 * mora num estado compartilhado de quem chama, não aqui dentro.
 */
type MapFrameCollapseProps =
  | {
      readonly collapsible?: false;
      readonly collapsed?: never;
      readonly onCollapsedChange?: never;
      readonly collapsedContent?: never;
    }
  | {
      readonly collapsible: true;
      /** Estado de fora — ver nota do tipo acima. */
      readonly collapsed: boolean;
      readonly onCollapsedChange: (collapsed: boolean) => void;
      /** O que o painel mostra recolhido (ex.: só título+chave) — sem rolagem, sem rodapé. */
      readonly collapsedContent: ReactNode;
    };

export type MapFrameProps = MapFrameBaseProps & MapFrameCollapseProps;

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
export const MapFrame = memo(function MapFrame(props: MapFrameProps) {
  const {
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
    collapsible = false,
    collapsed = false,
    onCollapsedChange,
    collapsedContent,
  } = props;
  const { height: windowHeight } = useWindowDimensions();
  const [panelHeight, setPanelHeight] = useState(0);
  const [rootHeight, setRootHeight] = useState(0);
  const [topHeight, setTopHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);

  // O painel nunca passa por cima dos controles do topo: com zoom ou letra de 200% o teto proporcional sozinho os cobria.
  const mapStrip = windowHeight < CRAMPED_WINDOW_HEIGHT ? MAP_STRIP_HEIGHT : theme.spacing['2'];
  // Com `footer`, ele agora é uma peça própria (§5): soma o vão extra entre as duas peças (`PANEL_GAP`).
  const freeHeight =
    (rootHeight || windowHeight) -
    (topHeight > 0 ? TOP_EDGE + topHeight : 0) -
    mapStrip -
    PANEL_EDGE -
    HANDLE_HEIGHT -
    footerHeight -
    (!collapsible && footer ? PANEL_GAP : 0);
  const scrollMaxHeight = Math.min(Math.round(windowHeight * (windowHeight < SHORT_WINDOW_HEIGHT ? PANEL_SCROLL_MAX_RATIO_SHORT : PANEL_SCROLL_MAX_RATIO)), Math.max(freeHeight, PANEL_SCROLL_MIN));

  const reducedMotion = useReducedMotion();
  const panelShift = useRef(new Animated.Value(PANEL_ENTER_RISE)).current;
  const lastHeight = useRef(0);
  const phaseChangedAt = useRef(0);
  const { focusVisible, focusProps } = useKeyboardFocusRing();

  function settlePanel() {
    Animated.timing(panelShift, {
      toValue: 0,
      duration: theme.motion.duration.panel,
      easing: PANEL_EASE,
      // Painel que recolhe anima a altura em JS na MESMA view: misturar com o driver nativo derruba o app no Android.
      useNativeDriver: USE_NATIVE_DRIVER && !collapsible,
    }).start();
  }

  useEffect(() => {
    phaseChangedAt.current = Date.now();
  }, [phaseKey]);

  useEffect(() => {
    if (reducedMotion) panelShift.setValue(0);
  }, [reducedMotion, panelShift]);

  // Total ocupado de baixo para cima (quem enquadra pinos/atribuição do Mapbox mede DAQUI, não só da peça
  // principal): com `footer`, ele é uma peça de vidro separada, abaixo desta — soma a altura dela + o vão.
  // Num EFFECT (não dentro do `onLayout`): a peça principal e a do rodapé medem a SI MESMAS em momentos
  // diferentes, e o fechamento (closure) de `handlePanelLayout` capturava `footerHeight` do render em que
  // foi criado — quando a peça principal mede antes da do rodapé (comum: ela não depende do rodapé pra
  // mudar de tamanho, então só mede UMA vez), essa captura ficava presa em 0 para sempre, e a atribuição do
  // Mapbox subia de menos do que devia e ficava atrás do painel (achado real, captura 31/12/2026).
  useEffect(() => {
    if (collapsible) return; // o recolhível reporta a própria altura via `handle*BodyLayout`, abaixo.
    onPanelHeightChange?.(panelHeight + (footer ? footerHeight + PANEL_GAP : 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onPanelHeightChange` é `setState` do chamador (estável); incluir recriaria o efeito sem necessidade.
  }, [collapsible, panelHeight, footerHeight, footer]);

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
  }

  function handleTopLayout(event: LayoutChangeEvent) {
    const height = Math.round(event.nativeEvent.layout.height);
    setTopHeight(height);
    onTopHeightChange?.(height);
  }

  /** A peça de vidro do `footer` (só existe fora do `collapsible`, ver JSX) — o total combinado é
   * reportado pelo `useEffect` acima, não aqui (ver o comentário dele). */
  function handleFooterPieceLayout(event: LayoutChangeEvent) {
    setFooterHeight(Math.round(event.nativeEvent.layout.height));
  }

  // --- Recolhimento (só existe de verdade quando `collapsible`) ---------------------------------
  const [expandedBodyHeight, setExpandedBodyHeight] = useState(0);
  const [collapsedBodyHeight, setCollapsedBodyHeight] = useState(DEFAULT_COLLAPSED_BODY_HEIGHT);
  const [activeCollapsed, setActiveCollapsed] = useState(collapsed);
  const collapseAnim = useRef(new Animated.Value(collapsed ? 1 : 0)).current;
  const collapsedRef = useRef(collapsed);
  const progressRef = useRef(collapsed ? 1 : 0);
  const expandedBodyHeightRef = useRef(expandedBodyHeight);
  const collapsedBodyHeightRef = useRef(collapsedBodyHeight);
  const dragMoved = useRef(false);
  const dragStartProgress = useRef(0);
  expandedBodyHeightRef.current = expandedBodyHeight;
  collapsedBodyHeightRef.current = collapsedBodyHeight;

  // Toda lógica abaixo lê SEMPRE a última versão via ref — o `PanResponder` é criado uma única vez
  // (ver `useRef` mais abaixo) e closures antigas não enxergariam estado novo (achado real: sem isto,
  // arrastar duas vezes usava a altura medida na primeira).
  const commitCollapseRef = useRef<(next: boolean) => void>(() => {});
  commitCollapseRef.current = function commitCollapse(next: boolean) {
    collapsedRef.current = next;
    setActiveCollapsed(next);
    const toValue = next ? 1 : 0;
    const report = () => onPanelHeightChange?.(HANDLE_INTERACTIVE_HEIGHT + (next ? collapsedBodyHeightRef.current : expandedBodyHeightRef.current));
    if (reducedMotion) {
      collapseAnim.setValue(toValue);
      progressRef.current = toValue;
      report();
    } else {
      Animated.timing(collapseAnim, { toValue, duration: theme.motion.duration.panel, easing: SHEET_EASE, useNativeDriver: false }).start(
        ({ finished }) => {
          if (finished) report();
        },
      );
    }
    onCollapsedChange?.(next);
  };

  useEffect(() => {
    const id = collapseAnim.addListener(({ value }) => {
      progressRef.current = value;
    });
    return () => collapseAnim.removeListener(id);
  }, [collapseAnim]);

  // Reabre/recolhe por fora (ex.: um alerta chegou com o painel recolhido) — só reage quando o valor
  // de fato veio de fora; o próprio gesto já aplicou a animação antes do `onCollapsedChange` ecoar aqui.
  useEffect(() => {
    if (!collapsible || collapsed === collapsedRef.current) return;
    commitCollapseRef.current(collapsed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed, collapsible]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: (_evt: GestureResponderEvent, gesture: PanResponderGestureState) => Math.abs(gesture.dy) > 2,
      onPanResponderGrant: () => {
        dragMoved.current = false;
        dragStartProgress.current = progressRef.current;
      },
      onPanResponderMove: (_evt: GestureResponderEvent, gesture: PanResponderGestureState) => {
        if (Math.abs(gesture.dy) > COLLAPSE_TAP_SLOP || Math.abs(gesture.dx) > COLLAPSE_TAP_SLOP) dragMoved.current = true;
        const distance = expandedBodyHeightRef.current - collapsedBodyHeightRef.current;
        const next = dragProgress(dragStartProgress.current, gesture.dy, distance);
        progressRef.current = next;
        collapseAnim.setValue(next);
      },
      onPanResponderRelease: (_evt: GestureResponderEvent, gesture: PanResponderGestureState) => {
        commitCollapseRef.current(
          nextCollapsedAfterRelease({
            dragMoved: dragMoved.current,
            progress: progressRef.current,
            velocityY: gesture.vy,
            currentlyCollapsed: collapsedRef.current,
            flingVelocity: COLLAPSE_FLING_VELOCITY,
          }),
        );
      },
      // Outro responder (ex.: rolagem) tomou o gesto no meio do arrasto: interrompe e assenta no lado
      // mais perto, em vez de deixar a alça num meio-termo parado.
      onPanResponderTerminate: () => {
        commitCollapseRef.current(progressRef.current > 0.5);
      },
    }),
  ).current;

  function handleExpandedBodyLayout(event: LayoutChangeEvent) {
    const height = Math.round(event.nativeEvent.layout.height);
    const grew = height - lastHeight.current;
    if (lastHeight.current === 0) {
      settlePanel();
    } else if (grew > 0 && !reducedMotion && Date.now() - phaseChangedAt.current < PHASE_LAYOUT_WINDOW_MS) {
      panelShift.setValue(grew);
      settlePanel();
    }
    lastHeight.current = height;
    setExpandedBodyHeight(height);
    if (!collapsedRef.current) onPanelHeightChange?.(HANDLE_INTERACTIVE_HEIGHT + height);
  }

  function handleCollapsedBodyLayout(event: LayoutChangeEvent) {
    const height = Math.round(event.nativeEvent.layout.height);
    setCollapsedBodyHeight(height);
    if (collapsedRef.current) onPanelHeightChange?.(HANDLE_INTERACTIVE_HEIGHT + height);
  }

  function handleHandleKeyPress(event: { key: string; preventDefault: () => void }) {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      commitCollapseRef.current(!collapsedRef.current);
    }
  }

  // `onKeyDown` existe no react-native-web mas não no tipo de `View` do react-native — mesmo recurso
  // já usado em `ConsentCheckbox`/`ListRow` (ver ali o porquê).
  const handleKeyDownProps = Platform.OS === 'web' ? ({ onKeyDown: handleHandleKeyPress } as object) : {};

  const hasMeasuredExpanded = expandedBodyHeight > 0;
  const collapseHeightAnim = Animated.add(
    HANDLE_INTERACTIVE_HEIGHT,
    collapseAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [Math.max(expandedBodyHeight, 1), Math.max(collapsedBodyHeight, 1)],
    }),
  );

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
        <View
          style={[
            styles.mapFloatingLayer,
            { bottom: panelHeight + (!collapsible && footer ? footerHeight + PANEL_GAP : 0) + PANEL_EDGE + theme.spacing['2'] },
          ]}
          pointerEvents="box-none"
        >
          {mapFloatingControls}
        </View>
      ) : null}

      {collapsible ? (
        <Animated.View
          style={[styles.panel, { transform: [{ translateY: panelShift }] }, hasMeasuredExpanded ? { height: collapseHeightAnim } : null]}
          testID={testID ? `${testID}-panel` : undefined}
        >
          <View
            {...panResponder.panHandlers}
            {...focusProps}
            {...handleKeyDownProps}
            accessible
            accessibilityRole="button"
            accessibilityLabel={activeCollapsed ? 'Expandir painel' : 'Recolher painel'}
            // RNW ignora `accessibilityState` (ver memória `bug_rnw_accessibilitystate_nao_vira_aria`) — `aria-expanded`
            // direto é o que de fato vira atributo no DOM.
            aria-expanded={!activeCollapsed}
            onAccessibilityTap={() => commitCollapseRef.current(!collapsedRef.current)}
            style={[styles.handleTouchArea, focusVisible ? FOCUS_RING : null]}
            testID={testID ? `${testID}-handle` : undefined}
          >
            <View style={styles.handle} />
          </View>
          {activeCollapsed ? (
            <View style={styles.collapsedBody} onLayout={handleCollapsedBodyLayout}>
              {collapsedContent}
            </View>
          ) : (
            <View onLayout={handleExpandedBodyLayout}>
              <ScrollView style={{ maxHeight: scrollMaxHeight }} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
                <FadeIn key={phaseKey} rise={0} style={styles.phase}>
                  {children}
                </FadeIn>
              </ScrollView>
              {footer ? (
                <View style={styles.footer} onLayout={(event) => setFooterHeight(Math.round(event.nativeEvent.layout.height))}>
                  {footer}
                </View>
              ) : null}
            </View>
          )}
        </Animated.View>
      ) : (
        <>
          {/* Peça PRINCIPAL (docs/visual-seis-regras.md §5): número e trajeto — rola por dentro se precisar. Quando há
              `footer`, ele vira peça própria abaixo (nunca o mesmo retângulo): o vão `PANEL_GAP` empurra esta peça para
              cima da peça do rodapé. */}
          <Animated.View
            style={[styles.panel, { transform: [{ translateY: panelShift }] }, footer ? { bottom: PANEL_EDGE + footerHeight + PANEL_GAP } : null]}
            onLayout={handlePanelLayout}
            testID={testID ? `${testID}-panel` : undefined}
          >
            {/* Sem `collapsible` a alça não recolhe nada — some em vez de prometer o que não faz (pedido do dono, 30/12/2026).
                O espaço dela fica como vão em branco: a mesma respiração de sempre entre o topo do painel e o conteúdo. */}
            <View style={styles.handleSpacer} accessibilityElementsHidden importantForAccessibility="no" />
            <ScrollView style={{ maxHeight: scrollMaxHeight }} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
              <FadeIn key={phaseKey} rise={0} style={styles.phase}>
                {children}
              </FadeIn>
            </ScrollView>
          </Animated.View>
          {/* Peça(s) do RODAPÉ (preço/ação) — vidro PRÓPRIO, separado da principal por `PANEL_GAP` (8), sempre visível
              (nunca dentro da rolagem de cima). */}
          {footer ? (
            <Animated.View
              style={[styles.footerPiece, { transform: [{ translateY: panelShift }] }]}
              onLayout={handleFooterPieceLayout}
              testID={testID ? `${testID}-footer` : undefined}
            >
              {footer}
            </Animated.View>
          ) : null}
        </>
      )}
    </View>
  );
});

const FOCUS_RING = focusRingStyle('inside', theme.radius.pill);

const styles = StyleSheet.create({
  // O painel entra vindo de baixo: sem isto a parte ainda fora da tela criaria rolagem no navegador.
  root: { flex: 1, overflow: 'hidden', backgroundColor: tokens.color.map.land },
  topLayer: {
    position: 'absolute',
    top: TOP_EDGE,
    left: TOP_EDGE,
    right: TOP_EDGE,
    // Grade de 8 (docs/visual-seis-regras.md §2) — era 12.
    gap: theme.spacing['2'],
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
    // de elevação. Borda superior clara de 1px (docs/visual-seis-regras.md §5).
    borderTopWidth: 1,
    borderTopColor: theme.role.edgeTop,
    overflow: 'hidden',
  },
  // Peça de vidro PRÓPRIA do `footer` (§5: "pastilhas menores... separadas por 8") — mesmo tratamento do painel
  // principal, só que ancorada na borda de baixo; o painel principal sobe `footerHeight + PANEL_GAP` para abrir vão.
  footerPiece: {
    position: 'absolute',
    left: PANEL_EDGE,
    right: PANEL_EDGE,
    bottom: PANEL_EDGE,
    borderRadius: tokens.radius.panel,
    backgroundColor: tokens.color.overlay.glassPanel,
    borderTopWidth: 1,
    borderTopColor: theme.role.edgeTop,
    overflow: 'hidden',
    paddingHorizontal: theme.spacing['4'],
    paddingVertical: theme.spacing['4'],
    gap: theme.spacing['2'],
  },
  handle: {
    alignSelf: 'center',
    width: theme.layout.sheetHandleWidth,
    height: theme.layout.sheetHandleHeight,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.role.borderControl,
  },
  // Alvo de toque real da alça tocável (48×48, pedido do dono) — o traço visível continua 36×4 (`styles.handle`),
  // centralizado dentro de uma área maior (ver memória `bug_touch_target_hitslop_insuficiente`: `hitSlop` não basta).
  handleTouchArea: {
    alignSelf: 'center',
    minWidth: HANDLE_TOUCH_TARGET,
    minHeight: HANDLE_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Mesmo vão vertical do `styles.handle` com as margens que tinha (12+4+4), sem nada visível.
  handleSpacer: { height: HANDLE_HEIGHT },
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
  collapsedBody: {
    paddingHorizontal: theme.spacing['4'],
    paddingBottom: theme.spacing['4'],
    gap: theme.spacing['3'],
  },
});
