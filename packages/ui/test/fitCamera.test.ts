import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCamera, type FitCoordinate, type FittedCamera } from '../src/fitCamera';

const size = { width: 411, height: 852 };
const padding = { top: 64, bottom: 321, left: 40, right: 40 };
const origin = { latitude: -5.92, longitude: -35.27 };
const destination = { latitude: -5.8, longitude: -35.2 };

/** Onde a coordenada cai na tela, pela câmera (Web Mercator, ladrilho de 512). */
function toScreen(point: FitCoordinate, camera: FittedCamera) {
  const y = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
  const world = 512 * 2 ** camera.zoom;
  return {
    x: size.width / 2 + ((point.longitude - camera.center[0]) / 360) * world,
    y: size.height / 2 + (y(point.latitude) - y(camera.center[1])) * world,
  };
}

test('origem e destino caem na área livre, encostados na folga do eixo mais apertado', () => {
  const camera = fitCamera({ coordinates: [origin, destination], size, padding, maxZoom: 17 })!;
  const a = toScreen(origin, camera);
  const b = toScreen(destination, camera);
  for (const point of [a, b]) {
    assert.ok(point.x >= 39.9 && point.x <= size.width - 39.9, `x ${point.x}`);
    assert.ok(point.y >= 63.9 && point.y <= size.height - 320.9, `y ${point.y}`);
  }
  assert.ok(Math.abs(b.y - 64) < 0.5 && Math.abs(a.y - (size.height - 321)) < 0.5);
});

test('um ponto só: zoom no teto e no meio da área livre', () => {
  const camera = fitCamera({ coordinates: [origin], size, padding, maxZoom: 15 })!;
  assert.equal(camera.zoom, 15);
  const point = toScreen(origin, camera);
  assert.ok(Math.abs(point.x - 205.5) < 0.5 && Math.abs(point.y - (64 + (size.height - 385) / 2)) < 0.5);
});

test('painel maior que o mapa não gera número inválido; sem ponto ou sem tamanho não há câmera', () => {
  const camera = fitCamera({ coordinates: [origin, destination], size, padding: { ...padding, bottom: 2000 }, maxZoom: 17 })!;
  assert.ok([...camera.center, camera.zoom].every(Number.isFinite));
  assert.equal(fitCamera({ coordinates: [], size, padding, maxZoom: 17 }), undefined);
  assert.equal(fitCamera({ coordinates: [origin], size: { width: 0, height: 0 }, padding, maxZoom: 17 }), undefined);
});
