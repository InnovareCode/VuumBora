import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ChevronLeft, Circle, MapPin } from 'lucide-react-native';
import { decodePolyline } from '@vuumbora/domain';
import type { LatLng } from '@vuumbora/api-client/passenger';
import { theme, textStyle, tokens, focusRingStyle, useKeyboardFocusRing } from '@vuumbora/ui';
import { RideRouteMap, type RideRouteLinePoint, type RideRoutePoint } from '../ride/RideRouteMap';

// Ficha P05 §2: "320×568: mapa com 168pt" / "390×844: ~380pt" (45% de 844) / "430×932: o mapa
// GANHA A SOBRA; o painel tem a altura do conteúdo". Por isso isto é um `minHeight` + `flex:1`
// (quem decide se sobra espaço pra crescer é o `ScrollView` do chamador, não um valor fixo).
const COMPACT_HEIGHT_BREAKPOINT = 360;
const COMPACT_MAP_HEIGHT = 168;
const MAP_HEIGHT_RATIO = 0.45;
/** Margem dos balões até a borda do mapa. */
const EDGE = theme.spacing['3'];
/** Vão mínimo entre os dois balões — mesmo com 2 linhas de endereço cada, nenhum cobre o outro. */
const MIN_BALLOON_GAP = 64;
/**
 * Reserva de espaço, à direita do balão de origem, pro controle de atribuição do Mapbox
 * (`attributionCorner="top-right"` abaixo). O balão tem `maxWidth` livre por padrão (cresce até
 * onde o endereço precisar) — mas o controle compacto (logo + "i") mede uns 130pt, bem mais do
 * que "o endereço é curto" dava a entender; sem reservar a faixa, QUALQUER endereço que não seja
 * bem curto encosta nele (achado real medindo a P05 com "Rua das Dunas, 120", 03/12/2026: a logo
 * ficava por cima do texto do balão). Folga de 10pt além da largura medida do controle.
 */
const ATTRIBUTION_RESERVED_WIDTH = 140;

export interface RouteMapBannerProps {
  readonly originAddress: string;
  readonly destinationAddress: string;
  readonly onBack: () => void;
  readonly originPoint?: LatLng | undefined;
  readonly destinationPoint?: LatLng | undefined;
  /** `route.polyline` da cotação (precisão 5). Sem ela (cotando, erro), só os dois pontos aparecem. */
  readonly polyline?: string | undefined;
  /** Distância e tempo da rota, por extenso, para a descrição do mapa (ficha P05 §8). */
  readonly routeDescription?: string | undefined;
  readonly testID?: string;
}

/**
 * Mapa real (Mapbox, `RideRouteMap`, A6) da P05 (ficha §2/§4) + balões de endereço (`map.balloon`, PP-7). Fica em
 * `apps/passenger` porque os balões são conteúdo desta tela.
 *
 * Fatia G6 (e o traço da rota, fatia A6 de 03/12/2026): a rota é a POLILINHA DA COTAÇÃO (`decodePolyline`, precisão
 * 5), desenhada sobre o mapa real por `RideRouteMap` — não é uma chamada à Directions/Matrix feita por este
 * componente, só o desenho de coordenadas que já chegaram na cotação (§2.10.1). Os balões ficam em COLUNA (origem em
 * cima; destino embaixo), medidos: o mapa cresce se os balões (2 linhas cada) não couberem na altura mínima — nada
 * passa por baixo de nada.
 */
// Anel de foco de teclado em volta do balão inteiro (é ele o alvo), FORA dele.
const BACK_FOCUS_RING = focusRingStyle('outside', theme.radius.pill);

export const RouteMapBanner = memo(function RouteMapBanner({
  originAddress,
  destinationAddress,
  onBack,
  originPoint,
  destinationPoint,
  polyline,
  routeDescription,
  testID,
}: RouteMapBannerProps) {
  const { width, height: windowHeight } = useWindowDimensions();
  const specMinHeight = width < COMPACT_HEIGHT_BREAKPOINT ? COMPACT_MAP_HEIGHT : Math.round(windowHeight * MAP_HEIGHT_RATIO);
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const [topHeight, setTopHeight] = useState(0);
  const [bottomHeight, setBottomHeight] = useState(0);

  const minMapHeight = Math.max(specMinHeight, EDGE + topHeight + MIN_BALLOON_GAP + bottomHeight + EDGE);
  const originMaxWidth = Math.max(160, width - EDGE * 2 - ATTRIBUTION_RESERVED_WIDTH);

  const pins = useMemo<readonly RideRoutePoint[]>(() => {
    const points: RideRoutePoint[] = [];
    if (originPoint) points.push({ id: 'origin', coordinate: { latitude: originPoint.lat, longitude: originPoint.lng }, color: tokens.color.map.pickup });
    if (destinationPoint) {
      points.push({ id: 'destination', coordinate: { latitude: destinationPoint.lat, longitude: destinationPoint.lng }, color: tokens.color.map.destination });
    }
    return points;
  }, [originPoint, destinationPoint]);

  const routeLine = useMemo<readonly RideRouteLinePoint[] | undefined>(() => {
    if (!polyline) return undefined;
    const decoded = decodePolyline(polyline);
    return decoded.length > 1 ? decoded : undefined;
  }, [polyline]);

  const mapAccessibilityLabel = `Mapa. Rota de ${originAddress} até ${destinationAddress}${routeDescription ? `, ${routeDescription}` : ''}.`;

  return (
    <View style={[styles.root, { minHeight: minMapHeight }]} testID={testID}>
      <View style={StyleSheet.absoluteFill}>
        {/* A folga de enquadramento é a altura REAL dos balões (já medida acima pelo `onLayout`), não
            um número fixo: os balões cobrem o topo e o rodapé do mapa, e sem isto os pontos de origem
            e destino nascem embaixo deles — a rota aparecia e as duas pontas, não (medido na P05 em
            03/12/2026). `+ EDGE` para o ponto não encostar na borda do balão. */}
        <RideRouteMap
          points={pins}
          routeLine={routeLine}
          accessibilityLabel={mapAccessibilityLabel}
          attributionCorner="top-right"
          fitPadding={{ top: EDGE + topHeight + EDGE, bottom: EDGE + bottomHeight + EDGE, left: EDGE * 2, right: EDGE * 2 }}
        />
      </View>

      <View style={styles.overlayColumn} pointerEvents="box-none">
        <View style={styles.topGroup} onLayout={(event) => setTopHeight(Math.round(event.nativeEvent.layout.height))} pointerEvents="box-none">
          <Pressable
            {...focusProps}
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel={`Voltar e editar o trajeto. Origem: ${originAddress}`}
            style={[styles.balloon, styles.originBalloon, { maxWidth: originMaxWidth }, focusVisible && BACK_FOCUS_RING]}
            testID={testID ? `${testID}-back` : undefined}
          >
            <ChevronLeft size={18} color={theme.role.textPrimary} strokeWidth={2.25} style={styles.balloonIcon} />
            <Circle size={14} color={tokens.color.map.pickup} fill={tokens.color.map.pickup} style={styles.balloonIcon} />
            {/* Ficha, "texto longo": endereço quebra em até 2 linhas antes de truncar (nunca 1). */}
            <Text style={styles.balloonText} numberOfLines={2}>
              {originAddress}
            </Text>
          </Pressable>
        </View>

        <View style={styles.bottomGroup} onLayout={(event) => setBottomHeight(Math.round(event.nativeEvent.layout.height))} pointerEvents="box-none">
          <View style={styles.balloon} testID={testID ? `${testID}-destination` : undefined}>
            <MapPin size={16} color={tokens.color.map.destination} fill={tokens.color.map.destination} strokeWidth={1.5} style={styles.balloonIcon} />
            <Text style={styles.balloonText} numberOfLines={2}>
              {destinationAddress}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: 'hidden',
    borderBottomLeftRadius: theme.radius.xxl,
    borderBottomRightRadius: theme.radius.xxl,
  },
  overlayColumn: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    padding: EDGE,
    justifyContent: 'space-between',
  },
  topGroup: { alignItems: 'flex-start' },
  bottomGroup: { gap: theme.spacing['2'] },
  balloon: {
    flexDirection: 'row',
    // `flex-start` (não `center`): com o endereço em 2 linhas, os ícones ficam alinhados à PRIMEIRA linha.
    alignItems: 'flex-start',
    gap: theme.spacing['2'],
    backgroundColor: tokens.color.map.balloon,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderTopColor: tokens.color.map.balloonBorderTop,
    borderColor: tokens.color.map.balloonBorderBase,
    paddingHorizontal: theme.spacing['3'],
    paddingVertical: theme.spacing['2'],
  },
  originBalloon: { minHeight: theme.layout.touchTarget },
  // Centraliza o ícone na altura da PRIMEIRA linha do texto (`lineHeight` de `small`, 18pt).
  balloonIcon: { marginTop: 2 },
  balloonText: { flexShrink: 1, color: theme.role.textPrimary, ...textStyle('medium', 'small') },
});
