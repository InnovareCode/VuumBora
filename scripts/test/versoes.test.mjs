import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changelogProblems, nextVersion } from '../versoes.mjs';

const log = (...titles) => titles.map((t) => `## ${t}\n- algo\n`).join('\n');

test('número igual ao do topo do histórico passa, com ou sem "Em preparação"', () => {
  assert.deepEqual(changelogProblems(log('0.2.0 (31/12/2026)', '0.1.0 (30/12/2026)'), '0.2.0'), []);
  assert.deepEqual(changelogProblems(log('Em preparação', '0.2.0 (31/12/2026)'), '0.2.0'), []);
});

test('número trocado só no package.json, ordem errada e título torto reprovam', () => {
  assert.equal(changelogProblems(log('0.2.0 (31/12/2026)'), '0.3.0').length, 1);
  assert.equal(changelogProblems(log('0.2.0 (31/12/2026)', '0.2.0 (30/12/2026)'), '0.2.0').length, 1);
  assert.equal(changelogProblems(log('v0.2'), '0.2.0').length, 1);
  assert.equal(changelogProblems('nada', '0.2.0').length, 1);
});

test('próximo número', () => {
  assert.equal(nextVersion('1.2.3', 'correcao'), '1.2.4');
  assert.equal(nextVersion('1.2.3', 'novidade'), '1.3.0');
  assert.equal(nextVersion('1.2.3', 'grande'), '2.0.0');
  assert.throws(() => nextVersion('1.2.3', 'x'));
});
