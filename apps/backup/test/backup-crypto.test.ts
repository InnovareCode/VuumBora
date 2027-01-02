import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { createWriteStream, createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createTarReadable, readTarFromNodeStream } from '../src/tar.js';
import { createEncryptStream, createDecryptStream, encryptFile, decryptFile, generateBackupKey, keyFingerprint, readBackupFileFingerprint, BackupCryptoError } from '../src/backup-crypto.js';

async function tmpDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'vbk-test-'));
}

test('backup-crypto: pacote tar+cifra abre e o tar de dentro bate, dados idênticos', async () => {
  const dir = await tmpDir();
  const key = generateBackupKey();
  const manifest = JSON.stringify({ version: 1, createdAt: new Date().toISOString() });
  const dumpContent = Buffer.from('fingimento-de-pg_dump-binario-\x00\x01\x02');
  const vbk = path.join(dir, 'teste.vbk');

  const tarReadable = createTarReadable([
    { type: 'file', name: 'manifesto.json', size: Buffer.byteLength(manifest), body: (async function* () { yield Buffer.from(manifest); })() },
    { type: 'file', name: 'banco.dump', size: dumpContent.length, body: (async function* () { yield dumpContent; })() },
  ]);
  await pipeline(tarReadable, createEncryptStream(key), createWriteStream(vbk));

  const opened = path.join(dir, 'aberto.tar');
  await pipeline(createReadStream(vbk), createDecryptStream(key), createWriteStream(opened));

  const seen: Record<string, Buffer> = {};
  for await (const entry of readTarFromNodeStream(createReadStream(opened))) {
    const chunks: Buffer[] = [];
    for await (const c of entry.body()) chunks.push(c);
    seen[entry.name] = Buffer.concat(chunks);
  }
  assert.equal(seen['manifesto.json']!.toString('utf8'), manifest);
  assert.equal(Buffer.compare(seen['banco.dump']!, dumpContent), 0);

  const fp = await readBackupFileFingerprint(vbk);
  assert.equal(fp, keyFingerprint(key));
});

test('backup-crypto: chave errada é recusada (WRONG_KEY), sem abrir nada', async () => {
  const dir = await tmpDir();
  const key = generateBackupKey();
  const wrongKey = generateBackupKey();
  const src = path.join(dir, 'plano.txt');
  const vbk = path.join(dir, 'x.vbk');
  await fs.writeFile(src, 'conteudo');
  await pipeline(createReadStream(src), createEncryptStream(key), createWriteStream(vbk));

  const dest = path.join(dir, 'saida.txt');
  await assert.rejects(
    decryptFile(vbk, dest, wrongKey),
    (err: unknown) => err instanceof BackupCryptoError && err.code === 'WRONG_KEY',
  );
  await assert.rejects(fs.access(dest)); // nada sobra no destino (decryptFile limpa em erro)
});

test('backup-crypto: arquivo cortado (faltando o final) é recusado como TRUNCATED', async () => {
  const dir = await tmpDir();
  const key = generateBackupKey();
  const src = path.join(dir, 'plano.txt');
  const vbk = path.join(dir, 'x.vbk');
  await fs.writeFile(src, 'conteudo-razoavelmente-longo-para-o-teste-de-corte');
  await pipeline(createReadStream(src), createEncryptStream(key), createWriteStream(vbk));

  const full = await fs.readFile(vbk);
  const cut = path.join(dir, 'cortado.vbk');
  await fs.writeFile(cut, full.subarray(0, full.length - 10));

  const dest = path.join(dir, 'saida.txt');
  await assert.rejects(
    decryptFile(cut, dest, key),
    // cortar perto do fim pode tirar só parte da tag de autenticação (em vez de todo o bloco de
    // 16 bytes): nesse caso o fluxo não tem como distinguir de uma adulteração, e reprova como
    // AUTH_FAILED em vez de TRUNCATED. As duas são "não use esta cópia" — o que importa é recusar.
    (err: unknown) => err instanceof BackupCryptoError && (err.code === 'TRUNCATED' || err.code === 'AUTH_FAILED'),
  );
  await assert.rejects(fs.access(dest));
});

test('backup-crypto: 1 byte adulterado no meio é recusado como AUTH_FAILED', async () => {
  const dir = await tmpDir();
  const key = generateBackupKey();
  const src = path.join(dir, 'plano.txt');
  const vbk = path.join(dir, 'x.vbk');
  await fs.writeFile(src, 'conteudo-razoavelmente-longo-para-o-teste-de-adulteracao-do-meio-do-arquivo');
  await pipeline(createReadStream(src), createEncryptStream(key), createWriteStream(vbk));

  const full = await fs.readFile(vbk);
  const mid = Math.floor(full.length / 2);
  full[mid] = (full[mid]! ^ 0xff) & 0xff;
  const tampered = path.join(dir, 'adulterado.vbk');
  await fs.writeFile(tampered, full);

  const dest = path.join(dir, 'saida.txt');
  await assert.rejects(
    decryptFile(tampered, dest, key),
    (err: unknown) => err instanceof BackupCryptoError && (err.code === 'AUTH_FAILED' || err.code === 'TRUNCATED'),
  );
  await assert.rejects(fs.access(dest));
});

test('backup-crypto: arquivo que não é nosso formato é NOT_ENCRYPTED', async () => {
  const dir = await tmpDir();
  const key = generateBackupKey();
  const notOurs = path.join(dir, 'qualquer.bin');
  await fs.writeFile(notOurs, 'isto nao e um .vbk');
  const dest = path.join(dir, 'saida.txt');
  await assert.rejects(
    pipeline(createReadStream(notOurs), createDecryptStream(key), createWriteStream(dest)),
    (err: unknown) => err instanceof BackupCryptoError && err.code === 'NOT_ENCRYPTED',
  );
});

test('backup-crypto: documento grande cifrado/decifrado bate por hash (stream, não carrega tudo em memória)', async () => {
  const dir = await tmpDir();
  const key = generateBackupKey();
  const size = 5 * 1024 * 1024 + 123;
  const big = Buffer.alloc(size);
  for (let i = 0; i < size; i++) big[i] = (i * 7) % 256;
  const expected = createHash('sha256').update(big).digest('hex');
  const src = path.join(dir, 'grande.bin');
  await fs.writeFile(src, big);
  const vbk = path.join(dir, 'grande.vbk');
  await pipeline(createReadStream(src), createEncryptStream(key), createWriteStream(vbk));
  const out = path.join(dir, 'grande-aberto.bin');
  await pipeline(createReadStream(vbk), createDecryptStream(key), createWriteStream(out));
  const gotHash = createHash('sha256').update(await fs.readFile(out)).digest('hex');
  assert.equal(gotHash, expected);
});
