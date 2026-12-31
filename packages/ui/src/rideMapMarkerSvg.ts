import { MARKER_ANCHOR, VEHICLE, NEARBY, PERSON, FLAG, type RideMarkerKind } from './RideMapMarker';
import vehicleSource from '../assets/map/vehicle.png';
import passengerSource from '../assets/map/passenger-marker.png';
import destinationSource from '../assets/map/destination-marker.png';

/**
 * Os MESMOS três ícones de `RideMapMarker.tsx`, prontos para o mapa do WEB (Mapbox GL JS), que
 * desenha pontos numa camada `circle`/`symbol` — não com `mapboxgl.Marker` (ver o porquê, grande,
 * no comentário de `applyPoints` em `RideRouteMap.web.tsx`: ele estourava e sumia com os pinos).
 *
 * `symbol`+`icon-image` precisa de uma imagem RASTER já decodificada (`map.loadImage`) — tentei
 * primeiro gerar a pessoa/bandeira como SVG em memória (mesmas coordenadas de `RideMapMarker.tsx`),
 * mas o Mapbox GL JS recusa explicitamente: "Could not load image... Note that SVGs are not
 * supported." (medido ao vivo, 31/12/2026). Por isso elas viram PNG estático
 * (`tools/qualidade-tela/.saida/rasterize-markers.mjs`, script de UMA VEZ — roda de novo só se o
 * desenho do `RideMapMarker.tsx` mudar), do mesmo jeito que `vehicle.png` já é. Pedido do dono
 * (31/12/2026): nada de ponto ou alfinete genérico no lugar destes três.
 */
export const RIDE_MARKER_IMAGE_URI: Record<RideMarkerKind, string> = {
  // Tipam como `number` (convenção do Metro pra nativo) mas no bundle web já são a URL de
  // verdade — mesma confiança que `demoAssets.ts` já usa.
  passenger: passengerSource as unknown as string,
  destination: destinationSource as unknown as string,
  driver: vehicleSource as unknown as string,
  nearby: vehicleSource as unknown as string,
};

/**
 * Tamanho em ponto (CSS px) que cada ícone deve ocupar no mapa — igual ao nativo (`RideMapMarker.tsx`).
 * `icon-size` do Mapbox é uma razão sobre o tamanho NATIVO em pixel da imagem carregada (que só se
 * sabe depois do `map.loadImage` resolver); por isso o chamador calcula
 * `pixelRatio = image.width / pointSize.width` em vez de um número fixo aqui.
 */
export const RIDE_MARKER_POINT_SIZE: Record<RideMarkerKind, { readonly width: number; readonly height: number }> = {
  passenger: PERSON,
  destination: FLAG,
  driver: VEHICLE,
  nearby: NEARBY,
};

function offsetOf(kind: RideMarkerKind): readonly [number, number] {
  const anchor = MARKER_ANCHOR[kind];
  const size = RIDE_MARKER_POINT_SIZE[kind];
  // `icon-anchor` do Mapbox só aceita palavras-chave (center, bottom…); os três ícones ancoram num
  // PONTO qualquer dentro do desenho (ex. o pé da pessoa, não o centro) — por isso `icon-offset`
  // (em px do tamanho exibido, não do pixel nativo) desloca a imagem a partir do centro até esse
  // ponto ficar sobre a coordenada. Mesma conta que `MarkerView`/`anchor` já faz no nativo.
  return [(0.5 - anchor.x) * size.width, (0.5 - anchor.y) * size.height];
}

/** `icon-offset` por marcador — ver `offsetOf`. Usar numa expressão `match` sobre `['get','kind']`. */
export const RIDE_MARKER_ICON_OFFSET: Record<RideMarkerKind, readonly [number, number]> = {
  passenger: offsetOf('passenger'),
  destination: offsetOf('destination'),
  driver: offsetOf('driver'),
  nearby: offsetOf('nearby'),
};
