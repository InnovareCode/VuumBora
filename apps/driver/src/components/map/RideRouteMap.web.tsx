import { memo, useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { theme, tokens } from '@vuumbora/ui';
import type { RideRouteLinePoint, RideRouteMapProps } from './RideRouteMap';

const token = process.env['EXPO_PUBLIC_MAPBOX_TOKEN'] ?? '';
const PADDING = 56;
const SINGLE_POINT_ZOOM = 15;
const ROUTE_LINE_SOURCE_ID = 'ride-route-line';
const POINTS_SOURCE_ID = 'ride-points';
/** Mesmo diâmetro do ponto do mapa nativo (`DOT_SIZE`/2) e mesma borda da cor da tela. */
const DOT_RADIUS = 8;

function lineStringFrom(line: readonly RideRouteLinePoint[]): GeoJSON.Feature<GeoJSON.LineString> {
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates: line.map((point) => [point.longitude, point.latitude]) },
  };
}

/**
 * Pontos como CAMADA do mapa (fonte GeoJSON + `circle`), não `mapboxgl.Marker`.
 *
 * O `Marker` é um elemento do DOM que o mapbox-gl reposiciona a cada quadro e, nesse caminho, lê a
 * névoa/terreno do estilo (`Marker._evaluateOpacity` → `Map._queryFogOpacity`). Medido no fluxo
 * real do passageiro (03/12/2026): ali ele estoura `Cannot read properties of undefined (reading
 * 'get')` DENTRO do `addTo(map)`, a exceção sobe pelo nosso código e os pontos somem. A camada
 * `circle` não passa por esse caminho, e ainda deixa o web igual ao nativo (círculos, não gotas).
 */
function applyPoints(map: mapboxgl.Map, points: RideRouteMapProps['points']) {
  const data: GeoJSON.FeatureCollection<GeoJSON.Point> = {
    type: 'FeatureCollection',
    features: points.map((point) => ({
      type: 'Feature',
      properties: { cor: point.color },
      geometry: { type: 'Point', coordinates: [point.coordinate.longitude, point.coordinate.latitude] },
    })),
  };
  const existing = map.getSource(POINTS_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
  if (existing) {
    existing.setData(data);
    return;
  }
  map.addSource(POINTS_SOURCE_ID, { type: 'geojson', data });
  map.addLayer({
    id: `${POINTS_SOURCE_ID}-dot`,
    type: 'circle',
    source: POINTS_SOURCE_ID,
    paint: {
      'circle-radius': DOT_RADIUS,
      'circle-color': ['get', 'cor'],
      'circle-stroke-width': 2,
      'circle-stroke-color': theme.role.screen,
    },
  });
}

/** Garante a fonte/camadas da linha de rota uma única vez — chamado só depois do estilo carregado. */
function applyRouteLine(map: mapboxgl.Map, routeLine: readonly RideRouteLinePoint[] | undefined) {
  const hasLine = (routeLine?.length ?? 0) > 1;
  const existingSource = map.getSource(ROUTE_LINE_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;

  if (!hasLine) {
    if (map.getLayer(`${ROUTE_LINE_SOURCE_ID}-casing`)) map.removeLayer(`${ROUTE_LINE_SOURCE_ID}-casing`);
    if (map.getLayer(`${ROUTE_LINE_SOURCE_ID}-main`)) map.removeLayer(`${ROUTE_LINE_SOURCE_ID}-main`);
    if (existingSource) map.removeSource(ROUTE_LINE_SOURCE_ID);
    return;
  }

  const data = lineStringFrom(routeLine!);
  if (existingSource) {
    existingSource.setData(data);
    return;
  }

  map.addSource(ROUTE_LINE_SOURCE_ID, { type: 'geojson', data });
  map.addLayer({
    id: `${ROUTE_LINE_SOURCE_ID}-casing`,
    type: 'line',
    source: ROUTE_LINE_SOURCE_ID,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': tokens.color.map.balloon, 'line-width': 10, 'line-opacity': 0.6 },
  });
  map.addLayer({
    id: `${ROUTE_LINE_SOURCE_ID}-main`,
    type: 'line',
    source: ROUTE_LINE_SOURCE_ID,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': tokens.color.map.route, 'line-width': 5 },
  });
}

/** Aplica pinos + linha de rota + câmera no mapa já pronto (estilo carregado). Única função que
 * toca o mapa de verdade, chamada tanto pelo gatilho de criação (quando o estilo carrega depois do
 * 1º ponto) quanto pelo efeito de atualização (quando `points`/`routeLine` mudam com o mapa já
 * pronto). */
function applyRouteState(map: mapboxgl.Map, points: RideRouteMapProps['points'], routeLine: RideRouteMapProps['routeLine'], fitPadding: RideRouteMapProps['fitPadding']) {
  // O container pode ganhar o tamanho FINAL só DEPOIS do `new mapboxgl.Map(...)` — sem
  // `resize()`, o canvas interno fica preso ao tamanho de quando nasceu e a projeção desalinha
  // (achado real do passageiro, 03/12/2026: pino saindo fora da caixa do mapa). Barato, sempre
  // antes de posicionar a câmera.
  map.resize();

  // `color` (não um `element` feito à mão com `document.createElement`): este app não tem a lib
  // DOM habilitada no `tsconfig` (canário deliberado contra código web colado em arquivo nativo) —
  // o pino padrão do Mapbox GL JS, só tingido pela cor do token, evita precisar dela.
  applyPoints(map, points);
  applyRouteLine(map, routeLine);

  const lineCoords = (routeLine?.length ?? 0) > 1 ? routeLine! : [];
  const allCoords = [...points.map((point) => point.coordinate), ...lineCoords];
  if (allCoords.length > 1) {
    const bounds = allCoords.reduce(
      (acc, coord) => acc.extend([coord.longitude, coord.latitude]),
      new mapboxgl.LngLatBounds([allCoords[0]!.longitude, allCoords[0]!.latitude], [allCoords[0]!.longitude, allCoords[0]!.latitude]),
    );
    map.fitBounds(bounds, {
      padding: fitPadding ? { ...fitPadding } : PADDING,
      duration: 0,
    });
  } else if (points.length === 1) {
    map.jumpTo({ center: [points[0]!.coordinate.longitude, points[0]!.coordinate.latitude], zoom: SINGLE_POINT_ZOOM });
  }
}

/** Mesma API de `RideRouteMap.tsx` (nativo) — ver ali o porquê do design. Aqui, `mapbox-gl` direto.
 * Mesmo design de `apps/passenger/src/components/ride/RideRouteMap.web.tsx` (cópia local, ver
 * `[[project_a6_mapa_real_corrida_e_destino]]`) — os 4 bugs achados ali (gate em `points.length`,
 * canvas sem `resize()`, `once('load')` empilhado e `Marker` colidindo com a névoa do estilo) já
 * nascem corrigidos aqui, em vez de se repetirem numa 2ª cópia. */
export const RideRouteMap = memo(function RideRouteMap({ points, routeLine, accessibilityLabel, attributionCorner = 'bottom-left', fitPadding, testID }: RideRouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  // Sempre a leitura mais recente de `points`/`routeLine`, pro listener de `load`/`idle`
  // (registrados UMA vez só, no efeito de criação) nunca aplicar dados velhos.
  const latestRef = useRef({ points, routeLine, fitPadding });
  latestRef.current = { points, routeLine, fitPadding };
  /** Há dado novo esperando um mapa pronto? Zerado só quando ele é de fato aplicado. */
  const pendingRef = useRef(true);

  useEffect(() => {
    // `points` pode chegar vazio por um instante — o mapa nasce de qualquer jeito (centro
    // provisório `[0, 0]`); o efeito abaixo (`[points, routeLine]`) corrige a câmera assim que o
    // 1º ponto chegar. Gatear a criação do mapa em `points.length` fazia este efeito `[]` nunca
    // rodar de novo quando `points` passava de vazio pra cheio (achado real do passageiro).
    if (!containerRef.current || !token) return undefined;
    mapboxgl.accessToken = token;
    const first = points[0];
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: 'mapbox://styles/mapbox/dark-v11',
      center: first ? [first.coordinate.longitude, first.coordinate.latitude] : [0, 0],
      zoom: SINGLE_POINT_ZOOM,
      logoPosition: attributionCorner === 'top-right' ? 'top-right' : 'bottom-left',
      attributionControl: false,
    });
    map.addControl(new mapboxgl.AttributionControl({ compact: true }), attributionCorner);
    mapRef.current = map;
    // UM só listener persistente (não `once`, não um por render — nasce aqui e morre com
    // `map.remove()`): se o PRIMEIRO de vários `once('load', …)` empilhados lançar (ex. mapa já
    // desmontado numa troca de tela rápida), o `forEach` interno do emissor de eventos do
    // mapbox-gl para ali e os listeners seguintes, com os dados certos, nunca chegam a rodar.
    // `load` E `idle` (não `styledata`, que dispara às dezenas enquanto a cena ainda monta):
    // cobre tanto o caso comum (estilo carrega com o 1º ponto já em mãos) quanto o caso em que o
    // dado chega DEPOIS do mapa nascer e o estilo ainda não estava pronto na hora do efeito de
    // atualização — sem isso, o pedido pendente nunca seria retentado.
    const aplicarSePuder = () => {
      if (!pendingRef.current || !map.isStyleLoaded()) return;
      pendingRef.current = false;
      applyRouteState(map, latestRef.current.points, latestRef.current.routeLine, latestRef.current.fitPadding);
    };
    map.on('load', aplicarSePuder);
    map.on('idle', aplicarSePuder);
    pendingRef.current = true;
    aplicarSePuder();
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o mapa nasce uma vez com o 1º ponto; mudanças de `points` são tratadas no efeito abaixo.
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    // Sem mapa ainda: nada a fazer. Com mapa mas estilo não pronto, quem aplica é `aplicarSePuder`
    // no próximo `load`/`idle` — nunca um listener novo aqui, que voltaria a empilhar.
    if (!map) return;
    pendingRef.current = true;
    if (!map.isStyleLoaded()) return;
    pendingRef.current = false;
    applyRouteState(map, points, routeLine, fitPadding);
  }, [points, routeLine, fitPadding]);

  if (!token) {
    return (
      <View style={styles.fallback} accessibilityRole="image" accessibilityLabel={accessibilityLabel} testID={testID}>
        <Text style={styles.fallbackText}>Mapa indisponível</Text>
      </View>
    );
  }

  return <div ref={containerRef} data-testid={testID} role="img" aria-label={accessibilityLabel} style={{ width: '100%', height: '100%' }} />;
});

const styles = StyleSheet.create({
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.role.surfaceElevated },
  fallbackText: { color: theme.role.textMuted },
});
