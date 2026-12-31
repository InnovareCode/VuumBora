// Geometria de base do motor de guiamento (F3): projeção ponto-em-segmento, distância e rumo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bearingDeg, distanceM, projectOnSegment } from '../src/navigation/guidance/geometry.ts';
import { metersToPoint } from './guidance/fixtures.ts';

test('distanceM: 30m leste mede ~30m (tolerância da projeção local)', () => {
  const a = metersToPoint(0, 0);
  const b = metersToPoint(30, 0);
  assert.ok(Math.abs(distanceM(a, b) - 30) < 0.5);
});

test('bearingDeg: leste é 90°, norte é 0°, sul é 180°, oeste é 270°', () => {
  const origin = metersToPoint(0, 0);
  assert.ok(Math.abs(bearingDeg(origin, metersToPoint(10, 0)) - 90) < 0.5);
  assert.ok(Math.abs(bearingDeg(origin, metersToPoint(0, 10)) - 0) < 0.5);
  assert.ok(Math.abs(bearingDeg(origin, metersToPoint(0, -10)) - 180) < 0.5);
  assert.ok(Math.abs(bearingDeg(origin, metersToPoint(-10, 0)) - 270) < 0.5);
});

test('projectOnSegment: ponto exatamente no meio do segmento dá t=0,5 e distância ~0', () => {
  const a = metersToPoint(0, 0);
  const b = metersToPoint(100, 0);
  const p = metersToPoint(50, 0);
  const projection = projectOnSegment(p, a, b);
  assert.ok(Math.abs(projection.t - 0.5) < 0.01);
  assert.ok(projection.distanceM < 0.5);
});

test('projectOnSegment: ponto ao lado do segmento projeta perpendicular, sem extrapolar', () => {
  const a = metersToPoint(0, 0);
  const b = metersToPoint(100, 0);
  const p = metersToPoint(40, 15); // 15m ao norte do trecho, na altura dos 40m
  const projection = projectOnSegment(p, a, b);
  assert.ok(Math.abs(projection.t - 0.4) < 0.02);
  assert.ok(Math.abs(projection.distanceM - 15) < 0.5);
});

test('projectOnSegment: ponto antes do início/depois do fim clampa nas pontas (t=0 ou t=1)', () => {
  const a = metersToPoint(0, 0);
  const b = metersToPoint(100, 0);
  const before = projectOnSegment(metersToPoint(-30, 0), a, b);
  assert.equal(before.t, 0);
  const after = projectOnSegment(metersToPoint(140, 0), a, b);
  assert.equal(after.t, 1);
});
