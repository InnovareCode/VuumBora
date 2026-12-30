import { memo, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { theme, tokens } from '@vuumbora/ui';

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
  readonly testID?: string;
}

/**
 * Moldura única do passageiro para telas com mapa (`docs/layout-mapa-painel.md`, aprovado pelo
 * dono em 30/12/2026): mapa em tela cheia atrás de tudo, controles flutuantes no topo, painel único
 * flutuante embaixo (8 das bordas, raio 36, alça 36×4). Substitui `RideMapLayout` (corrida),
 * `RouteMapBanner` (categoria/confirmação) e `HomeMapPreview` (início) — uma moldura só para as 4
 * telas de corrida do passageiro, cada uma decidindo o PRÓPRIO conteúdo do topo/painel.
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
  testID,
}: MapFrameProps) {
  const { height: windowHeight } = useWindowDimensions();
  const scrollMaxHeight = Math.round(windowHeight * PANEL_SCROLL_MAX_RATIO);
  const [panelHeight, setPanelHeight] = useState(0);

  function handlePanelLayout(event: LayoutChangeEvent) {
    const height = Math.round(event.nativeEvent.layout.height);
    setPanelHeight(height);
    onPanelHeightChange?.(height);
  }

  function handleTopLayout(event: LayoutChangeEvent) {
    onTopHeightChange?.(Math.round(event.nativeEvent.layout.height));
  }

  return (
    <View style={styles.root} testID={testID}>
      <View style={StyleSheet.absoluteFill} accessibilityRole="image" accessibilityLabel={mapAccessibilityLabel}>
        {mapBackground}
      </View>

      {topContent ? (
        <View style={styles.topLayer} pointerEvents="box-none" onLayout={onTopHeightChange ? handleTopLayout : undefined}>
          {topContent}
        </View>
      ) : null}

      {mapFloatingControls ? (
        <View style={[styles.mapFloatingLayer, { bottom: panelHeight + PANEL_EDGE + theme.spacing['3'] }]} pointerEvents="box-none">
          {mapFloatingControls}
        </View>
      ) : null}

      <View style={styles.panel} onLayout={handlePanelLayout} testID={testID ? `${testID}-panel` : undefined}>
        <View style={styles.handle} accessibilityElementsHidden importantForAccessibility="no" />
        <ScrollView
          style={{ maxHeight: scrollMaxHeight }}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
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
    gap: theme.spacing['4'],
  },
  footer: {
    paddingHorizontal: theme.spacing['4'],
    paddingTop: theme.spacing['3'],
    paddingBottom: theme.spacing['4'],
    gap: theme.spacing['3'],
  },
});
