/**
 * Geometria ponto/segmento do motor de guiamento — SEM React, SEM rede, SEM Mapbox (F3,
 * `docs/plano-navegacao-no-app.md`). Usa projeção equiretangular LOCAL (plano, em metros) em torno
 * de um ponto de origem: erro desprezível na escala de uma rota de cidade (poucos km), e evita
 * trigonometria de grande círculo a cada ponto no caminho quente de `guidanceEngine.ts`.
 */
import type { GeoPoint } from '@vuumbora/domain';

const EARTH_RADIUS_M = 6_371_000;
const RAD_PER_DEG = Math.PI / 180;

export interface LocalXY {
  readonly x: number;
  readonly y: number;
}

/** `point` convertido para metros (x = leste, y = norte) em torno de `origin`. */
export function toLocalXY(point: GeoPoint, origin: GeoPoint): LocalXY {
  const originLatRad = origin.latitude * RAD_PER_DEG;
  return {
    x: (point.longitude - origin.longitude) * RAD_PER_DEG * Math.cos(originLatRad) * EARTH_RADIUS_M,
    y: (point.latitude - origin.latitude) * RAD_PER_DEG * EARTH_RADIUS_M,
  };
}

/** Distância em metros entre `a` e `b` (projeção local, origem em `a`). Só para distâncias curtas. */
export function distanceM(a: GeoPoint, b: GeoPoint): number {
  const { x, y } = toLocalXY(b, a);
  return Math.hypot(x, y);
}

/** Rumo em graus (0–359, 0 = norte, sentido horário) de `a` para `b`. `a === b` devolve 0. */
export function bearingDeg(a: GeoPoint, b: GeoPoint): number {
  const { x, y } = toLocalXY(b, a);
  if (x === 0 && y === 0) return 0;
  const deg = (Math.atan2(x, y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export interface SegmentProjection {
  /** Fração ao longo do segmento `[a, b]`, já clampada em `[0, 1]`. */
  readonly t: number;
  readonly point: GeoPoint;
  readonly distanceM: number;
}

/** Ponto do segmento `[a, b]` mais próximo de `p` (clampado nas pontas, nunca extrapola). */
export function projectOnSegment(p: GeoPoint, a: GeoPoint, b: GeoPoint): SegmentProjection {
  const bXY = toLocalXY(b, a);
  const pXY = toLocalXY(p, a);
  const lenSq = bXY.x * bXY.x + bXY.y * bXY.y;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (pXY.x * bXY.x + pXY.y * bXY.y) / lenSq));
  const projX = bXY.x * t;
  const projY = bXY.y * t;

  const originLatRad = a.latitude * RAD_PER_DEG;
  const point: GeoPoint = {
    latitude: a.latitude + projY / (RAD_PER_DEG * EARTH_RADIUS_M),
    longitude: a.longitude + projX / (RAD_PER_DEG * Math.cos(originLatRad) * EARTH_RADIUS_M),
  };
  return { t, point, distanceM: Math.hypot(pXY.x - projX, pXY.y - projY) };
}
