import { memo, useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import {
  theme,
  tokens,
  clampFitPadding,
  MAP_FIRST_LABEL_LAYER_ID,
  VUUMBORA_MAP_STYLE,
  RIDE_MARKER_IMAGE_URI,
  RIDE_MARKER_POINT_SIZE,
  RIDE_MARKER_ICON_OFFSET,
  type RideMarkerKind,
} from '@vuumbora/ui';
import type { RideRouteLinePoint, RideRouteMapProps } from './RideRouteMap';

const token = process.env['EXPO_PUBLIC_MAPBOX_TOKEN'] ?? '';
const PADDING = 56;
const SINGLE_POINT_ZOOM = 15;
const EMPTY_CENTER_ZOOM = 12;
const ROUTE_LINE_SOURCE_ID = 'ride-route-line';
const POINTS_SOURCE_ID = 'ride-points';
/** Mesmo diâmetro do ponto do mapa nativo (`DOT_SIZE`/2): só para o ponto SEM `kind` — hoje nenhum, rede de segurança. */
const DOT_RADIUS = 8;
const ALL_MARKER_KINDS: readonly RideMarkerKind[] = ['passenger', 'destination', 'driver', 'nearby'];

function lineStringFrom(line: readonly RideRouteLinePoint[]): GeoJSON.Feature<GeoJSON.LineString> {
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates: line.map((point) => [point.longitude, point.latitude]) },
  };
}

/**
 * Garante as três imagens da marca (`RIDE_MARKER_IMAGE_URI`) carregadas no mapa, uma vez só por
 * `id` (`map.hasImage`). `pixelRatio` deixa o `icon-size: 1` da camada já sair do tamanho certo em
 * ponto (igual ao nativo), sem precisar saber o pixel nativo de cada imagem de antemão.
 */
function ensureMarkerImages(map: mapboxgl.Map) {
  for (const kind of ALL_MARKER_KINDS) {
    if (map.hasImage(kind)) continue;
    map.loadImage(RIDE_MARKER_IMAGE_URI[kind], (error, image) => {
      if (error || !image || map.hasImage(kind)) return;
      map.addImage(kind, image, { pixelRatio: image.width / RIDE_MARKER_POINT_SIZE[kind].width });
    });
  }
}

/**
 * Pontos como CAMADA do mapa (fonte GeoJSON + `circle`/`symbol`), não `mapboxgl.Marker`.
 *
 * O `Marker` é um elemento do DOM que o mapbox-gl reposiciona a cada quadro e, nesse caminho, lê a
 * névoa/terreno do estilo (`Marker._evaluateOpacity` → `Map._queryFogOpacity`). Medido no fluxo real
 * P01→P04→P05 em 03/12/2026: ali ele estoura `Cannot read properties of undefined (reading 'get')`
 * DENTRO do `addTo(map)`, a exceção sobe pelo nosso código e os pontos somem — a tela ficava com o
 * mapa certo e NENHUM pino. `circle`/`symbol` não passam por esse caminho.
 *
 * Os três ícones da marca (`kind`) viram `symbol` com `icon-image`, a MESMA imagem do nativo (ver
 * `rideMapMarkerSvg.ts`) — achado do dono em 31/12/2026: a captura do web saía com bolinhas no
 * lugar da pessoa/bandeira/carrinho. Um ponto sem `kind` (nenhum hoje, rede de segurança) continua
 * no `circle` liso de antes.
 */
function applyPoints(map: mapboxgl.Map, points: RideRouteMapProps['points']) {
  ensureMarkerImages(map);
  const data: GeoJSON.FeatureCollection<GeoJSON.Point> = {
    type: 'FeatureCollection',
    features: points.map((point) => ({
      type: 'Feature',
      // `kind` OMITIDO (não `null`) quando ausente — ver nota em `applyRouteState`/`RIDE_MARKER_*`.
      properties: point.kind ? { cor: point.color, kind: point.kind } : { cor: point.color },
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
    filter: ['!', ['has', 'kind']],
    paint: {
      'circle-radius': DOT_RADIUS,
      'circle-color': ['get', 'cor'],
      'circle-stroke-width': 2,
      'circle-stroke-color': theme.role.screen,
    },
  });
  map.addLayer({
    id: `${POINTS_SOURCE_ID}-icon`,
    type: 'symbol',
    source: POINTS_SOURCE_ID,
    filter: ['has', 'kind'],
    layout: {
      'icon-image': ['get', 'kind'],
      'icon-size': 1,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      // `['literal', […]]` em cada saída: sem isso o Mapbox lê o número inicial do array como nome
      // de sub-expressão e recusa o estilo inteiro (achado ao vivo, 31/12/2026).
      'icon-offset': [
        'match',
        ['get', 'kind'],
        'passenger', ['literal', RIDE_MARKER_ICON_OFFSET.passenger],
        'destination', ['literal', RIDE_MARKER_ICON_OFFSET.destination],
        'driver', ['literal', RIDE_MARKER_ICON_OFFSET.driver],
        'nearby', ['literal', RIDE_MARKER_ICON_OFFSET.nearby],
        ['literal', [0, 0]],
      ],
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
  const belowLabels = map.getLayer(MAP_FIRST_LABEL_LAYER_ID) ? MAP_FIRST_LABEL_LAYER_ID : undefined;
  map.addLayer({
    id: `${ROUTE_LINE_SOURCE_ID}-casing`,
    type: 'line',
    source: ROUTE_LINE_SOURCE_ID,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': tokens.color.map.balloon, 'line-width': 10, 'line-opacity': 0.6 },
  }, belowLabels);
  map.addLayer({
    id: `${ROUTE_LINE_SOURCE_ID}-main`,
    type: 'line',
    source: ROUTE_LINE_SOURCE_ID,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': tokens.color.map.route, 'line-width': 5 },
  }, belowLabels);
}

/**
 * Gancho de prova, SÓ em desenvolvimento no web (igual ao do passageiro, `RideRouteMap.web.tsx`):
 * `window.__vuumboraMapFit` expõe, depois de cada `fitBounds`, a posição em TELA (pixel) de cada ponto
 * pedido e o padding (já clampado) usado — a mesma conta que decide se carrinho/passageiro/bandeira
 * ficam atrás do topo/painel (docs/visual-seis-regras.md, "Certo em qualquer celular"). Sem isto, a
 * varredura responsiva não consegue medir o mapa do motorista (os três ícones são camada WebGL, sem
 * elemento de DOM próprio pra `getBoundingClientRect()`) — ficava sempre "ok" por falta do gancho, não
 * por estar certo (achado da conferência, 31/12/2026).
 */
function exporForProva(map: mapboxgl.Map, points: RideRouteMapProps['points'], padding: { top: number; bottom: number; left: number; right: number }) {
  if (!__DEV__) return;
  const hooks = globalThis as { __vuumboraMapFit?: { padding: typeof padding; pontos: ReadonlyArray<{ id: string; kind: string | undefined; fit: boolean; x: number; y: number }> } };
  hooks.__vuumboraMapFit = {
    padding,
    pontos: points.map((point) => {
      const projetado = map.project([point.coordinate.longitude, point.coordinate.latitude]);
      return { id: point.id, kind: point.kind, fit: true, x: projetado.x, y: projetado.y };
    }),
  };
}

/** Aplica pinos + linha de rota + câmera no mapa já pronto (estilo carregado). Única função que toca o mapa de verdade, chamada tanto pelo efeito de criação (quando o estilo carrega depois do 1º ponto) quanto pelo efeito de atualização (quando `points`/`routeLine` mudam com o mapa já pronto). */
function applyRouteState(
  map: mapboxgl.Map,
  points: RideRouteMapProps['points'],
  routeLine: RideRouteMapProps['routeLine'],
  fitPadding: RideRouteMapProps['fitPadding'],
  maxZoomLevel: RideRouteMapProps['maxZoomLevel']
) {
  // O container pode ter ganhado o tamanho FINAL (`minHeight` calculado dos balões) só DEPOIS
  // do `new mapboxgl.Map(...)` — sem `resize()`, o canvas interno fica preso ao tamanho de quando
  // nasceu e a projeção desalinha (achado real: pino saindo fora da caixa do mapa, medindo a P05
  // em 03/12/2026). Barato, sempre antes de posicionar a câmera.
  map.resize();

  // Tipo local e estreito: o `tsconfig` do app não tem `lib: dom` (ver `attributionCorner` abaixo).
  const container = map.getContainer() as unknown as { readonly clientWidth: number; readonly clientHeight: number };
  const padding = clampFitPadding(fitPadding ?? { top: PADDING, bottom: PADDING, left: PADDING, right: PADDING }, {
    width: container.clientWidth,
    height: container.clientHeight,
  });

  // `map.loadImage`/`map.addImage` em `ensureMarkerImages` (chamado por `applyPoints`) também não
  // precisam de `document.createElement`/`Image` — o app não tem a lib DOM habilitada no `tsconfig`
  // (canário deliberado contra código web colar em arquivo nativo, ver `tsconfig.json`): a decodificação
  // da imagem acontece DENTRO do `mapbox-gl` (seu próprio `.d.ts`), nunca no nosso código.
  applyPoints(map, points);
  applyRouteLine(map, routeLine);

  const lineCoords = (routeLine?.length ?? 0) > 1 ? routeLine! : [];
  const allCoords = [...points.map((point) => point.coordinate), ...lineCoords];
  if (allCoords.length > 1) {
    const bounds = allCoords.reduce(
      (acc, coord) => acc.extend([coord.longitude, coord.latitude]),
      new mapboxgl.LngLatBounds([allCoords[0]!.longitude, allCoords[0]!.latitude], [allCoords[0]!.longitude, allCoords[0]!.latitude]),
    );
    // Tela ainda escondida atrás da anterior: sem tamanho, o enquadramento dá NaN e o erro derrubava a tela inteira.
    if (!container.clientWidth || !container.clientHeight) {
      map.once('resize', () => applyRouteState(map, points, routeLine, fitPadding, maxZoomLevel));
      return;
    }
    map.fitBounds(bounds, {
      padding: { ...padding },
      duration: 0,
      // Teto do zoom (ficha, achado do dono em 30/12/2026): sem isso, 2 pontos coincidentes (ex.
      // "chegou") levam o `fitBounds` ao zoom MÁXIMO do mapa, com ladrilhos raramente em cache —
      // o mapa "fica vazio" por um instante.
      ...(maxZoomLevel !== undefined ? { maxZoom: maxZoomLevel } : {}),
    });
    exporForProva(map, points, padding);
  } else if (points.length === 1) {
    map.jumpTo({ center: [points[0]!.coordinate.longitude, points[0]!.coordinate.latitude], zoom: SINGLE_POINT_ZOOM, ...(fitPadding ? { padding: { ...padding } } : {}) });
    exporForProva(map, points, padding);
  }
}

/** Mesma API de `RideRouteMap.tsx` (nativo) — ver ali o porquê do design. Aqui, `mapbox-gl` direto. */
export const RideRouteMap = memo(function RideRouteMap({
  points,
  routeLine,
  accessibilityLabel,
  attributionCorner = 'bottom-left',
  attributionOffsetBottom = 0,
  fitPadding,
  maxZoomLevel,
  emptyCenter,
  testID,
}: RideRouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  // Sempre a leitura mais recente de `points`/`routeLine`, pro listener de `load` (registrado
  // UMA vez só, no efeito de criação) nunca aplicar dados velhos — ver comentário no `addControl`.
  const latestRef = useRef({ points, routeLine, fitPadding, maxZoomLevel });
  latestRef.current = { points, routeLine, fitPadding, maxZoomLevel };
  /** Há dado novo esperando um mapa pronto? Zerado só quando ele é de fato aplicado. */
  const pendingRef = useRef(true);

  useEffect(() => {
    // `points` pode chegar vazio por um instante (Home antes da localização resolver, P05 antes
    // do `devSeed`/trajeto real montar) — o mapa nasce de qualquer jeito (mesmo centro provisório
    // do `PinPickerMap`, `[0, 0]`); o efeito abaixo (`[points, routeLine]`) corrige a câmera assim
    // que o primeiro ponto chegar. Gatear a criação do mapa em `points.length` (como antes) fazia
    // este efeito `[]` nunca rodar de novo quando `points` passava de vazio pra cheio — achado real
    // medindo a P03/P05 (03/12/2026): o `<div>` existia, mas nenhum `mapboxgl.Map` nele.
    if (!containerRef.current || !token) return undefined;
    mapboxgl.accessToken = token;
    const first = points[0];
    const map = new mapboxgl.Map({
      container: containerRef.current,
      // Estilo próprio, na paleta da marca (`mapStyle.ts`) — rede de segurança abaixo
      // (`map.on('error', …)`) troca para o `dark-v11` de fábrica da Mapbox se ele falhar.
      style: VUUMBORA_MAP_STYLE as unknown as mapboxgl.Style,
      center: first ? [first.coordinate.longitude, first.coordinate.latitude] : emptyCenter ? [emptyCenter.longitude, emptyCenter.latitude] : [0, 0],
      zoom: !first && emptyCenter ? EMPTY_CENTER_ZOOM : SINGLE_POINT_ZOOM,
      // Atribuição compacta no mesmo canto do logo (ver `attributionCorner`, mesma ideia do nativo
      // acima): canto padrão livre na maioria das telas; `'top-right'` quando o rodapé do mapa já
      // tem conteúdo de ponta a ponta (achado real medindo P03/P05, 03/12/2026 — o "i" nascia
      // embaixo do botão "Centralizar no meu local" ou atrás do balão de destino).
      logoPosition: attributionCorner === 'top-right' ? 'top-right' : 'bottom-left',
      attributionControl: false,
    });
    map.addControl(new mapboxgl.AttributionControl({ compact: true }), attributionCorner);
    mapRef.current = map;
    // Rede de segurança (ficha, "camada ausente não pode derrubar o mapa"): se o estilo próprio
    // falhar ao carregar (ex. fonte indisponível), o mapa volta ao `dark-v11` de fábrica — sem cor
    // da marca, mas nunca em branco/quebrado. `fellBackRef` evita um loop se o PRÓPRIO `dark-v11`
    // também falhar (ex. token inválido): aí não há mais para onde cair.
    let fellBack = false;
    map.on('error', (event) => {
      if (fellBack) return;
      if (event.error?.message?.toLowerCase().includes('style')) {
        fellBack = true;
        map.setStyle('mapbox://styles/mapbox/dark-v11');
      }
    });
    // UM só listener de `load`, registrado aqui (não a cada mudança de `points`/`routeLine` — ver
    // efeito abaixo). Lê `latestRef` no momento em que o estilo termina de carregar, nunca o que
    // `points` valia quando o `useEffect` de criação rodou. Evitar empilhar um `once('load', …)`
    // por render era o ponto frágil da versão anterior: se o PRIMEIRO desses listeners lançasse
    // (ex.: mapa já desmontado numa troca de tela rápida), o `forEach` interno do emissor de
    // eventos do mapbox-gl para no primeiro erro e os listeners seguintes — com os dados certos —
    // nunca chegam a rodar. Com um listener só, não existe "seguinte" para perder.
    // Aplicar quando DER: `load` não é o único momento em que o mapa fica pronto. Medido no fluxo
    // REAL P01→P04→P05 (03/12/2026, Atlas): a cotação chega DEPOIS do mapa nascer, e quando
    // `points` finalmente muda o `isStyleLoaded()` ainda é `false` (o estilo carregou, mas as
    // fontes/telas ainda estavam baixando). O efeito de atualização desistia, nada reagendava, e a
    // tela ficava com o mapa certo e NENHUM marcador — exatamente o defeito que a captura mostrava.
    // Por isso: um pedido pendente (`pendingRef`) e gatilhos permanentes (não `once`, não um por
    // render — são registrados uma vez e morrem com `map.remove()`, então não empilham).
    const aplicarSePuder = () => {
      if (!pendingRef.current || !map.isStyleLoaded()) return;
      pendingRef.current = false;
      applyRouteState(map, latestRef.current.points, latestRef.current.routeLine, latestRef.current.fitPadding, latestRef.current.maxZoomLevel);
    };
    // `load` e `idle`, NÃO `styledata`: medido em 03/12/2026 — o `styledata` dispara às dezenas
    // enquanto a cena ainda está se montando, e `isStyleLoaded()` já diz `true` ali. `idle` só
    // dispara com a renderização assentada, e volta a disparar a cada mudança — é o gatilho certo
    // para repetir o que ficou pendente.
    map.on('load', aplicarSePuder);
    map.on('idle', aplicarSePuder);
    // Sinal só para a ferramenta de qualidade-tela esperar o mapa de verdade (ladrilhos pintados), em vez de
    // um `waitForTimeout` fixo que corria o risco de fotografar o mapa ainda azul liso (achado real,
    // 31/12/2026) — nunca lido pelo app em produção, só um atributo no DOM.
    map.on('idle', () => {
      if (containerRef.current) (containerRef.current as unknown as { dataset: Record<string, string> }).dataset['mapaPronto'] = '1';
    });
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
    // Marca o pedido ANTES de tentar: se o estilo ainda não estiver pronto, quem aplica é
    // `aplicarSePuder` no próximo `styledata`/`idle` do mapa — nada se perde por timing.
    pendingRef.current = true;
    if (!map.isStyleLoaded()) return;
    pendingRef.current = false;
    applyRouteState(map, points, routeLine, fitPadding, maxZoomLevel);
  }, [points, routeLine, fitPadding, maxZoomLevel]);

  // Eleva o logo/atribuição por cima do painel flutuante (ver `attributionOffsetBottom` em
  // `RideRouteMap.tsx`) — `mapbox-gl` só posiciona por CANTO (`bottom-left`), então o ajuste fino é
  // uma margem no próprio elemento do controle, não uma prop do SDK.
  useEffect(() => {
    if (attributionCorner !== 'bottom-left') return;
    // `HTMLDivElement` aqui é só o shim mínimo do RN/react-native-web (o `tsconfig` do app não tem
    // `lib: dom` — canário deliberado contra código web colar em arquivo nativo, ver `tsconfig.json`
    // e `mapStyle.ts`): sem `querySelector`/`style` de verdade no tipo, só em tempo de execução
    // (sempre um `<div>` real no navegador). Cast local e estreito, não a `lib` do projeto inteira.
    const container = containerRef.current as unknown as {
      querySelector(selector: string): { style: { marginBottom: string; display: string; flexDirection: string; alignItems: string; gap: string } } | null;
    } | null;
    const corner = container?.querySelector('.mapboxgl-ctrl-bottom-left');
    if (corner) {
      corner.style.marginBottom = `${attributionOffsetBottom}px`;
      // Logo e "i" de atribuição LADO A LADO, não empilhados (achado do dono, 30/12/2026: em
      // telas baixas com painel alto, a pilha vertical da `mapboxgl-gl.css` de fábrica — logo
      // em cima, atribuição embaixo — somava ~73px e invadia o botão de voltar). O próprio
      // `AttributionControl({ compact: true })` já pede a versão compacta (só o "i", sem o texto
      // legal por extenso) — isto só muda a DIREÇÃO da pilha, não esconde nada.
      corner.style.display = 'flex';
      corner.style.flexDirection = 'row';
      corner.style.alignItems = 'center';
      corner.style.gap = '4px';
    }
  }, [attributionCorner, attributionOffsetBottom]);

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
