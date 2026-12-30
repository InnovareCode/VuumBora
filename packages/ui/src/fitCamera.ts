import { clampFitPadding, type FitPadding } from './clampFitPadding';

export interface FitCoordinate {
  readonly latitude: number;
  readonly longitude: number;
}

export interface FitCameraInput {
  readonly coordinates: readonly FitCoordinate[];
  /** Tamanho do mapa em pontos (dp). */
  readonly size: { readonly width: number; readonly height: number };
  readonly padding: FitPadding;
  readonly maxZoom: number;
}

export interface FittedCamera {
  readonly center: readonly [longitude: number, latitude: number];
  readonly zoom: number;
}

/** Lado do mundo em pontos no zoom 0 (ladrilho de 512 do Mapbox GL). */
const WORLD_SIZE = 512;

/** Web Mercator, de 0 a 1 nos dois eixos (y cresce para o sul). */
function project({ latitude, longitude }: FitCoordinate): { readonly x: number; readonly y: number } {
  const sin = Math.sin((latitude * Math.PI) / 180);
  return { x: (longitude + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) };
}

/**
 * Centro e zoom que põem todas as coordenadas dentro da área livre do mapa (o que sobra das folgas). Norte para cima, sem
 * inclinação. `undefined`: nada a enquadrar, ou mapa ainda sem tamanho.
 *
 * Existe porque o `bounds` do `@rnmapbox/maps` no Android calcula com a folga que o mapa JÁ tinha: quando o painel é medido
 * depois do mapa, ou a fase muda, os pinos saíam da tela ou ficavam atrás do painel (visto no aparelho em 30/12/2026).
 */
export function fitCamera({ coordinates, size, padding, maxZoom }: FitCameraInput): FittedCamera | undefined {
  if (coordinates.length === 0 || size.width <= 0 || size.height <= 0) return undefined;
  const pad = clampFitPadding(padding, size);
  const points = coordinates.map(project);
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(
    (size.width - pad.left - pad.right) / ((east - west) * WORLD_SIZE),
    (size.height - pad.top - pad.bottom) / ((south - north) * WORLD_SIZE),
  );
  const zoom = Math.max(0, Math.min(maxZoom, Math.log2(scale)));
  // O meio da área livre não é o meio do mapa: desloca o centro pela metade da diferença das folgas.
  const world = WORLD_SIZE * 2 ** zoom;
  const x = (west + east) / 2 + (pad.right - pad.left) / 2 / world;
  const y = (north + south) / 2 + (pad.bottom - pad.top) / 2 / world;
  return { center: [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI], zoom };
}
