/**
 * Teste puro de `lib/sealed-box.ts` (sem banco): formato, amarração ao campo (AAD), chave errada, e o
 * vetor compartilhado com `apps/backup` (`docs/vetores/backup-sealed-box.json`) — reimplementa "abrir"
 * aqui SÓ para o teste (a API de produção nunca abre; ver cabeçalho de `sealed-box.ts`).
 */
import './helpers/setup.js';
import { createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, hkdfSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeServicePublicKey, generateX25519KeyPair, seal, sealedBoxKeyId, SEALED_BOX_VERSION, type SealedField } from '../src/lib/sealed-box.js';

function openForTest(sealedValue: string, privateKeyRaw: Buffer, recipientPublicRaw: Buffer, field: SealedField): string {
  const parts = sealedValue.split('.');
  const [version, , ephemeralB64, ivB64, cipherB64] = parts;
  if (version !== SEALED_BOX_VERSION || !ephemeralB64 || !ivB64 || !cipherB64) throw new Error('formato inválido');
  const ephemeralPublicRaw = Buffer.from(ephemeralB64, 'base64url');
  const iv = Buffer.from(ivB64, 'base64url');
  const cipherAndTag = Buffer.from(cipherB64, 'base64url');
  const tag = cipherAndTag.subarray(cipherAndTag.length - 16);
  const ciphertext = cipherAndTag.subarray(0, cipherAndTag.length - 16);

  const privateKeyObject = createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', x: recipientPublicRaw.toString('base64url'), d: privateKeyRaw.toString('base64url') }, format: 'jwk' });
  const ephemeralPublicKeyObject = createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: ephemeralB64 }, format: 'jwk' });
  const shared = diffieHellman({ privateKey: privateKeyObject, publicKey: ephemeralPublicKeyObject });
  const salt = Buffer.concat([ephemeralPublicRaw, recipientPublicRaw]);
  const aesKey = Buffer.from(hkdfSync('sha256', shared, salt, Buffer.from(`vuumbora-backup:v1:${field}`), 32));

  const decipher = createDecipheriv('aes-256-gcm', aesKey, iv);
  decipher.setAAD(Buffer.from(field));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

test('seal: round-trip com a própria chave gerada, para cada campo', () => {
  const pair = generateX25519KeyPair();
  const fields: SealedField[] = ['google_client_secret', 'backup_key', 'server_master_key', 'google_code', 'google_refresh_token'];
  for (const field of fields) {
    const sealed = seal('segredo-de-teste', pair.publicKey, field);
    assert.equal(openForTest(sealed, pair.privateKey, pair.publicKey, field), 'segredo-de-teste');
  }
});

test('seal: o envelope tem 5 partes e o keyId bate com sealedBoxKeyId', () => {
  const pair = generateX25519KeyPair();
  const sealed = seal('x', pair.publicKey, 'backup_key');
  const parts = sealed.split('.');
  assert.equal(parts.length, 5);
  assert.equal(parts[0], 'v1');
  assert.equal(parts[1], sealedBoxKeyId(pair.publicKey));
});

test('seal: duas chamadas com o mesmo texto produzem saídas diferentes (efêmera + IV aleatórios)', () => {
  const pair = generateX25519KeyPair();
  assert.notEqual(seal('mesmo texto', pair.publicKey, 'backup_key'), seal('mesmo texto', pair.publicKey, 'backup_key'));
});

test('seal: abrir com o campo ERRADO falha (AAD amarra o rótulo declarado)', () => {
  const pair = generateX25519KeyPair();
  const sealed = seal('segredo', pair.publicKey, 'backup_key');
  assert.throws(() => openForTest(sealed, pair.privateKey, pair.publicKey, 'server_master_key'));
});

test('seal: abrir com a chave privada ERRADA falha', () => {
  const pair = generateX25519KeyPair();
  const other = generateX25519KeyPair();
  const sealed = seal('segredo', pair.publicKey, 'backup_key');
  assert.throws(() => openForTest(sealed, other.privateKey, other.publicKey, 'backup_key'));
});

test('seal: recusa chave pública com tamanho errado', () => {
  assert.throws(() => seal('x', Buffer.alloc(16), 'backup_key'));
});

test('decodeServicePublicKey: aceita base64 e base64url do mesmo valor', () => {
  const pair = generateX25519KeyPair();
  const standard = pair.publicKey.toString('base64');
  const urlSafe = pair.publicKey.toString('base64url');
  assert.deepEqual(decodeServicePublicKey(standard), pair.publicKey);
  assert.deepEqual(decodeServicePublicKey(urlSafe), pair.publicKey);
});

test('decodeServicePublicKey: recusa chave de tamanho errado', () => {
  assert.throws(() => decodeServicePublicKey(Buffer.alloc(10).toString('base64')));
});

test('vetor compartilhado docs/vetores/backup-sealed-box.json: cada caso abre para o plaintext declarado', () => {
  const doc = JSON.parse(readFileSync(new URL('../../../docs/vetores/backup-sealed-box.json', import.meta.url), 'utf8')) as {
    testKeyPair: { publicKey: string; privateKey: string; keyId: string };
    vectors: { field: SealedField; plaintext: string; sealed: string }[];
  };
  const privateKey = Buffer.from(doc.testKeyPair.privateKey, 'base64url');
  const publicKey = Buffer.from(doc.testKeyPair.publicKey, 'base64url');
  assert.equal(sealedBoxKeyId(publicKey), doc.testKeyPair.keyId);
  assert.ok(doc.vectors.length >= 5);
  for (const vector of doc.vectors) {
    assert.equal(openForTest(vector.sealed, privateKey, publicKey, vector.field), vector.plaintext);
    // A API consegue produzir um lacre NOVO para o mesmo par que também abre para o mesmo texto.
    const freshlySealed = seal(vector.plaintext, publicKey, vector.field);
    assert.equal(openForTest(freshlySealed, privateKey, publicKey, vector.field), vector.plaintext);
  }
});
