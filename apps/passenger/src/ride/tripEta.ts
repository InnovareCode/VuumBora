/**
 * Previsões da corrida real (modo `http`), calculadas no aparelho a partir da posição do motorista (`trip.location`). Puro,
 * testado em `test/tripEta.test.mjs`. Nenhuma chamada ao Mapbox: a rota é a que a cotação já trouxe.
 *
 * Sem a rota (app reaberto no meio da corrida), vale a mesma estimativa do despacho (`apps/api/src/dispatch/matrix.ts`):
 * linha reta × 1,4 a 25 km/h.
 */
import type { GeoPoint } from '@vuumbora/domain';

const DETOUR_FACTOR = 1.4;
const SPEED_MPS = 25_000 / 3600;
const EARTH_RADIUS_M = 6_371_000;
/** Mais longe que isto da rota, o motorista tomou outro caminho: a fração da rota não diz mais nada. */
const OFF_ROUTE_M = 1500;

export interface KnownRoute {
  readonly points: readonly GeoPoint[];
  readonly durationS: number;
}

export function distanceM(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const x = (b.longitude - a.longitude) * rad * Math.cos(((a.latitude + b.latitude) / 2) * rad);
  return Math.hypot(x, (b.latitude - a.latitude) * rad) * EARTH_RADIUS_M;
}

function toMinutes(seconds: number): number {
  return seconds < 30 ? 0 : Math.max(1, Math.round(seconds / 60));
}

function straightLineSeconds(from: GeoPoint, to: GeoPoint): number {
  return (distanceM(from, to) * DETOUR_FACTOR) / SPEED_MPS;
}

/** Minutos até o embarque; 0 = menos de meio minuto. */
export function pickupMinutes(driver: GeoPoint, pickup: GeoPoint): number {
  return toMinutes(straightLineSeconds(driver, pickup));
}

/** Minutos até o destino: a parte que falta da rota cotada, ou a linha reta quando a rota não serve. */
export function destinationMinutes(driver: GeoPoint, destination: GeoPoint, route?: KnownRoute): number {
  const fallback = straightLineSeconds(driver, destination);
  if (!route || route.points.length < 2) return toMinutes(fallback);

  let nearest = 0;
  let nearestM = Number.POSITIVE_INFINITY;
  route.points.forEach((point, index) => {
    const d = distanceM(driver, point);
    if (d < nearestM) {
      nearestM = d;
      nearest = index;
    }
  });
  if (nearestM > OFF_ROUTE_M) return toMinutes(fallback);

  let total = 0;
  let remaining = 0;
  for (let i = 1; i < route.points.length; i += 1) {
    const leg = distanceM(route.points[i - 1]!, route.points[i]!);
    total += leg;
    if (i > nearest) remaining += leg;
  }
  return toMinutes(total > 0 ? (route.durationS * remaining) / total : fallback);
}
