import { tokens } from '@vuumbora/tokens';

/**
 * Estilo próprio do mapa, na paleta da marca (`docs/layout-mapa-painel.md` §8, aprovado pelo dono
 * em 30/12/2026): MESMA fonte vetorial pública que o `dark-v11` da Mapbox usa
 * (`mapbox://mapbox.mapbox-streets-v8`), recolorida com `color.map.*` — e não um recolorir EM CIMA
 * do `dark-v11` pronto. `@rnmapbox/maps` (nativo) não expõe `getStyle()`/`setPaintProperty()` como o
 * `mapbox-gl` (web) para mudar a cor de uma camada já existente em tempo de execução (conferido em
 * `node_modules/@rnmapbox/maps`: sem essa API). Escrever o estilo do zero, com o MESMO conjunto
 * público e estável de `source-layer` (schema documentado do Streets v8), é o único jeito de ter o
 * mesmo resultado nos dois alvos com uma API só — `styleJSON` no nativo (`MapView`), `style` no
 * `mapbox-gl` (web).
 *
 * Deliberadamente MÍNIMO: poucas camadas (fundo, água, área verde/urbana, prédio, via, rótulos). Cada filtro
 * que não bater com o dado real (campo renomeado, versão nova do tileset) só deixa aquela camada
 * SEM NADA pintado por ela — nunca derruba o mapa inteiro (regra da ficha: "camada ausente não pode
 * derrubar o mapa").
 *
 * Rótulos aparecem conforme a pessoa AMPLIA (pedido do dono em 31/12/2026; a versão de 30/12 não tinha texto nenhum):
 * bairro, avenida, rua, ponto de referência e número da casa. De longe o mapa segue limpo, como na referência aprovada.
 *
 * Prova: só no alvo WEB (`RideRouteMap.web.tsx`, Playwright) — o mesmo objeto, serializado, alimenta
 * o nativo (`RideRouteMap.tsx`) via `styleJSON`, com `onMapLoadingError` caindo para
 * `Mapbox.StyleURL.Dark` se o estilo falhar. Não pôde ser visto rodando de verdade em iOS/Android
 * (sem device/emulador neste ambiente) — ver handoff.
 */
const MAJOR_ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const PARK_LANDUSE_CLASSES = ['park', 'national_park', 'protected_area', 'wood', 'scrub', 'cemetery', 'pitch', 'grass'];

const IS_MAJOR_ROAD = ['in', ['get', 'class'], ['literal', MAJOR_ROAD_CLASSES]];
/** Calçada, escada, trilho e afins: finos em qualquer zoom, senão viram "ruas" ao ampliar. */
const IS_NARROW_WAY = ['in', ['get', 'class'], ['literal', ['path', 'pedestrian', 'major_rail', 'minor_rail', 'service_rail', 'aerialway', 'ferry', 'golf']]];
const IS_PARK_LANDUSE = ['in', ['get', 'class'], ['literal', PARK_LANDUSE_CLASSES]];

const STREET_NAME = { 'symbol-placement': 'line', 'symbol-spacing': 100, 'text-field': ['get', 'name'], 'text-max-angle': 60, 'text-padding': 0 };

interface LabelOptions {
  readonly minzoom: number;
  readonly maxzoom?: number;
  readonly filter?: readonly unknown[];
  readonly layout: Readonly<Record<string, unknown>>;
  readonly color?: string;
}

/** Texto com contorno da cor do terreno: legível em cima de rua, quadra e água. */
function label(id: string, sourceLayer: string, { color = tokens.color.text.secondary, layout, ...rest }: LabelOptions) {
  return {
    id,
    type: 'symbol',
    source: 'composite',
    'source-layer': sourceLayer,
    ...rest,
    layout: { 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], ...layout },
    paint: { 'text-color': color, 'text-halo-color': tokens.color.map.land, 'text-halo-width': 1.5 },
  };
}

/**
 * Objeto puro (sem tipo de `mapbox-gl` aqui — este arquivo também é importado pelo lado nativo, que
 * só o serializa com `JSON.stringify`; quem consome no web aplica o cast para o tipo da lib).
 */
export const VUUMBORA_MAP_STYLE = {
  version: 8,
  name: 'VuumBora',
  glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
  sources: {
    composite: { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': tokens.color.map.land } },
    {
      id: 'landuse-park',
      type: 'fill',
      source: 'composite',
      'source-layer': 'landuse',
      filter: IS_PARK_LANDUSE,
      paint: { 'fill-color': tokens.color.map.park },
    },
    {
      id: 'landuse-other',
      type: 'fill',
      source: 'composite',
      'source-layer': 'landuse',
      filter: ['!', IS_PARK_LANDUSE],
      paint: { 'fill-color': tokens.color.map.block },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'composite',
      'source-layer': 'water',
      paint: { 'fill-color': tokens.color.map.water },
    },
    {
      id: 'building',
      type: 'fill',
      source: 'composite',
      'source-layer': 'building',
      // Cor de rua secundária, translúcida: com a da quadra o prédio não se distinguia do terreno.
      paint: { 'fill-color': tokens.color.map.roadMinor, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0.25, 17, 0.55] },
    },
    {
      id: 'road-narrow',
      type: 'line',
      source: 'composite',
      'source-layer': 'road',
      minzoom: 14,
      filter: IS_NARROW_WAY,
      paint: { 'line-color': tokens.color.map.roadMinor, 'line-width': 1 },
    },
    {
      id: 'road-minor',
      type: 'line',
      source: 'composite',
      'source-layer': 'road',
      filter: ['all', ['!', IS_MAJOR_ROAD], ['!', IS_NARROW_WAY]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': tokens.color.map.roadMinor, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 16, 4, 18, 12, 20, 32] },
    },
    {
      id: 'road-major',
      type: 'line',
      source: 'composite',
      'source-layer': 'road',
      filter: IS_MAJOR_ROAD,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': tokens.color.map.roadMajor, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 7, 18, 18, 20, 44] },
    },
    // Ordem = prioridade: a camada de cima ocupa o espaço primeiro. Rua ganha de estabelecimento, avenida ganha de rua.
    label('housenum-label', 'housenum_label', {
      minzoom: 17,
      layout: { 'text-field': ['get', 'house_num'], 'text-size': 11 },
      color: tokens.color.text.muted,
    }),
    label('poi-label', 'poi_label', {
      minzoom: 15,
      // `filterrank` 1 = mais importante; ampliar libera os menores.
      filter: ['<=', ['get', 'filterrank'], ['step', ['zoom'], 1, 16, 3, 17, 5]],
      layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-max-width': 8, 'text-padding': 8 },
      color: tokens.color.text.muted,
    }),
    // Rua curta não comporta a repetição ao longo da linha: um nome no meio pega as que sobrariam (medido em Natal).
    label('road-label-center', 'road', {
      minzoom: 15.5,
      filter: ['all', ['has', 'name'], ['!', IS_NARROW_WAY]],
      layout: { ...STREET_NAME, 'symbol-placement': 'line-center', 'text-size': 12 },
    }),
    label('road-label-minor', 'road', {
      minzoom: 14.5,
      filter: ['all', ['has', 'name'], ['!', IS_MAJOR_ROAD], ['!', IS_NARROW_WAY]],
      layout: { ...STREET_NAME, 'text-size': 12 },
    }),
    label('road-label-major', 'road', {
      minzoom: 13,
      filter: ['all', ['has', 'name'], IS_MAJOR_ROAD],
      layout: { ...STREET_NAME, 'text-size': 13 },
      color: tokens.color.text.primary,
    }),
    label('neighborhood-label', 'place_label', {
      minzoom: 11,
      maxzoom: 15,
      filter: ['==', ['get', 'class'], 'settlement_subdivision'],
      layout: { 'text-field': ['get', 'name'], 'text-size': 12, 'text-max-width': 7 },
    }),
  ],
};

/** A linha da rota entra ABAIXO desta camada, para não cobrir o nome da rua. Só existe no nosso estilo, não no reserva. */
export const MAP_FIRST_LABEL_LAYER_ID = 'housenum-label';

/** Pronto para `MapView.styleJSON` (nativo) — ver nota do módulo. */
export const VUUMBORA_MAP_STYLE_JSON = JSON.stringify(VUUMBORA_MAP_STYLE);
