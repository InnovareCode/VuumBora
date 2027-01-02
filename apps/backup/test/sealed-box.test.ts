import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateServiceKeyPair, seal, open, openText, keyIdOf, SealedBoxError } from '../src/sealed-box.js';

test('sealed-box: lacra e abre o mesmo texto', () => {
  const { publicKey, privateKey } = generateServiceKeyPair();
  const sealed = seal('backup_key', 'segredo-de-teste', publicKey);
  const opened = openText('backup_key', sealed, privateKey, publicKey);
  assert.equal(opened, 'segredo-de-teste');
});

test('sealed-box: formato v1.<keyId>.<efemera>.<iv>.<cifra>', () => {
  const { publicKey, privateKey } = generateServiceKeyPair();
  const sealed = seal('google_code', 'abc', publicKey);
  const parts = sealed.split('.');
  assert.equal(parts.length, 5);
  assert.equal(parts[0], 'v1');
  assert.equal(parts[1], keyIdOf(publicKey));
  assert.equal(parts[1]!.length, 16);
  void privateKey;
});

test('sealed-box: dois lacres do mesmo valor são diferentes (IV/efêmera por chamada)', () => {
  const { publicKey } = generateServiceKeyPair();
  const a = seal('backup_key', 'mesmo-valor', publicKey);
  const b = seal('backup_key', 'mesmo-valor', publicKey);
  assert.notEqual(a, b);
});

test('sealed-box: campo errado (AAD) falha a abrir', () => {
  const { publicKey, privateKey } = generateServiceKeyPair();
  const sealed = seal('backup_key', 'segredo', publicKey);
  assert.throws(() => open('server_master_key', sealed, privateKey, publicKey), SealedBoxError);
});

test('sealed-box: chave privada de outro par falha com WRONG_KEY', () => {
  const a = generateServiceKeyPair();
  const b = generateServiceKeyPair();
  const sealed = seal('backup_key', 'segredo', a.publicKey);
  assert.throws(
    () => open('backup_key', sealed, b.privateKey, b.publicKey),
    (err: unknown) => err instanceof SealedBoxError && err.code === 'WRONG_KEY',
  );
});

test('sealed-box: adulteração (1 byte na cifra) falha a autenticar', () => {
  const { publicKey, privateKey } = generateServiceKeyPair();
  const sealed = seal('backup_key', 'segredo', publicKey);
  const parts = sealed.split('.');
  const cipherBuf = Buffer.from(parts[4]!, 'base64url');
  cipherBuf[0] = (cipherBuf[0]! ^ 0xff) & 0xff;
  const tampered = [...parts.slice(0, 4), cipherBuf.toString('base64url')].join('.');
  assert.throws(
    () => open('backup_key', tampered, privateKey, publicKey),
    (err: unknown) => err instanceof SealedBoxError && err.code === 'AUTH_FAILED',
  );
});

test('sealed-box: versão desconhecida é recusada', () => {
  const { publicKey, privateKey } = generateServiceKeyPair();
  const sealed = seal('backup_key', 'segredo', publicKey);
  const tampered = 'v2' + sealed.slice(2);
  assert.throws(
    () => open('backup_key', tampered, privateKey, publicKey),
    (err: unknown) => err instanceof SealedBoxError && err.code === 'UNSUPPORTED_VERSION',
  );
});

test('sealed-box: lacrado mal formado é recusado sem lançar exceção não tratada', () => {
  const { publicKey, privateKey } = generateServiceKeyPair();
  assert.throws(() => open('backup_key', 'lixo', privateKey, publicKey), SealedBoxError);
  assert.throws(() => open('backup_key', 'v1.abc.##.##.##', privateKey, publicKey), SealedBoxError);
});
