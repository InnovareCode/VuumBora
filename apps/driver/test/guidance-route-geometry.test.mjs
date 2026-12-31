// Pré-processamento da rota (F3): decodifica o polyline e acumula distância uma vez só.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodePolyline } from '@vuumbora/domain';
import { buildRouteGeometry } from '../src/navigation/guidance/routeGeometry.ts';
import { buildRoute, metersToPoint } from './guidance/fixtures.ts';

test('buildRouteGeometry: cumulativeM cresce monotonicamente e bate com a distância total', () => {
  const route = buildRoute(
    [
      [0, 0],
      [100, 0],
      [100, 100],
    ],
    [
      { startIdx: 0, endIdx: 1 },
      { startIdx: 1, endIdx: 2 },
    ],
  );
  const geometry = buildRouteGeometry(route);
  assert.equal(geometry.cumulativeM.length, 3);
  assert.equal(geometry.cumulativeM[0], 0);
  assert.ok(Math.abs(geometry.cumulativeM[1] - 100) < 1);
  assert.ok(Math.abs(geometry.cumulativeM[2] - 200) < 1);
  assert.ok(Math.abs(geometry.totalDistanceM - 200) < 1);
  assert.deepEqual(
    geometry.steps.map((s) => [s.startIdx, s.endIdx]),
    [
      [0, 1],
      [1, 2],
    ],
  );
});

test('buildRouteGeometry: geometryRange fora da faixa do polyline decodificado lança RangeError', () => {
  // Montado à mão, sem passar pelo helper `buildRoute` (que não deixa construir um passo cujo
  // índice nem existe no polyline) — aqui o objetivo é justamente testar essa validação.
  const points = [metersToPoint(0, 0), metersToPoint(100, 0)];
  const route = {
    leg: 'destination',
    distanceM: 100,
    durationS: 10,
    polyline: encodePolyline(points),
    steps: [
      {
        maneuver: { type: 'continue', location: { lat: points[1].latitude, lng: points[1].longitude }, bearingAfter: 0 },
        street: null,
        distanceM: 100,
        durationS: 10,
        geometryRange: [0, 5],
        banner: { primary: 'Rua de teste' },
        voice: [],
      },
    ],
    issuedAt: '2026-12-30T12:00:00.000Z',
  };
  assert.throws(() => buildRouteGeometry(route), RangeError);
});

test('buildRouteGeometry: polyline com menos de 2 pontos lança RangeError', () => {
  const route = buildRoute([[0, 0]], []);
  // `buildStep` nem roda (sem passos), então o erro vem do próprio polyline de 1 ponto.
  assert.throws(() => buildRouteGeometry(route), RangeError);
});
