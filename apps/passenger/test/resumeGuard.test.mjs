// Guarda de `resumeActiveTrip` (M5 §9, fatia C9 — reabertura de corrida pela `current()`), achado
// bloqueante da Íris: sem isto coberto, as duas checagens de `useRideRequestStore.ts` podem ser
// enfraquecidas/removidas sem nenhum teste reclamar. `canResumeActiveTrip` é a MESMA função que o
// `resumeActiveTrip` chama nos dois pontos (antes e depois do `await current()`) — por isso este
// teste prova a REGRA, não a corrida assíncrona inteira (que precisaria da store/mock reais,
// inviável aqui: importar `useRideRequestStore.ts` puxa `react-native` via `expo`/`@vuumbora/ui` e
// o `esbuild` do `tsx` não compila o Flow dele fora do Metro).
// Roda com: npm test --workspace=apps/passenger  (node --import tsx --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canResumeActiveTrip, hasLiveRide } from '../src/store/resumeGuard.ts';

const FASES_NAO_DRAFT = [
  'quoted',
  'requested',
  'searching_driver',
  'driver_assigned',
  'driver_en_route',
  'driver_arrived',
  'in_progress',
  'completed',
  'cancelled',
  'failed',
];

test('resume recusa fora de draft: nenhuma fase não-draft reabre', () => {
  for (const fase of FASES_NAO_DRAFT) {
    assert.equal(canResumeActiveTrip(fase), false, `fase "${fase}" não deveria deixar reabrir`);
  }
});

test('resume só deixa passar a partir de draft', () => {
  assert.equal(canResumeActiveTrip('draft'), true);
});

test('resume não pisa numa corrida local já em andamento (corrida de microtask contra current())', () => {
  // `resumeActiveTrip` dispara `current()` (assíncrono) com a fase em `draft`, mas a store pode
  // avançar ENQUANTO a resposta do mock ainda está em voo (ex.: a pessoa já pediu uma corrida nova
  // por outro caminho). A 1ª chamada (no disparo) deixa seguir; a 2ª (depois da resposta) é quem
  // tem que recusar — senão o snapshot tardio sobrescreve a corrida que já começou.
  const faseNoDisparo = 'draft';
  const faseQuandoARespostaVolta = 'searching_driver';
  assert.equal(canResumeActiveTrip(faseNoDisparo), true, '1ª checagem (no disparo): draft deixa seguir');
  assert.equal(canResumeActiveTrip(faseQuandoARespostaVolta), false, '2ª checagem (pós-resposta): não pisa na corrida que já começou');
});

test('hasLiveRide: só as fases vivas levam a Home de volta para a corrida', () => {
  const vivas = ['requested', 'searching_driver', 'driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'];
  for (const fase of ['draft', ...FASES_NAO_DRAFT]) assert.equal(hasLiveRide(fase), vivas.includes(fase), fase);
});
