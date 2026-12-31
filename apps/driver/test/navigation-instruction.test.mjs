import assert from 'node:assert/strict';
import test from 'node:test';
import { instructionsOf } from '../src/navigation/guidance/instruction.ts';

const passo = (index, type, modifier, primary) => ({ index, step: { maneuver: { type, ...(modifier ? { modifier } : {}) }, banner: { primary } } });
const partida = passo(0, 'depart', undefined, 'Avenida Maranguape');
const curva = passo(1, 'turn', 'right', 'Rua Serra Negra');
const chegada = passo(2, 'arrive', undefined, 'Você chegou');

test('na partida, a seta é a da próxima curva e a rua é a dela', () => {
  const { current, following } = instructionsOf({ currentStep: partida, nextStep: curva, followingStep: chegada, distanceToManeuverM: 600 });
  assert.deepEqual(current, { maneuver: { type: 'turn', modifier: 'right' }, bannerPrimary: 'Avenida Maranguape' });
  assert.equal(following, null, 'longe da curva ainda não anuncia a seguinte');
});

test('perto da curva, anuncia também a manobra depois dela', () => {
  const { following } = instructionsOf({ currentStep: partida, nextStep: curva, followingStep: chegada, distanceToManeuverM: 150 });
  assert.deepEqual(following, { maneuver: { type: 'arrive' }, bannerPrimary: 'Rua Serra Negra' });
});

test('último trecho mostra a chegada', () => {
  assert.equal(instructionsOf({ currentStep: curva, nextStep: chegada, followingStep: null, distanceToManeuverM: 90 }).current.maneuver.type, 'arrive');
  assert.equal(instructionsOf({ currentStep: chegada, nextStep: null, followingStep: null, distanceToManeuverM: 0 }).current.maneuver.type, 'arrive');
});
