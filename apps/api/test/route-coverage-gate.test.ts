/**
 * `checkRouteCoverage` (`test/helpers/route-coverage-check.ts`), com rotas SINTÉTICAS — não builda o
 * app real, não precisa de banco. Prova que o portão `scripts/route-coverage-gate.ts` REPROVA quando
 * uma rota nova entra sem teste de integração (a falha que apareceu cinco vezes em 03/12/2026), e que
 * ele não reclama à toa das rotas já cobertas ou já declaradas na linha de base.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRouteCoverage } from './helpers/route-coverage-check.js';

test('toda rota com acerto, baseline vazia: ok', () => {
  const report = checkRouteCoverage(['GET /x', 'POST /y'], new Set(['GET /x', 'POST /y']), new Set(), 0);
  assert.deepEqual(report, { newDebt: [], staleBaseline: [], paidOff: [], baselineOverflow: false, ok: true });
});

test('ROTA NOVA SEM teste, fora da linha de base: FALHA (é o ponto do portão)', () => {
  const report = checkRouteCoverage(['GET /x', 'POST /v1/corrida-nova'], new Set(['GET /x']), new Set(), 0);
  assert.equal(report.ok, false);
  assert.deepEqual(report.newDebt, ['POST /v1/corrida-nova']);
});

test('rota sem acerto, mas DENTRO da linha de base (dívida já declarada): não falha por ela', () => {
  const report = checkRouteCoverage(['GET /x', 'GET /antiga-sem-teste'], new Set(['GET /x']), new Set(['GET /antiga-sem-teste']), 1);
  assert.equal(report.ok, true);
  assert.deepEqual(report.newDebt, []);
  assert.deepEqual(report.paidOff, []);
});

test('rota da linha de base que PASSOU a ter acerto: aviso (paidOff), não falha', () => {
  const report = checkRouteCoverage(['GET /x', 'GET /consertada'], new Set(['GET /x', 'GET /consertada']), new Set(['GET /consertada']), 1);
  assert.equal(report.ok, true);
  assert.deepEqual(report.paidOff, ['GET /consertada']);
});

test('linha de base maior que o teto travado (MAX_BASELINE_SIZE): FALHA mesmo com tudo coberto', () => {
  const report = checkRouteCoverage(['GET /x', 'GET /a', 'GET /b'], new Set(['GET /x']), new Set(['GET /a', 'GET /b']), 1);
  assert.equal(report.ok, false);
  assert.equal(report.baselineOverflow, true);
  assert.deepEqual(report.newDebt, []);
});

test('entrada da linha de base SEM rota correspondente (removida/renomeada): FALHA — a lista não apodrece', () => {
  const report = checkRouteCoverage(['GET /x'], new Set(['GET /x']), new Set(['GET /sumiu']), 1);
  assert.equal(report.ok, false);
  assert.deepEqual(report.staleBaseline, ['GET /sumiu']);
});

test('tudo junto: dívida nova, estouro de teto e entrada morta são reportados ao mesmo tempo', () => {
  const report = checkRouteCoverage(['GET /x', 'GET /nova-sem-teste'], new Set(['GET /x']), new Set(['GET /morta', 'GET /outra-morta']), 1);
  assert.equal(report.ok, false);
  assert.deepEqual(report.newDebt, ['GET /nova-sem-teste']);
  assert.deepEqual(report.staleBaseline, ['GET /morta', 'GET /outra-morta']);
  assert.equal(report.baselineOverflow, true);
});
