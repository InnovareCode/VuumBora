/**
 * Pré-processa um `DriverRoute` (F1) UMA VEZ, ao entrar no trecho: decodifica o polyline e acumula a
 * distância ponto a ponto. `guidanceEngine.ts` usa isso para nunca recalcular a rota inteira a cada
 * leitura de GPS — só uma janela em torno da última posição conhecida.
 */
import { decodePolyline, type GeoPoint } from '@vuumbora/domain';
import type { DriverRoute } from '@vuumbora/api-client/driver';
import { distanceM } from './geometry';

export interface StepRange {
  readonly startIdx: number;
  readonly endIdx: number;
  /** Distância acumulada (m) do início da rota até o início/fim deste passo. */
  readonly startCumM: number;
  readonly endCumM: number;
}

export interface RouteGeometry {
  readonly points: readonly GeoPoint[];
  /** `cumulativeM[i]` = distância (m) do início da rota até `points[i]`. Mesmo tamanho de `points`. */
  readonly cumulativeM: readonly number[];
  readonly steps: readonly StepRange[];
  readonly totalDistanceM: number;
}

/** `route.polyline` com menos de 2 pontos, ou `geometryRange` fora da faixa decodificada, lança `RangeError`. */
export function buildRouteGeometry(route: DriverRoute): RouteGeometry {
  const points = decodePolyline(route.polyline);
  if (points.length < 2) throw new RangeError('rota precisa de pelo menos 2 pontos decodificados');
  if (route.steps.length === 0) throw new RangeError('rota precisa de pelo menos 1 passo');

  const cumulativeM: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cumulativeM.push(cumulativeM[i - 1]! + distanceM(points[i - 1]!, points[i]!));
  }

  const steps: StepRange[] = route.steps.map(({ geometryRange: [startIdx, endIdx] }) => {
    if (!Number.isInteger(startIdx) || !Number.isInteger(endIdx) || startIdx < 0 || endIdx >= points.length || startIdx > endIdx) {
      throw new RangeError(`geometryRange inválido no passo: [${startIdx}, ${endIdx}] (polyline tem ${points.length} pontos)`);
    }
    return { startIdx, endIdx, startCumM: cumulativeM[startIdx]!, endCumM: cumulativeM[endIdx]! };
  });

  return { points, cumulativeM, steps, totalDistanceM: cumulativeM[cumulativeM.length - 1]! };
}
