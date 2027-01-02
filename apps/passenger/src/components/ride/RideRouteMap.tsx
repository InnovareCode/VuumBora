import { memo, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Mapbox, { Camera, LineLayer, MapView, MarkerView, PointAnnotation, ShapeSource } from '@rnmapbox/maps';
import { colorScheme, theme, tokens, fitCamera, useReducedMotion, type FitPadding, MAP_FIRST_LABEL_LAYER_ID, VUUMBORA_MAP_STYLE_JSON , RideMapMarker, MARKER_ANCHOR, type RideMarkerKind, useCarFollow, useTrailLine, type CarCamera, VEHICLE_SIZE } from '@vuumbora/ui';

const token = process.env['EXPO_PUBLIC_MAPBOX_TOKEN'] ?? '';
if (token) Mapbox.setAccessToken(token);

const PADDING = 56;
const DEFAULT_PADDING: FitPadding = { top: PADDING, bottom: PADDING, left: PADDING, right: PADDING };
/** Abaixo disto foi um toque, não um arraste. */
const DRAG_SLOP = 8;
const SINGLE_POINT_ZOOM = 15;
const MAX_FIT_ZOOM = 17;
const EMPTY_CENTER_ZOOM = 12;
const NO_PADDING = { paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 };
const DOT_SIZE = 16;
/** Quem arrasta o mapa ganha este tempo antes de ele voltar a acompanhar o carro. */
const HANDS_ON_MS = 10_000;
/** O carro manda posição a cada poucos segundos: a câmera desliza até a nova, em vez de pular. */
const FOLLOW_MS = 600;
/** Põe a ponta do alfinete, não o canto da imagem, no ponto em que o carro está. */
const CAR_OFFSET = { transform: [{ translateX: -VEHICLE_SIZE.width * MARKER_ANCHOR.driver.x }, { translateY: -VEHICLE_SIZE.height * MARKER_ANCHOR.driver.y }] };
/** Quem para de seguir o carro volta ao norte para cima: sem isto o mapa ficava girado e os pinos fora do lugar. */
const NORTH_UP = { heading: 0, pitch: 0 };
const ROUTE_LINE_SOURCE_ID = 'ride-route-line';
/** Depois do logo (~88 pt de largura a partir de 8): com 40 o "i" nascia em cima dele (visto no aparelho). */
const ATTRIBUTION_LEFT = 100;

export interface RideRoutePoint {
  readonly id: string;
  readonly coordinate: { readonly latitude: number; readonly longitude: number };
  readonly color: string;
  /** Avatar/ícone do marcador; sem ele, um ponto da cor. */
  readonly kind?: RideMarkerKind;
  /** `false`: aparece, mas não move o enquadramento (os carros próximos). */
  readonly fit?: boolean;
  /**
   * Pequeno deslocamento EM PIXELS (nunca em coordenada geográfica — a posição real não muda) só
   * pra separar dois ícones que caem exatamente um em cima do outro (ex. "chegou": motorista e
   * embarque no mesmo ponto). Ordem do dono, 31/12/2026: "sem falsear a posição de forma
   * relevante — deslocamento em pixels só quando se sobrepõem". `undefined`: sem ajuste.
   */
  readonly nudge?: { readonly x: number; readonly y: number };
}

export interface RideRouteLinePoint {
  readonly latitude: number;
  readonly longitude: number;
}

export interface RideRouteMapProps {
  /** 1+ pontos (origem/destino/veículo, conforme a fase) — o mapa se ajusta a todos de uma vez. */
  readonly points: readonly RideRoutePoint[];
  /**
   * Traço da rota (polilinha JÁ decodificada por quem chama, ex. da cotação) — puramente
   * decorativo sobre o mapa real, nunca resultado de uma chamada a Directions/Matrix feita por
   * este componente (§2.10.1). `undefined`/menos de 2 pontos: nenhum traço, só os `points`.
   */
  readonly routeLine?: readonly RideRouteLinePoint[] | undefined;
  /** Descreve o que o mapa mostra DE VERDADE — nunca "ilustrativo": o mapa é real (A6). */
  readonly accessibilityLabel: string;
  /**
   * Canto do logo + "i" de atribuição do Mapbox (sempre visível, nunca removido — exigência do
   * provedor). Padrão `'bottom-left'`: livre na maioria das telas. `'top-right'`: pra quando o
   * rodapé do mapa já tem conteúdo de ponta a ponta (ex. `RouteMapBanner`, balão de destino).
   */
  readonly attributionCorner?: 'bottom-left' | 'top-right';
  /**
   * Só com `attributionCorner: 'bottom-left'` (padrão): eleva o logo/atribuição por cima do painel
   * flutuante (`docs/layout-mapa-painel.md` §8, "nunca atrás do painel") — a altura REAL do painel
   * (medida por quem chama, `MapFrame`), não um número fixo (telas e conteúdos de altura diferente).
   */
  readonly attributionOffsetBottom?: number;
  /**
   * Folga, em pontos, entre o conteúdo (pinos + rota) e cada borda do mapa ao enquadrar. Padrão:
   * `PADDING` nos quatro lados. Quem desenha balões POR CIMA do mapa passa a altura real deles —
   * senão o enquadramento usa a caixa inteira e os pontos das pontas nascem EMBAIXO dos balões:
   * medido na P05 em 03/12/2026, origem e destino invisíveis com a rota aparecendo entre eles.
   */
  readonly fitPadding?: FitPadding | undefined;
  /**
   * Teto do zoom ao enquadrar `points`/`routeLine` (padrão: sem teto). Sem isso, 2 pontos
   * coincidentes (ex. "chegou": veículo e embarque no mesmo lugar) fazem o enquadramento ir ao
   * zoom MÁXIMO do mapa — ladrilhos daquele nível raramente estão em cache, e o mapa "fica vazio"
   * por um instante (achado do dono, 30/12/2026, estado "chegou" em `/corrida`).
   */
  readonly maxZoomLevel?: number | undefined;
  /** O carro está andando: a câmera desliza atrás dele, e espera quando a pessoa arrasta o mapa. Só na corrida. */
  readonly follow?: boolean;
  /** Onde a câmera fica enquanto não há ponto nenhum (sem posição ainda): a cidade, sem pino inventado. */
  readonly emptyCenter?: { readonly latitude: number; readonly longitude: number } | undefined;
  /**
   * SEGUIR O CARRO (pedido do dono, 01/01/2027: como no Uber e na 99): o carro fica parado na tela e o mapa anda e gira por
   * baixo. Substitui o enquadramento de `points`; `undefined`: câmera de sempre, norte para cima.
   */
  readonly carCamera?: CarCamera | undefined;
  /** A pessoa arrastou o mapa: a câmera para de seguir até quem chama voltar isto a `false` (botão "Recentralizar"). */
  readonly cameraReleased?: boolean;
  readonly onCameraReleased?: () => void;
  readonly testID?: string;
}

function lineStringFrom(line: readonly RideRouteLinePoint[]) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'LineString' as const,
      coordinates: line.map((point) => [point.longitude, point.latitude] as [number, number]),
    },
  };
}

/** Só o traço: enquanto o carro desliza ele encurta algumas vezes por segundo, sem redesenhar o mapa todo. */
function RouteLine({ line, trail, belowLabels }: { readonly line: readonly RideRouteLinePoint[]; readonly trail: Parameters<typeof useTrailLine>[1]; readonly belowLabels: { readonly belowLayerID?: string } }) {
  const drawn = useTrailLine(line, trail);
  const shape = useMemo(() => lineStringFrom(drawn), [drawn]);
  return (
    <ShapeSource id={ROUTE_LINE_SOURCE_ID} shape={shape}>
      <LineLayer
        id={`${ROUTE_LINE_SOURCE_ID}-casing`}
        {...belowLabels}
        style={{ lineColor: tokens.color.map.balloon, lineWidth: 10, lineCap: 'round', lineJoin: 'round', lineOpacity: 0.6 }}
      />
      <LineLayer id={`${ROUTE_LINE_SOURCE_ID}-main`} {...belowLabels} style={{ lineColor: tokens.color.map.route, lineWidth: 5, lineCap: 'round', lineJoin: 'round' }} />
    </ShapeSource>
  );
}

/**
 * Mapa real (Mapbox) da corrida ativa — substitui o fundo ilustrativo de `RideMapLayout` nas 3
 * fases de `/corrida` (A6, 03/12/2026). Mostra só pontos REAIS: origem e destino vêm
 * do pedido, e o veículo vem da posição do motorista (`trip.location`); em modo `mock` ele é de demonstração e o painel mostra o selo.
 */
export const RideRouteMap = memo(function RideRouteMap({
  points,
  routeLine,
  accessibilityLabel,
  attributionCorner = 'bottom-left',
  attributionOffsetBottom = 0,
  fitPadding,
  maxZoomLevel,
  follow = false,
  emptyCenter,
  carCamera,
  cameraReleased = false,
  onCameraReleased,
  testID,
}: RideRouteMapProps) {
  // Rede de segurança (ficha, "camada ausente não pode derrubar o mapa"): `@rnmapbox/maps` não dá
  // acesso a `setPaintProperty`/`getStyle()` em tempo de execução como o `mapbox-gl` do web (ver
  // `mapStyle.ts`), então o estilo próprio entra inteiro via `styleJSON`. Se ele falhar ao carregar
  // (`onMapLoadingError`, `type: 'style'`), cai para o `dark-v11` de fábrica — NÃO pôde ser
  // observado rodando de verdade (sem device/emulador neste ambiente).
  const [styleFallback, setStyleFallback] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const fitPoints = points.filter((point) => point.fit !== false);
  const hasLine = (routeLine?.length ?? 0) > 1;
  const coordinates = [...fitPoints.map((point) => point.coordinate), ...(hasLine ? routeLine! : [])];
  const fitted = carCamera ? undefined : fitCamera({
    coordinates,
    size,
    padding: fitPadding ?? DEFAULT_PADDING,
    maxZoom: maxZoomLevel ?? (coordinates.length === 1 ? SINGLE_POINT_ZOOM : MAX_FIT_ZOOM),
  });
  const reducedMotion = useReducedMotion();
  const touchedAt = useRef(0);
  const padding = fitPadding ?? DEFAULT_PADDING;
  const car = useCarFollow(carCamera, routeLine, size, padding, cameraReleased);
  const shown = useRef(fitted);
  const camera = follow && shown.current && Date.now() - touchedAt.current < HANDS_ON_MS ? shown.current : fitted;
  const glide = follow && !reducedMotion && shown.current !== undefined;
  shown.current = camera;
  // Mesma referência enquanto a câmera não muda: um array novo a cada render recentraria o mapa que a pessoa arrastou.
  const [longitude, latitude] = camera?.center ?? [];
  const center = useMemo(() => (longitude !== undefined && latitude !== undefined ? [longitude, latitude] : undefined), [longitude, latitude]);

  const dragFrom = useRef<{ readonly x: number; readonly y: number } | null>(null);

  if (!token) {
    return (
      <View style={styles.fallback} accessibilityRole="image" accessibilityLabel={accessibilityLabel} testID={testID}>
        <Text style={styles.fallbackText}>Mapa indisponível</Text>
      </View>
    );
  }

  // `MapLoadingErrorPayload` não é reexportado pelo pacote (só pelo arquivo interno do componente)
  // — tipo local com só o campo que este arquivo lê, em vez de importar caminho interno frágil.
  function handleMapLoadingError(event?: { readonly type?: 'style' | 'sprite' | 'source' | 'glyphs' | 'tile' }) {
    if (event?.type === 'style' && !styleFallback) setStyleFallback(true);
  }

  const belowLabels = styleFallback ? {} : { belowLayerID: MAP_FIRST_LABEL_LAYER_ID };

  return (
    <View
      style={styles.root}
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      onTouchStart={(event) => {
        touchedAt.current = Date.now();
        dragFrom.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
      }}
      onTouchMove={(event) => {
        const from = dragFrom.current;
        if (!car.camera || !from) return;
        const pinching = event.nativeEvent.touches.length > 1;
        if (!pinching && Math.hypot(event.nativeEvent.pageX - from.x, event.nativeEvent.pageY - from.y) < DRAG_SLOP) return;
        dragFrom.current = null;
        onCameraReleased?.();
      }}
      onTouchEnd={() => { touchedAt.current = Date.now(); }}
      onLayout={(event) => setSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
    >
      <MapView
        style={styles.map}
        {...(styleFallback ? { styleURL: (colorScheme === 'light' ? Mapbox.StyleURL.Light : Mapbox.StyleURL.Dark) } : { styleJSON: VUUMBORA_MAP_STYLE_JSON })}
        onMapLoadingError={handleMapLoadingError}
        scaleBarEnabled={false}
        pitchEnabled={false}
        // Os dois juntos no MESMO canto (deslocados um do outro) — achado real medindo a P03/P05
        // (03/12/2026): o "i" de atribuição nascia embaixo do botão "Centralizar no meu local" (Home)
        // ou atrás do balão de destino (`RouteMapBanner`, rodapé de ponta a ponta).
        logoPosition={attributionCorner === 'top-right' ? { top: 8, right: 40 } : { bottom: 8 + attributionOffsetBottom, left: 8 }}
        attributionPosition={attributionCorner === 'top-right' ? { top: 8, right: 8 } : { bottom: 8 + attributionOffsetBottom, left: ATTRIBUTION_LEFT }}
      >
        {/* Solta (`cameraReleased`) não há `Camera` nenhuma: o mapa só se reposiciona quando ela manda, e o gesto da pessoa fica em paz. */}
        {carCamera ? (
          car.camera ? <Camera {...car.camera} /> : null
        ) : /* Sem ponto ainda (posição não resolvida): nenhum centro inventado. Folga zerada: ela já está no centro e no zoom. */
        camera && center ? (
          <Camera centerCoordinate={center} {...NORTH_UP} zoomLevel={camera.zoom} padding={NO_PADDING} animationMode="easeTo" animationDuration={glide ? FOLLOW_MS : 0} />
        ) : emptyCenter && coordinates.length === 0 ? (
          <Camera centerCoordinate={[emptyCenter.longitude, emptyCenter.latitude]} {...NORTH_UP} zoomLevel={EMPTY_CENTER_ZOOM} animationDuration={0} />
        ) : null}
        {hasLine ? (
          <RouteLine line={routeLine!} trail={car.trail} belowLabels={belowLabels} />
        ) : null}
        {points.map((point) =>
          // Seguindo, o carro é desenhado parado por cima do mapa (abaixo).
          point.kind === 'driver' && car.focus ? null : point.kind ? (
            <MarkerView key={point.id} coordinate={[point.coordinate.longitude, point.coordinate.latitude]} allowOverlap anchor={MARKER_ANCHOR[point.kind]}>
              <View style={point.nudge ? { transform: [{ translateX: point.nudge.x }, { translateY: point.nudge.y }] } : undefined}>
                <RideMapMarker kind={point.kind} />
              </View>
            </MarkerView>
          ) : (
            <PointAnnotation key={point.id} id={point.id} coordinate={[point.coordinate.longitude, point.coordinate.latitude]}>
              <View style={[styles.dot, { backgroundColor: point.color }]} />
            </PointAnnotation>
          ),
        )}
      </MapView>
      {car.focus ? (
        <View pointerEvents="none" style={[styles.car, { left: car.focus.x, top: car.focus.y }]}>
          <View style={CAR_OFFSET}>
            <RideMapMarker kind="driver" />
          </View>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  map: { flex: 1 },
  car: { position: 'absolute' },
  dot: { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2, borderWidth: 2, borderColor: theme.role.screen },
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.role.surfaceElevated },
  fallbackText: { color: theme.role.textMuted },
});
