/**
 * Fixtures SINTÉTICAS para os testes do motor de guiamento (F3) — nada de resposta gravada da
 * Mapbox (seria "store", proibido pelo §2.10.1 — ver `docs/plano-navegacao-no-app.md` seção 2).
 * Monta rotas em METROS (x = leste, y = norte) a partir de uma origem fixa e converte para
 * lat/lng só na hora de empacotar — assim os números dos testes (curva de 40 m, saída de 60 m...)
 * ficam legíveis em vez de diffs de latitude de 6 casas decimais.
 */
import { encodePolyline, type GeoPoint } from '@vuumbora/domain';
import type { DriverManeuverModifier, DriverManeuverType, DriverRoute, DriverRouteStep, DriverRouteVoiceInstruction, LocationFix } from '@vuumbora/api-client/driver';
import { distanceM } from '../../src/navigation/guidance/geometry';

/** Natal, só para os números terem cara de endereço real — não importa qual seja. */
const ORIGIN: GeoPoint = { latitude: -5.79448, longitude: -35.211 };
const EARTH_RADIUS_M = 6_371_000;
const RAD_PER_DEG = Math.PI / 180;

/** Inverso de `toLocalXY` (`src/navigation/guidance/geometry.ts`) — só para fixtures. */
export function metersToPoint(x: number, y: number): GeoPoint {
  const originLatRad = ORIGIN.latitude * RAD_PER_DEG;
  return {
    latitude: ORIGIN.latitude + y / (RAD_PER_DEG * EARTH_RADIUS_M),
    longitude: ORIGIN.longitude + x / (RAD_PER_DEG * Math.cos(originLatRad) * EARTH_RADIUS_M),
  };
}

export interface FixOptions {
  readonly accuracyM?: number;
  readonly speedMps?: number;
}

/** `LocationFix` (o tipo real de `@vuumbora/api-client/driver`) a partir de um deslocamento em metros.
 * `exactOptionalPropertyTypes` não deixa setar `accuracyM`/`speedMps` como `undefined` — por isso só
 * entram no objeto quando o teste de fato os passa. */
export function fixAt(x: number, y: number, options: FixOptions = {}): LocationFix {
  return {
    point: metersToPoint(x, y),
    ...(options.accuracyM !== undefined ? { accuracyM: options.accuracyM } : {}),
    ...(options.speedMps !== undefined ? { speedMps: options.speedMps } : {}),
    at: '2026-12-30T12:00:00.000Z',
    mocked: false,
  };
}

export interface StepSpec {
  readonly startIdx: number;
  readonly endIdx: number;
  readonly type?: DriverManeuverType;
  readonly modifier?: DriverManeuverModifier;
  readonly street?: string | null;
  readonly voice?: readonly DriverRouteVoiceInstruction[];
}

function buildStep(points: readonly GeoPoint[], spec: StepSpec): DriverRouteStep {
  let distance = 0;
  for (let i = spec.startIdx; i < spec.endIdx; i++) distance += distanceM(points[i]!, points[i + 1]!);
  const end = points[spec.endIdx]!;
  return {
    maneuver: {
      type: spec.type ?? 'continue',
      ...(spec.modifier !== undefined ? { modifier: spec.modifier } : {}),
      location: { lat: end.latitude, lng: end.longitude },
      bearingAfter: 0,
    },
    street: spec.street ?? 'Rua de teste',
    distanceM: distance,
    durationS: Math.round(distance / 10), // 10 m/s, só precisa ser > 0 e proporcional
    geometryRange: [spec.startIdx, spec.endIdx],
    banner: { primary: spec.street ?? 'Rua de teste' },
    voice: spec.voice ?? [],
  };
}

/** Monta um `DriverRoute` sintético a partir de pontos em metros (origem fixa) e passos por índice. */
export function buildRoute(pointsXY: ReadonlyArray<readonly [number, number]>, stepSpecs: readonly StepSpec[], leg: DriverRoute['leg'] = 'destination'): DriverRoute {
  const points = pointsXY.map(([x, y]) => metersToPoint(x, y));
  let distanceTotal = 0;
  for (let i = 0; i < points.length - 1; i++) distanceTotal += distanceM(points[i]!, points[i + 1]!);
  const steps = stepSpecs.map((spec) => buildStep(points, spec));
  return {
    leg,
    distanceM: Math.round(distanceTotal),
    durationS: Math.round(distanceTotal / 10),
    polyline: encodePolyline(points),
    steps,
    issuedAt: '2026-12-30T12:00:00.000Z',
  };
}
