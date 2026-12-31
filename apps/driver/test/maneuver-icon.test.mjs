import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maneuverIconSpec } from '../src/navigation/guidance/maneuverIcon.ts';

test('maneuverIconSpec: turn right vira seta girada 90°, rótulo "Vire à direita"', () => {
  const spec = maneuverIconSpec({ type: 'turn', modifier: 'right', location: { lat: 0, lng: 0 }, bearingAfter: 90 });
  assert.equal(spec.kind, 'arrow');
  assert.equal(spec.rotationDeg, 90);
  assert.equal(spec.label, 'Vire à direita');
});

test('maneuverIconSpec: turn sem modifier (continue reto) não gira a seta', () => {
  const spec = maneuverIconSpec({ type: 'continue', location: { lat: 0, lng: 0 }, bearingAfter: 0 });
  assert.equal(spec.rotationDeg, 0);
  assert.equal(spec.label, 'Siga em frente');
});

test('maneuverIconSpec: sharp_left gira para o lado certo (negativo)', () => {
  const spec = maneuverIconSpec({ type: 'turn', modifier: 'sharp_left', location: { lat: 0, lng: 0 }, bearingAfter: 0 });
  assert.equal(spec.rotationDeg, -135);
  assert.equal(spec.label, 'Vire bem à esquerda');
});

test('maneuverIconSpec: roundabout ignora a rotação da seta e cita a saída', () => {
  const spec = maneuverIconSpec({ type: 'roundabout', modifier: 'right', exit: 2, location: { lat: 0, lng: 0 }, bearingAfter: 0 });
  assert.equal(spec.kind, 'roundabout');
  assert.equal(spec.rotationDeg, 0);
  assert.equal(spec.label, 'Rotatória, saída 2');
});

test('maneuverIconSpec: arrive e depart têm ícone e rótulo próprios, sem depender de modifier', () => {
  assert.equal(maneuverIconSpec({ type: 'arrive', location: { lat: 0, lng: 0 }, bearingAfter: 0 }).kind, 'arrive');
  assert.equal(maneuverIconSpec({ type: 'depart', location: { lat: 0, lng: 0 }, bearingAfter: 0 }).kind, 'depart');
});

test('maneuverIconSpec: uturn (tipo) não depende do modifier', () => {
  const spec = maneuverIconSpec({ type: 'uturn', location: { lat: 0, lng: 0 }, bearingAfter: 0 });
  assert.equal(spec.kind, 'uturn');
  assert.equal(spec.label, 'Faça o retorno');
});

test('maneuverIconSpec: fork reto pede "mantenha-se na via", não "siga em frente"', () => {
  const spec = maneuverIconSpec({ type: 'fork', modifier: 'straight', location: { lat: 0, lng: 0 }, bearingAfter: 0 });
  assert.equal(spec.label, 'Mantenha-se na via');
});
