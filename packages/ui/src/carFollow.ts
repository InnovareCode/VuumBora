import { clampFitPadding, type FitPadding } from './clampFitPadding';
import type { FitCoordinate } from './fitCamera';

/**
 * Câmera que segue o carro (pedido do dono, 01/01/2027: "igual à navegação do Uber e da 99"). O carro fica parado na tela e o
 * mapa anda e gira por baixo. Só contas: sem React e sem Mapbox.
 */
export interface CarReading {
  readonly point: FitCoordinate;
  readonly headingDeg?: number | undefined;
  readonly speedMps?: number | undefined;
}

export interface CarPose {
  readonly point: FitCoordinate;
  readonly bearingDeg: number;
}

/** Até esta distância do traço o carro é desenhado sobre a rua: a leitura do GPS balança alguns metros para os lados. */
const SNAP_M = 40;
/** Menos que isto é o GPS tremendo com o carro parado. */
const STILL_M = 4;
const TURN_IN_PLACE_DEG = 20;
/** O rumo olha um trecho à frente, não o pedacinho de rua em que o carro está: sem isto o mapa treme nas curvas. */
const LOOK_AHEAD_M = 20;
const MOVING_MPS = 1.5;
const MIN_COURSE_M = 8;
/** Diferença que só acontece se o carro anda no sentido contrário ao do traço. */
const AGAINST_ROUTE_DEG = 100;

const EARTH_RADIUS_M = 6_371_000;
const RAD = Math.PI / 180;

function toLocal(point: FitCoordinate, origin: FitCoordinate) {
  return {
    x: (point.longitude - origin.longitude) * RAD * Math.cos(origin.latitude * RAD) * EARTH_RADIUS_M,
    y: (point.latitude - origin.latitude) * RAD * EARTH_RADIUS_M,
  };
}

function between(a: FitCoordinate, b: FitCoordinate, t: number): FitCoordinate {
  return { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t };
}

export function distanceMeters(a: FitCoordinate, b: FitCoordinate): number {
  const { x, y } = toLocal(b, a);
  return Math.hypot(x, y);
}

function bearing(a: FitCoordinate, b: FitCoordinate): number {
  const { x, y } = toLocal(b, a);
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}

function angleBetween(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/** O ponto do traço mais perto da leitura, e para onde a rua segue dali. */
function snapToLine(point: FitCoordinate, line: readonly FitCoordinate[]) {
  let best = { distanceM: Infinity, index: 0, point };
  for (let index = 0; index < line.length - 1; index += 1) {
    const a = line[index]!;
    const b = line[index + 1]!;
    const ab = toLocal(b, a);
    const ap = toLocal(point, a);
    const length2 = ab.x * ab.x + ab.y * ab.y;
    const t = length2 === 0 ? 0 : Math.min(1, Math.max(0, (ap.x * ab.x + ap.y * ab.y) / length2));
    const distanceM = Math.hypot(ap.x - ab.x * t, ap.y - ab.y * t);
    if (distanceM < best.distanceM) best = { distanceM, index, point: between(a, b, t) };
  }
  let left = LOOK_AHEAD_M;
  let from = best.point;
  let ahead = best.point;
  for (let index = best.index + 1; index < line.length && left > 0; index += 1) {
    const to = line[index]!;
    const step = distanceMeters(from, to);
    ahead = step > left ? between(from, to, left / step) : to;
    left -= step;
    from = to;
  }
  const atEnd = distanceMeters(best.point, ahead) < 1;
  return { distanceM: best.distanceM, point: best.point, bearingDeg: atEnd ? undefined : bearing(best.point, ahead) };
}

/** Devolve a MESMA pose quando nada mudou de verdade: quem chama usa a identidade para não mexer na câmera. */
export function nextCarPose(previous: CarPose | null, reading: CarReading, line: readonly FitCoordinate[] | undefined): CarPose {
  const snap = line && line.length > 1 ? snapToLine(reading.point, line) : null;
  const onLine = snap !== null && snap.distanceM <= SNAP_M;
  // O Android devolve 0 exato quando não sabe a direção: acreditar nisso deixava o mapa virado para o norte no meio da corrida.
  const heading = reading.headingDeg !== undefined && reading.headingDeg !== 0 && (reading.speedMps ?? 0) >= MOVING_MPS ? reading.headingDeg : undefined;
  const lineBearing = onLine ? snap.bearingDeg : undefined;
  const point = onLine ? snap.point : reading.point;
  const moved = previous ? distanceMeters(previous.point, point) : Infinity;
  const course = previous && moved >= MIN_COURSE_M ? bearing(previous.point, point) : undefined;
  // Contramão só quando o aparelho E o caminho andado dizem a mesma coisa.
  const opposes = (deg: number | undefined) => lineBearing !== undefined && deg !== undefined && angleBetween(lineBearing, deg) > AGAINST_ROUTE_DEG;
  const against = opposes(heading) && (!previous || opposes(course));
  const bearingDeg = (against ? heading : lineBearing) ?? heading ?? course ?? previous?.bearingDeg ?? 0;
  if (previous && moved < STILL_M && angleBetween(previous.bearingDeg, bearingDeg) < TURN_IN_PLACE_DEG) return previous;
  return { point, bearingDeg };
}

export interface CarTrail {
  readonly from: FitCoordinate;
  readonly to: FitCoordinate;
  readonly startedAt: number;
  readonly durationMs: number;
}

/** O traço começando onde o carro está na tela agora: sem isto sobrava um pedaço dele atrás do carro. */
export function trailLine(line: readonly FitCoordinate[], trail: CarTrail | null, now: number): readonly FitCoordinate[] {
  if (!trail || trail.durationMs <= 0) return line;
  const done = Math.max(0, (now - trail.startedAt) / trail.durationMs);
  return done >= 1 ? line : [between(trail.from, trail.to, done), ...line];
}

/** O carro fica um pouco abaixo do meio da área livre: sobra mais rua à frente. */
const AHEAD_RATIO = 0.3;

export function followPadding(fitPadding: FitPadding, size: { readonly width: number; readonly height: number }): FitPadding {
  const { top, bottom } = clampFitPadding(fitPadding, size);
  return { top: Math.round(top + Math.max(0, size.height - top - bottom) * AHEAD_RATIO), bottom: Math.round(bottom), left: 0, right: 0 };
}

/** Onde o carro aparece na tela: o Mapbox centra o ponto na área que sobra das folgas. */
export function followFocus(padding: FitPadding, size: { readonly width: number; readonly height: number }) {
  return { x: (padding.left + size.width - padding.right) / 2, y: (padding.top + size.height - padding.bottom) / 2 };
}

const FOLLOW_ZOOM = 16.5;
const FOLLOW_ZOOM_MIN = 13.5;
const WORLD_M = 2 * Math.PI * EARTH_RADIUS_M;
const TILE = 512;

/**
 * Zoom de quem segue o carro. Com `target` (o embarque, para quem espera), afasta o bastante para os dois caberem em qualquer
 * rumo e aproxima conforme o carro chega. Em passos de meio zoom, para o mapa não respirar a cada leitura.
 */
export function followZoom(point: FitCoordinate, target: FitCoordinate | undefined, padding: FitPadding, size: { readonly width: number; readonly height: number }): number {
  if (!target) return FOLLOW_ZOOM;
  const focus = followFocus(padding, size);
  const free = Math.max(40, Math.min(size.width / 2, size.height - padding.bottom - focus.y, focus.y) - 24);
  const meters = Math.max(1, distanceMeters(point, target));
  const zoom = Math.log2((free * WORLD_M * Math.cos(point.latitude * RAD)) / (meters * TILE));
  return Math.min(FOLLOW_ZOOM, Math.max(FOLLOW_ZOOM_MIN, Math.floor(zoom * 2) / 2));
}
