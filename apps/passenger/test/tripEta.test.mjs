// Previsões da corrida real a partir da posição do motorista (`src/ride/tripEta.ts`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceM, pickupEstimate, toMinutes, tripEstimate, tripPercent } from '../src/ride/tripEta.ts';

const at = (latitude, longitude = -35.2) => ({ latitude, longitude });
const ROUTE = { points: [at(-5.8), at(-5.81), at(-5.82), at(-5.83), at(-5.84)], durationS: 1200 };

test('distância: 0,01 grau de latitude são cerca de 1,1 km', () => {
  assert.ok(Math.abs(distanceM(at(-5.8), at(-5.81)) - 1112) < 5);
});

test('embarque: linha reta x 1,4 a 25 km/h, e 0 quando já está ao lado', () => {
  const far = pickupEstimate(at(-5.8), at(-5.81));
  assert.equal(toMinutes(far.seconds), 4);
  assert.equal(far.needsRoute, true);
  assert.equal(far.line, undefined);
  assert.equal(toMinutes(pickupEstimate(at(-5.8), at(-5.8001)).seconds), 0);
});

test('embarque com rota: distância, tempo e traço só do que falta, mesmo entre dois vértices', () => {
  const half = pickupEstimate(at(-5.816), at(-5.84), ROUTE);
  assert.equal(half.needsRoute, false);
  assert.equal(toMinutes(half.seconds), 12); // 60% de 20 min
  assert.ok(Math.abs(half.distanceM - distanceM(at(-5.816), at(-5.84))) < 5);
  assert.deepEqual(half.line.slice(2), ROUTE.points.slice(2));
  assert.equal(half.line.length, 5);
});

test('embarque: ~55 m ao lado ainda é a rota; ~220 m é outro caminho e pede rota nova', () => {
  assert.equal(pickupEstimate(at(-5.815, -35.2005), at(-5.84), ROUTE).needsRoute, false);
  const off = pickupEstimate(at(-5.815, -35.202), at(-5.84), ROUTE);
  assert.equal(off.needsRoute, true);
  assert.equal(off.line, undefined);
});

test('destino: a parte que falta da rota cotada', () => {
  assert.equal(toMinutes(tripEstimate(ROUTE.points[0], ROUTE.points[4], ROUTE).seconds), 20);
  assert.equal(toMinutes(tripEstimate(ROUTE.points[2], ROUTE.points[4], ROUTE).seconds), 10);
  assert.ok(Math.abs(tripEstimate(ROUTE.points[2], ROUTE.points[4], ROUTE).distanceM - 2224) < 10); // metade da rota
  assert.equal(toMinutes(tripEstimate(ROUTE.points[4], ROUTE.points[4], ROUTE).seconds), 0);
});

test('destino: sem rota, ou longe dela, cai para a linha reta', () => {
  assert.equal(toMinutes(tripEstimate(at(-5.83), at(-5.84)).seconds), 4);
  assert.deepEqual(tripEstimate(at(-5.84, -35.25), at(-5.84), ROUTE), tripEstimate(at(-5.84, -35.25), at(-5.84)));
});

test('destino: o traço sai do carro e encurta conforme ele anda; fora da rota o app pede outra', () => {
  const start = tripEstimate(at(-5.805), at(-5.84), ROUTE);
  const later = tripEstimate(at(-5.825), at(-5.84), ROUTE);
  assert.deepEqual(start.line[0], at(-5.805), 'começa no carro');
  assert.deepEqual(later.line[0], at(-5.825));
  assert.deepEqual(later.line.slice(2), ROUTE.points.slice(3), 'o que ficou para trás some');
  assert.ok(later.line.length < start.line.length && later.seconds < start.seconds);
  assert.equal(later.needsRoute, false);
  assert.equal(tripEstimate(at(-5.815, -35.202), at(-5.84), ROUTE).needsRoute, true);
  assert.equal(tripEstimate(at(-5.815), at(-5.84)).needsRoute, true, 'app reaberto: sem rota nenhuma, pede');
});

test('parte andada da viagem: 0 na origem, metade no meio, 100 no destino, sem dividir por zero', () => {
  const [origin, destination] = [at(-5.8), at(-5.84)];
  assert.equal(tripPercent(origin, origin, destination), 0);
  assert.equal(tripPercent(origin, at(-5.82), destination), 50);
  assert.equal(tripPercent(origin, destination, destination), 100);
  assert.equal(tripPercent(origin, origin, origin), 100);
});
