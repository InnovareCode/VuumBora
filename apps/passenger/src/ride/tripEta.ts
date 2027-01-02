/**
 * Previsões da corrida real (modo `http`), calculadas no aparelho a partir da posição do motorista (`trip.location`). Puro,
 * testado em `test/tripEta.test.mjs`. Nenhuma chamada ao Mapbox: a rota da viagem é a da
 * cotação, e a do embarque (e a da viagem com o app reaberto) vem do servidor (`liveRoute`).
 *
 * Enquanto não há rota, vale a mesma estimativa do despacho (`apps/api/src/dispatch/matrix.ts`):
 * linha reta × 1,4 a 25 km/h.
 */
import type { GeoPoint } from '@vuumbora/domain';

const DETOUR_FACTOR = 1.4;
const SPEED_MPS = 25_000 / 3600;
const EARTH_RADIUS_M = 6_371_000;
/** Mais longe que isto da rota cotada, o motorista tomou outro caminho: a fração da rota não diz mais nada. */
const OFF_ROUTE_M = 1500;
/** Folga curta (erro do GPS + largura da via): passou disso, o app pede o caminho novo. */
const OFF_ROUTE_REFRESH_M = 120;

export interface KnownRoute {
  readonly points: readonly GeoPoint[];
  readonly durationS: number;
}

export function distanceM(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const x = (b.longitude - a.longitude) * rad * Math.cos(((a.latitude + b.latitude) / 2) * rad);
  return Math.hypot(x, (b.latitude - a.latitude) * rad) * EARTH_RADIUS_M;
}

export function toMinutes(seconds: number): number {
  return seconds < 30 ? 0 : Math.max(1, Math.round(seconds / 60));
}

function straightLineSeconds(from: GeoPoint, to: GeoPoint): number {
  return (distanceM(from, to) * DETOUR_FACTOR) / SPEED_MPS;
}

interface RouteProgress {
  /** Distância do motorista à rota. */
  readonly offM: number;
  readonly remainingM: number;
  readonly totalM: number;
  /** O que falta: o ponto da rota onde ele está e os seguintes. */
  readonly ahead: readonly GeoPoint[];
}

/** Onde o motorista está na rota (o ponto mais próximo de qualquer trecho, não só dos vértices). */
function routeProgress(driver: GeoPoint, points: readonly GeoPoint[]): RouteProgress {
  let best = { offM: Number.POSITIVE_INFINITY, leg: 1, at: points[0]! };
  let totalM = 0;
  const scale = Math.cos((driver.latitude * Math.PI) / 180);
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    totalM += distanceM(a, b);
    const dx = (b.longitude - a.longitude) * scale;
    const dy = b.latitude - a.latitude;
    const length2 = dx * dx + dy * dy;
    const raw = length2 === 0 ? 0 : (((driver.longitude - a.longitude) * scale) * dx + (driver.latitude - a.latitude) * dy) / length2;
    const t = Math.min(1, Math.max(0, raw));
    const at = { latitude: a.latitude + dy * t, longitude: a.longitude + (b.longitude - a.longitude) * t };
    const offM = distanceM(driver, at);
    if (offM < best.offM) best = { offM, leg: i, at };
  }
  const ahead = [best.at, ...points.slice(best.leg)];
  const remainingM = ahead.slice(1).reduce((sum, point, i) => sum + distanceM(ahead[i]!, point), 0);
  return { offM: best.offM, remainingM, totalM, ahead };
}

export interface PickupEstimate {
  readonly seconds: number;
  readonly distanceM: number;
  /** Traço do motorista até o embarque; ausente sem rota que sirva. */
  readonly line?: readonly GeoPoint[];
  /** Não há rota, ou o motorista saiu dela: hora de pedir outra. */
  readonly needsRoute: boolean;
}

/** Quanto falta até o embarque: pela rota do servidor, ou pela linha reta enquanto ela não serve. */
export function pickupEstimate(driver: GeoPoint, pickup: GeoPoint, route?: KnownRoute): PickupEstimate {
  if (route && route.points.length > 1) {
    const { offM, remainingM, totalM, ahead } = routeProgress(driver, route.points);
    if (offM <= OFF_ROUTE_REFRESH_M && totalM > 0) {
      return { seconds: (route.durationS * remainingM) / totalM, distanceM: remainingM, line: [driver, ...ahead], needsRoute: false };
    }
  }
  return { seconds: straightLineSeconds(driver, pickup), distanceM: distanceM(driver, pickup) * DETOUR_FACTOR, needsRoute: true };
}

export interface TripEstimate {
  readonly seconds: number;
  readonly distanceM: number;
  /** Traço do carro até o destino: encurta conforme ele anda (pedido do dono, 30/12/2026). */
  readonly line?: readonly GeoPoint[];
  readonly needsRoute: boolean;
}

/** Quanto falta até o destino: a parte que resta da rota, ou a linha reta quando ela não serve. */
export function tripEstimate(driver: GeoPoint, destination: GeoPoint, route?: KnownRoute): TripEstimate {
  if (route && route.points.length > 1) {
    const { offM, remainingM, totalM, ahead } = routeProgress(driver, route.points);
    if (offM <= OFF_ROUTE_M && totalM > 0) {
      return { seconds: (route.durationS * remainingM) / totalM, distanceM: remainingM, line: [driver, ...ahead], needsRoute: offM > OFF_ROUTE_REFRESH_M };
    }
  }
  return { seconds: straightLineSeconds(driver, destination), distanceM: distanceM(driver, destination) * DETOUR_FACTOR, needsRoute: true };
}

/**
 * Quanto do trajeto já foi andado, de 0 a 100, só com as três posições reais. Compara o que ele está longe da origem com o
 * que falta em linha reta: não volta a zero quando a rota é recalculada nem quando o app reabre no meio da viagem.
 */
export function tripPercent(origin: GeoPoint, driver: GeoPoint, destination: GeoPoint): number {
  const done = distanceM(origin, driver);
  const left = distanceM(driver, destination);
  return done + left === 0 ? 100 : Math.round((100 * done) / (done + left));
}
