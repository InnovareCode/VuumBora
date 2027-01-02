/**
 * Interoperabilidade de verdade com `apps/api/src/lib/sealed-box.ts`: o vetor
 * `docs/vetores/backup-sealed-box.json` foi lacrado do OUTRO lado (API). Se este arquivo abrir
 * tudo certo, os dois lados concordam no formato sem precisar rodar os dois serviços juntos.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openText, seal } from '../src/sealed-box.js';

const vectorPath = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', 'docs', 'vetores', 'backup-sealed-box.json');
const vector = JSON.parse(readFileSync(vectorPath, 'utf8'));

const privateKey = Buffer.from(vector.testKeyPair.privateKey, 'base64url');
const publicKey = Buffer.from(vector.testKeyPair.publicKey, 'base64url');

for (const v of vector.vectors) {
  test(`vetor sealed-box: "${v.field}" lacrado pela API abre aqui com o mesmo texto`, () => {
    const opened = openText(v.field, v.sealed, privateKey, publicKey);
    assert.equal(opened, v.plaintext);
  });

  test(`vetor sealed-box: "${v.field}" lacrado aqui (chave pública do vetor) abre de volta ao mesmo texto`, () => {
    const sealedHere = seal(v.field, v.plaintext, publicKey);
    const openedBack = openText(v.field, sealedHere, privateKey, publicKey);
    assert.equal(openedBack, v.plaintext);
  });
}

test('vetor sealed-box: "backup_key" abre pro texto certo e, decodificado em base64url (como context.ts faz), dá exatamente 32 bytes', () => {
  const v = vector.vectors.find((x: { field: string }) => x.field === 'backup_key');
  const text = openText('backup_key', v.sealed, privateKey, publicKey);
  assert.equal(text, v.plaintext);
  const key = Buffer.from(text, 'base64url');
  assert.equal(key.length, 32);
});
