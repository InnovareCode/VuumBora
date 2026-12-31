import assert from 'node:assert/strict';
import test from 'node:test';
import { maneuverIconSpec } from '../src/navigation/guidance/maneuverIcon.ts';

const m = (type, modifier, exit) => ({ type, ...(modifier ? { modifier } : {}), ...(exit !== undefined ? { exit } : {}) });

test('chegada e partida: ícone fixo, sem depender de modifier', () => {
  assert.deepEqual(maneuverIconSpec(m('arrive')), { kind: 'arrive', rotationDeg: 0, label: 'Chegada ao destino' });
  assert.deepEqual(maneuverIconSpec(m('depart')), { kind: 'depart', rotationDeg: 0, label: 'Partida' });
});

test('retorno: tanto por type="uturn" quanto por modifier="uturn" vira o mesmo ícone', () => {
  assert.deepEqual(maneuverIconSpec(m('uturn')), { kind: 'uturn', rotationDeg: 0, label: 'Faça o retorno' });
  assert.deepEqual(maneuverIconSpec(m('turn', 'uturn')), { kind: 'uturn', rotationDeg: 0, label: 'Faça o retorno' });
});

test('rotatória: rótulo cita a saída quando o servidor manda o número, senão só convida a entrar', () => {
  assert.deepEqual(maneuverIconSpec(m('roundabout', 'right', 3)), { kind: 'roundabout', rotationDeg: 0, label: 'Rotatória, saída 3' });
  assert.deepEqual(maneuverIconSpec(m('roundabout')), { kind: 'roundabout', rotationDeg: 0, label: 'Entre na rotatória' });
});

test('fork e merge em linha reta têm rótulo próprio, diferente do "turn" reto', () => {
  assert.deepEqual(maneuverIconSpec(m('fork', 'straight')), { kind: 'arrow', rotationDeg: 0, label: 'Mantenha-se na via' });
  assert.deepEqual(maneuverIconSpec(m('merge', 'straight')), { kind: 'arrow', rotationDeg: 0, label: 'Entre na via' });
});

test('fork e merge para um lado usam o rótulo do modifier, igual ao "turn"', () => {
  assert.deepEqual(maneuverIconSpec(m('fork', 'left')), { kind: 'arrow', rotationDeg: -90, label: 'Vire à esquerda' });
  assert.deepEqual(maneuverIconSpec(m('merge', 'right')), { kind: 'arrow', rotationDeg: 90, label: 'Vire à direita' });
});

test('turn sem modifier assume "straight" (nunca quebra por campo ausente)', () => {
  assert.deepEqual(maneuverIconSpec(m('turn')), { kind: 'arrow', rotationDeg: 0, label: 'Siga em frente' });
});

test('cada modifier de curva tem rotação e rótulo pt-BR próprios, inclusive os "sharp"', () => {
  assert.deepEqual(maneuverIconSpec(m('turn', 'slight_right')), { kind: 'arrow', rotationDeg: 30, label: 'Mantenha-se à direita' });
  assert.deepEqual(maneuverIconSpec(m('turn', 'sharp_right')), { kind: 'arrow', rotationDeg: 135, label: 'Vire bem à direita' });
  assert.deepEqual(maneuverIconSpec(m('turn', 'slight_left')), { kind: 'arrow', rotationDeg: -30, label: 'Mantenha-se à esquerda' });
  assert.deepEqual(maneuverIconSpec(m('turn', 'sharp_left')), { kind: 'arrow', rotationDeg: -135, label: 'Vire bem à esquerda' });
});
