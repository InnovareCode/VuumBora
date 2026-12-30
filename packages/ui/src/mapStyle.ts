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
 * Deliberadamente MÍNIMO: poucas camadas (fundo, água, área verde/urbana, prédio, via). Cada filtro
 * que não bater com o dado real (campo renomeado, versão nova do tileset) só deixa aquela camada
 * SEM NADA pintado por ela — nunca derruba o mapa inteiro (regra da ficha: "camada ausente não pode
 * derrubar o mapa"). Sem rótulo de nenhum tipo: a referência aprovada não mostra texto sobre o mapa.
 *
 * Prova: só no alvo WEB (`RideRouteMap.web.tsx`, Playwright) — o mesmo objeto, serializado, alimenta
 * o nativo (`RideRouteMap.tsx`) via `styleJSON`, com `onMapLoadingError` caindo para
 * `Mapbox.StyleURL.Dark` se o estilo falhar. Não pôde ser visto rodando de verdade em iOS/Android
 * (sem device/emulador neste ambiente) — ver handoff.
 */
const MAJOR_ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const PARK_LANDUSE_CLASSES = ['park', 'national_park', 'protected_area', 'wood', 'scrub', 'cemetery', 'pitch', 'grass'];

const IS_MAJOR_ROAD = ['in', ['get', 'class'], ['literal', MAJOR_ROAD_CLASSES]];
const IS_PARK_LANDUSE = ['in', ['get', 'class'], ['literal', PARK_LANDUSE_CLASSES]];

/**
 * Objeto puro (sem tipo de `mapbox-gl` aqui — este arquivo também é importado pelo lado nativo, que
 * só o serializa com `JSON.stringify`; quem consome no web aplica o cast para o tipo da lib).
 */
export const VUUMBORA_MAP_STYLE = {
  version: 8,
  name: 'VuumBora',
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
      paint: { 'fill-color': tokens.color.map.block, 'fill-opacity': 0.5 },
    },
    {
      id: 'road-minor',
      type: 'line',
      source: 'composite',
      'source-layer': 'road',
      filter: ['!', IS_MAJOR_ROAD],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': tokens.color.map.roadMinor, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 16, 2.5] },
    },
    {
      id: 'road-major',
      type: 'line',
      source: 'composite',
      'source-layer': 'road',
      filter: IS_MAJOR_ROAD,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': tokens.color.map.roadMajor, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 5] },
    },
  ],
};

/**
 * O mesmo mapa com NOME DE RUA, só para escolher um ponto à mão (`PinPickerMap`): ali a pessoa precisa ler onde está.
 * As telas de corrida continuam sem rótulo, como na proposta aprovada.
 */
export const VUUMBORA_MAP_STYLE_LABELED = {
  ...VUUMBORA_MAP_STYLE,
  glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
  layers: [
    ...VUUMBORA_MAP_STYLE.layers,
    {
      id: 'road-label',
      type: 'symbol',
      source: 'composite',
      'source-layer': 'road',
      filter: ['has', 'name'],
      layout: {
        'symbol-placement': 'line',
        'text-field': ['get', 'name'],
        'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
        'text-size': 12,
        'symbol-spacing': 320,
      },
      paint: { 'text-color': tokens.color.text.secondary, 'text-halo-color': tokens.color.map.land, 'text-halo-width': 1.5 },
    },
  ],
};

export const VUUMBORA_MAP_STYLE_LABELED_JSON = JSON.stringify(VUUMBORA_MAP_STYLE_LABELED);

/** Pronto para `MapView.styleJSON` (nativo) — ver nota do módulo. */
export const VUUMBORA_MAP_STYLE_JSON = JSON.stringify(VUUMBORA_MAP_STYLE);
