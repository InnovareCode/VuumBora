import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceMeters, followFocus, followPadding, followZoom, nextCarPose, trailLine } from '../src/carFollow';

const at = (northM: number, eastM: number) => ({ latitude: -5.8 + northM / 111_195, longitude: -35.2 + eastM / (111_195 * Math.cos((5.8 * Math.PI) / 180)) });
const near = (actual: number, expected: number, slack: number) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} longe de ${expected}`);

test('carro perto do traço é posto na rua e aponta para onde ela segue', () => {
  const pose = nextCarPose(null, { point: at(100, 12) }, [at(0, 0), at(500, 0)]);
  near(distanceMeters(pose.point, at(100, 0)), 0, 0.5);
  near(pose.bearingDeg, 0, 1);
});

test('antes da curva o rumo já olha a rua seguinte', () => {
  const line = [at(0, 0), at(100, 0), at(100, 300)];
  near(nextCarPose(null, { point: at(40, 0) }, line).bearingDeg, 0, 1);
  const turning = nextCarPose(null, { point: at(90, 0) }, line).bearingDeg;
  assert.ok(turning > 20 && turning < 70, String(turning));
  near(nextCarPose(null, { point: at(100, 20) }, line).bearingDeg, 90, 1);
});

test('GPS tremendo com o carro parado não mexe na câmera', () => {
  const first = nextCarPose(null, { point: at(0, 0), headingDeg: 45, speedMps: 8 }, undefined);
  assert.equal(nextCarPose(first, { point: at(2, -2), headingDeg: 200, speedMps: 0 }, undefined), first);
});

test('longe do traço vale a direção do aparelho e, sem ela, o caminho andado', () => {
  const line = [at(0, 0), at(500, 0)];
  assert.equal(nextCarPose(null, { point: at(100, 90), headingDeg: 120, speedMps: 6 }, line).bearingDeg, 120);
  const start = { point: at(0, 100), bearingDeg: 10 };
  near(nextCarPose(start, { point: at(0, 130) }, line).bearingDeg, 90, 1);
});

test('na contramão do traço vale a direção do carro; parado, a do traço', () => {
  const line = [at(0, 0), at(500, 0)];
  assert.equal(nextCarPose(null, { point: at(100, 0), headingDeg: 180, speedMps: 8 }, line).bearingDeg, 180);
  near(nextCarPose(null, { point: at(100, 0), headingDeg: 180, speedMps: 0 }, line).bearingDeg, 0, 1);
});

test('no fim do traço mantém o rumo que tinha', () => {
  const before = { point: at(450, 0), bearingDeg: 0 };
  near(nextCarPose(before, { point: at(500, 0) }, [at(0, 0), at(500, 0)]).bearingDeg, 0, 1);
});

test('o carro aparece no meio da largura, na área livre entre o topo e o painel', () => {
  const size = { width: 360, height: 800 };
  const focus = followFocus(followPadding({ top: 150, bottom: 350, left: 50, right: 40 }, size), size);
  assert.equal(focus.x, 180);
  assert.ok(focus.y > 300 && focus.y < 450, String(focus.y));
});

test('esperando o carro, o zoom afasta com a distância e aproxima quando ele chega', () => {
  const size = { width: 360, height: 800 };
  const padding = followPadding({ top: 150, bottom: 350, left: 0, right: 0 }, size);
  const zoom = (meters: number) => followZoom(at(0, 0), at(meters, 0), padding, size);
  assert.equal(followZoom(at(0, 0), undefined, padding, size), 16.5);
  assert.equal(zoom(20), 16.5);
  assert.ok(zoom(600) < zoom(200));
  assert.equal(zoom(20_000), 13.5);
});

test('o traço começa onde o carro está na tela e encurta junto com ele', () => {
  const line = [at(100, 0), at(500, 0)];
  const trail = { from: at(0, 0), to: at(100, 0), startedAt: 1_000, durationMs: 4_000 };
  near(distanceMeters(trailLine(line, trail, 1_000)[0]!, at(0, 0)), 0, 0.5);
  near(distanceMeters(trailLine(line, trail, 3_000)[0]!, at(50, 0)), 0, 0.5);
  assert.equal(trailLine(line, trail, 5_000), line);
  assert.equal(trailLine(line, null, 3_000), line);
});

test('direção errada do aparelho não vira o mapa: vale a rua por onde o carro está andando', () => {
  const east = [at(0, 0), at(0, 500)];
  const first = nextCarPose(null, { point: at(0, 50) }, east);
  near(nextCarPose(first, { point: at(0, 70), headingDeg: 0, speedMps: 12 }, east).bearingDeg, 90, 1);
  near(nextCarPose(first, { point: at(0, 70), headingDeg: 300, speedMps: 12 }, east).bearingDeg, 90, 1);
  near(nextCarPose(first, { point: at(0, 20), headingDeg: 270, speedMps: 12 }, east).bearingDeg, 270, 1);
});
