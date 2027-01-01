import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Mapbox, { Camera, LineLayer, MapView, MarkerView, PointAnnotation, ShapeSource } from '@rnmapbox/maps';
import { colorScheme, theme, tokens, fitCamera, type FitPadding, MAP_FIRST_LABEL_LAYER_ID, VUUMBORA_MAP_STYLE_JSON, RideMapMarker, MARKER_ANCHOR, useReducedMotion, type RideMarkerKind } from '@vuumbora/ui';
import { navigationZoom, navigationCameraPadding, NAVIGATION_PITCH_DEG } from '../../navigation/guidance';

const token = process.env['EXPO_PUBLIC_MAPBOX_TOKEN'] ?? '';
if (token) Mapbox.setAccessToken(token);

const PADDING = 56;
const SINGLE_POINT_ZOOM = 15;
const MAX_FIT_ZOOM = 17;
const EMPTY_CENTER_ZOOM = 12;
const NO_PADDING = { paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 };
const DOT_SIZE = 16;
/** Quem arrasta o mapa ganha este tempo antes de ele voltar a acompanhar o carro. */
const HANDS_ON_MS = 10_000;
/** A posição chega a cada poucos segundos: a câmera desliza até a nova, em vez de pular. */
const FOLLOW_MS = 600;
/** F4 (modo navegação): o GPS chega a cada 1 s (`NAV_LOCATION_INTERVAL_MS`) — um pouco menos que isso, para a
 * animação terminar antes da leitura seguinte (nunca duas animações se atropelando). */
const NAV_FOLLOW_MS = 900;
const ROUTE_LINE_SOURCE_ID = 'ride-route-line';
/** Depois do logo (~88 pt de largura a partir de 8): com 40 o "i" nascia em cima dele. */
const ATTRIBUTION_LEFT = 100;

export interface RideRoutePoint {
  readonly id: string;
  readonly coordinate: { readonly latitude: number; readonly longitude: number };
  readonly color: string;
  /** Ícone da marca; sem ele, um ponto da cor. */
  readonly kind?: RideMarkerKind;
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
  /** Acompanha os pontos conforme eles andam; quem arrasta o mapa ganha `HANDS_ON_MS` antes de ele voltar. */
  readonly follow?: boolean;
  /** Onde a câmera fica enquanto não há ponto nenhum (sem posição ainda): a cidade, sem pino inventado. */
  readonly emptyCenter?: { readonly latitude: number; readonly longitude: number } | undefined;
  /**
   * MODO NAVEGAÇÃO (F4, `docs/plano-navegacao-no-app.md` §3) — substitui o enquadramento norte-para-cima de
   * `follow`/`fitCamera` por uma câmera inclinada, no rumo do carro, com ele no terço de baixo da tela (zoom
   * varia com a velocidade, `navigationZoom`). `undefined`: câmera de sempre, nada muda. Arrastar o mapa SOLTA
   * a câmera até `recenterSignal` mudar (nunca os `HANDS_ON_MS` de `follow` — aqui a pessoa decide quando
   * voltar, via "Recentralizar") — `onCameraReleased` avisa quem chama para mostrar esse botão.
   */
  readonly navCamera?: { readonly point: { readonly latitude: number; readonly longitude: number }; readonly bearingDeg: number; readonly speedMps?: number } | undefined;
  /** Disparado uma vez a cada vez que a pessoa toca o mapa em modo navegação (nunca enquanto a câmera já está solta). */
  readonly onCameraReleased?: () => void;
  /** Incremente para a câmera voltar a seguir `navCamera` depois de solta (botão "Recentralizar"). */
  readonly recenterSignal?: number;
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

/**
 * Mapa real (Mapbox) da corrida ativa — substitui o fundo ilustrativo de `RideMapLayout` nas 3
 * fases de `/corrida` (A6, 03/12/2026). Mostra só pontos REAIS (origem/destino vêm do pedido de
 * verdade); a posição do VEÍCULO é sempre de demonstração enquanto não existir
 * `DriverPositionPort` para o passageiro (ver `docs/mapbox.md`) — quem chama só inclui o ponto
 * `vehicle` quando `simulated` for verdade (painel abaixo já mostra o selo correspondente).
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
  navCamera,
  onCameraReleased,
  recenterSignal,
  testID,
}: RideRouteMapProps) {
  // Rede de segurança (ficha, "camada ausente não pode derrubar o mapa"): `@rnmapbox/maps` não dá
  // acesso a `setPaintProperty`/`getStyle()` em tempo de execução como o `mapbox-gl` do web (ver
  // `mapStyle.ts`), então o estilo próprio entra inteiro via `styleJSON`. Se ele falhar ao carregar
  // (`onMapLoadingError`, `type: 'style'`), cai para o `dark-v11` de fábrica — NÃO pôde ser
  // observado rodando de verdade (sem device/emulador neste ambiente).
  const [styleFallback, setStyleFallback] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const reducedMotion = useReducedMotion();

  const hasLine = (routeLine?.length ?? 0) > 1;
  const coordinates = [...points.map((point) => point.coordinate), ...(hasLine ? routeLine! : [])];
  // `fitCamera`, não o `bounds` da biblioteca: no Android ele calcula com a folga antiga e os pinos saem da tela.
  const fitted = navCamera
    ? undefined // modo navegação: a câmera abaixo decide tudo, `fitCamera` nem entra em jogo.
    : fitCamera({
        coordinates,
        size,
        padding: fitPadding ?? { top: PADDING, bottom: PADDING, left: PADDING, right: PADDING },
        maxZoom: maxZoomLevel ?? (coordinates.length === 1 ? SINGLE_POINT_ZOOM : MAX_FIT_ZOOM),
      });
  const touchedAt = useRef(0);
  const shown = useRef(fitted);
  const camera = follow && shown.current && Date.now() - touchedAt.current < HANDS_ON_MS ? shown.current : fitted;
  const glide = follow && !reducedMotion && shown.current !== undefined;
  shown.current = camera;
  // Mesma referência enquanto a câmera não muda: um array novo a cada render recentraria o mapa que a pessoa arrastou.
  const [longitude, latitude] = camera?.center ?? [];
  const center = useMemo(() => (longitude !== undefined && latitude !== undefined ? [longitude, latitude] : undefined), [longitude, latitude]);

  // Modo navegação: solta a câmera ao primeiro toque (nunca os `HANDS_ON_MS` de `follow` — aqui é indefinido até
  // "Recentralizar"). `navShown` reseta sozinho quando `navCamera` vira `undefined` (saiu do modo): reentrar
  // começa sempre seguindo, nunca "solto" por um estado velho.
  const [navReleased, setNavReleased] = useState(false);
  const navShown = useRef(false);
  if (!navCamera && navShown.current) navShown.current = false;
  const navGlide = !reducedMotion && navShown.current;
  if (navCamera) navShown.current = true;
  useEffect(() => {
    if (recenterSignal === undefined) return;
    setNavReleased(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só o SINAL de recentralizar importa, não a função/identidade de quem chama.
  }, [recenterSignal]);
  // Saiu do modo navegação (`navCamera` virou `undefined`): a PRÓXIMA entrada começa seguindo, nunca "solta" de uma saída anterior.
  useEffect(() => {
    if (!navCamera) setNavReleased(false);
  }, [navCamera]);
  // `Camera.padding` do `@rnmapbox/maps` usa `padding{Top,Bottom,Left,Right}` — outra forma da MESMA folga que
  // `navigationCameraPadding` devolve (convenção `top/bottom/left/right`, igual a `FitPadding`).
  const navPadding = useMemo(() => {
    const padding = navigationCameraPadding(size);
    return { paddingTop: padding.top, paddingBottom: padding.bottom, paddingLeft: padding.left, paddingRight: padding.right };
  }, [size.width, size.height]);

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
      onTouchStart={() => {
        touchedAt.current = Date.now();
        if (navCamera && !navReleased) {
          setNavReleased(true);
          onCameraReleased?.();
        }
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
        {/*
          Modo navegação (F4): SEM `Camera` nenhum enquanto `navReleased` — é assim que "arrastar solta a câmera"
          funciona (o `@rnmapbox/maps` só reposiciona quando este componente manda; parar de mandar deixa o
          gesto da pessoa em paz até "Recentralizar" religar via `recenterSignal`).
        */}
        {navCamera && !navReleased ? (
          <Camera
            centerCoordinate={[navCamera.point.longitude, navCamera.point.latitude]}
            zoomLevel={navigationZoom(navCamera.speedMps)}
            heading={navCamera.bearingDeg}
            pitch={NAVIGATION_PITCH_DEG}
            padding={navPadding}
            animationMode="easeTo"
            animationDuration={navGlide ? NAV_FOLLOW_MS : 0}
          />
        ) : /* Sem ponto ainda (posição não resolvida): nenhum centro inventado. Folga zerada: ela já está no centro e no zoom. */
        camera && center ? (
          <Camera centerCoordinate={center} zoomLevel={camera.zoom} padding={NO_PADDING} animationMode="easeTo" animationDuration={glide ? FOLLOW_MS : 0} />
        ) : emptyCenter && coordinates.length === 0 ? (
          <Camera centerCoordinate={[emptyCenter.longitude, emptyCenter.latitude]} zoomLevel={EMPTY_CENTER_ZOOM} animationDuration={0} />
        ) : null}
        {hasLine ? (
          <ShapeSource id={ROUTE_LINE_SOURCE_ID} shape={lineStringFrom(routeLine!)}>
            <LineLayer
              id={`${ROUTE_LINE_SOURCE_ID}-casing`}
              {...belowLabels}
              style={{ lineColor: tokens.color.map.balloon, lineWidth: 10, lineCap: 'round', lineJoin: 'round', lineOpacity: 0.6 }}
            />
            <LineLayer id={`${ROUTE_LINE_SOURCE_ID}-main`} {...belowLabels} style={{ lineColor: tokens.color.map.route, lineWidth: 5, lineCap: 'round', lineJoin: 'round' }} />
          </ShapeSource>
        ) : null}
        {points.map((point) =>
          point.kind ? (
            <MarkerView key={point.id} coordinate={[point.coordinate.longitude, point.coordinate.latitude]} allowOverlap anchor={MARKER_ANCHOR[point.kind]}>
              <RideMapMarker kind={point.kind} />
            </MarkerView>
          ) : (
            <PointAnnotation key={point.id} id={point.id} coordinate={[point.coordinate.longitude, point.coordinate.latitude]}>
              <View style={[styles.dot, { backgroundColor: point.color }]} />
            </PointAnnotation>
          ),
        )}
      </MapView>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  map: { flex: 1 },
  dot: { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2, borderWidth: 2, borderColor: theme.role.screen },
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.role.surfaceElevated },
  fallbackText: { color: theme.role.textMuted },
});
