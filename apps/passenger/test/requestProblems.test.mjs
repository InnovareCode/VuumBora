// O pedido que o servidor recusa não pode aparecer como "nenhum motorista disponível" (`src/ride/requestProblems.ts`).
// Os erros saem do MESMO tradutor que o adaptador http usa, com o envelope que a API manda.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogError, NETWORK_FAILURE } from '@vuumbora/api-client';
import { PASSENGER_TRIP_ERRORS } from '../../../packages/api-client/src/trip/trip-errors.ts';
import { describeRequestProblem } from '../src/ride/requestProblems.ts';

const view = (code) => describeRequestProblem(catalogError(PASSENGER_TRIP_ERRORS, code));

test('corrida já ativa: leva para ela, sem oferecer pedido novo', () => {
  assert.equal(view('active_trip_exists').homeLabel, 'Ver minha corrida');
  assert.equal(view('active_trip_exists').retryLabel, undefined);
});

test('preço vencido e categoria desligada: dizem que nada foi pedido e deixam cotar de novo', () => {
  for (const code of ['quote_expired', 'category_unavailable']) {
    assert.match(view(code).description, /Nada foi pedido/);
    assert.ok(view(code).retryLabel, code);
  }
});

test('serviço ainda fechado: não oferece repetir', () => {
  assert.match(view('trips_not_available').title, /não estamos operando/);
  assert.equal(view('trips_not_available').retryLabel, undefined);
});

test('sem rede: não afirma que nada foi pedido, porque a resposta pode ter se perdido', () => {
  const problem = describeRequestProblem(NETWORK_FAILURE);
  assert.doesNotMatch(problem.description, /Nada foi pedido/);
  assert.equal(problem.retryLabel, undefined);
});

test('qualquer outro erro cai no texto genérico, sem repetir a mensagem do servidor', () => {
  for (const code of ['unavailable', 'validation_failed', 'invalid_body', 'not_found']) {
    assert.equal(view(code).title, 'Não conseguimos fazer o pedido.', code);
  }
});
