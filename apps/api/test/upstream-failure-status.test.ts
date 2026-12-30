/**
 * Nenhuma rota responde 502/504: o proxy da hospedagem troca essas respostas por uma página própria e o motivo real da
 * falha some (ver `src/lib/upstream-failure.ts`).
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { UPSTREAM_FAILURE_STATUS } from '../src/lib/upstream-failure.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

/** Linhas de código (sem comentário) que usam 502 ou 504 como número. */
function forbiddenLines(source: string): string[] {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/, ''))
    .filter((line) => /(?<![\w.])50[24](?![\w.])/.test(line));
}

test('o status de falha de serviço externo não é um dos que o proxy troca', () => {
  assert.ok(![502, 504].includes(UPSTREAM_FAILURE_STATUS));
});

test('o detector pega 502/504 em código e ignora comentário', () => {
  assert.equal(forbiddenLines('const s = ok ? 422 : 502;\nreply.code(504);').length, 2);
  assert.equal(forbiddenLines('/** antes era 502 */\n// 504\nreply.code(503);\nconst ms = 5020;').length, 0);
});

test('nenhum arquivo de rota usa 502 ou 504', () => {
  const files = readdirSync(`${SRC}routes`, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'));
  assert.ok(files.length > 10, 'a pasta de rotas não foi lida');
  const found = files.flatMap((name) => forbiddenLines(readFileSync(`${SRC}routes/${name}`, 'utf8')).map((line) => `${name}: ${line.trim()}`));
  assert.deepEqual(found, []);
});
