// Previsões da corrida real a partir da posição do motorista (`src/ride/tripEta.ts`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destinationMinutes, distanceM, pickupMinutes } from '../src/ride/tripEta.ts';

const at = (latitude, longitude = -35.2) => ({ latitude, longitude });
const ROUTE = { points: [at(-5.8), at(-5.81), at(-5.82), at(-5.83), at(-5.84)], durationS: 1200 };

test('distância: 0,01 grau de latitude são cerca de 1,1 km', () => {
  assert.ok(Math.abs(distanceM(at(-5.8), at(-5.81)) - 1112) < 5);
});

test('embarque: linha reta x 1,4 a 25 km/h, e 0 quando já está ao lado', () => {
  assert.equal(pickupMinutes(at(-5.8), at(-5.81)), 4);
  assert.equal(pickupMinutes(at(-5.8), at(-5.8001)), 0);
});

test('destino: a parte que falta da rota cotada', () => {
  assert.equal(destinationMinutes(ROUTE.points[0], ROUTE.points[4], ROUTE), 20);
  assert.equal(destinationMinutes(ROUTE.points[2], ROUTE.points[4], ROUTE), 10);
  assert.equal(destinationMinutes(ROUTE.points[4], ROUTE.points[4], ROUTE), 0);
});

test('destino: sem rota, ou longe dela, cai para a linha reta', () => {
  assert.equal(destinationMinutes(at(-5.83), at(-5.84)), 4);
  assert.equal(destinationMinutes(at(-5.84, -35.25), at(-5.84), ROUTE), destinationMinutes(at(-5.84, -35.25), at(-5.84)));
});
