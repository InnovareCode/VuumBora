import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { tarStream, createTarReadable, readTar, readTarFromNodeStream, type TarEntryInput } from '../src/tar.js';

async function collect(gen: AsyncIterable<Buffer>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of gen) chunks.push(c);
  return Buffer.concat(chunks);
}

function fileEntry(name: string, content: string | Buffer): TarEntryInput {
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  return { type: 'file', name, size: buf.length, body: Readable.from([buf]) };
}

test('tar: escreve e lê de volta arquivos e diretório', async () => {
  const entries: TarEntryInput[] = [
    { type: 'directory', name: 'documentos' },
    fileEntry('manifesto.json', '{"v":1}'),
    fileEntry('documentos/foto.jpg', Buffer.from([1, 2, 3, 4, 5])),
    fileEntry('vazio.txt', ''),
  ];
  const tarBuf = await collect(tarStream(entries));
  assert.equal(tarBuf.length % 512, 0);

  const read: { name: string; type: string; size: number; content: Buffer }[] = [];
  for await (const entry of readTar((async function* () {
    yield tarBuf;
  })())) {
    const content = await collect(entry.body());
    read.push({ name: entry.name, type: entry.type, size: entry.size, content });
  }
  assert.equal(read.length, 4);
  assert.deepEqual(
    read.map((r) => r.name),
    ['documentos/', 'manifesto.json', 'documentos/foto.jpg', 'vazio.txt'],
  );
  assert.equal(read[1]!.content.toString('utf8'), '{"v":1}');
  assert.deepEqual([...read[2]!.content], [1, 2, 3, 4, 5]);
  assert.equal(read[3]!.size, 0);
});

test('tar: nome longo (>100 bytes) é dividido em prefix/name e lido de volta igual', async () => {
  const longDir = 'documentos/' + 'a'.repeat(140);
  const name = `${longDir}/${'b'.repeat(60)}.bin`;
  const content = Buffer.from('conteudo-de-teste-com-nome-longo');
  const tarBuf = await collect(tarStream([{ type: 'file', name, size: content.length, body: Readable.from([content]) }]));
  const out: string[] = [];
  let gotContent: Buffer = Buffer.alloc(0);
  for await (const entry of readTar((async function* () {
    yield tarBuf;
  })())) {
    out.push(entry.name);
    gotContent = await collect(entry.body());
  }
  assert.equal(out[0], name);
  assert.equal(gotContent.toString('utf8'), content.toString('utf8'));
});

test('tar: não consumir o corpo de uma entrada não embaralha a próxima', async () => {
  const entries: TarEntryInput[] = [fileEntry('um.txt', 'primeiro'), fileEntry('dois.txt', 'segundo')];
  const tarBuf = await collect(tarStream(entries));
  const names: string[] = [];
  for await (const entry of readTar((async function* () {
    yield tarBuf;
  })())) {
    names.push(entry.name); // propositalmente não chama entry.body()
  }
  assert.deepEqual(names, ['um.txt', 'dois.txt']);
});

test('tar: arquivo de ~10 MiB (várias fronteiras de bloco de 512) chega idêntico (hash)', async () => {
  const size = 10 * 1024 * 1024 + 37; // não múltiplo de 512 de propósito
  const big = Buffer.alloc(size);
  for (let i = 0; i < size; i++) big[i] = i % 251;
  const expectedHash = createHash('sha256').update(big).digest('hex');

  async function* bodyChunks() {
    const chunkSize = 64 * 1024;
    for (let i = 0; i < big.length; i += chunkSize) yield big.subarray(i, i + chunkSize);
  }
  const readable = createTarReadable([{ type: 'file', name: 'banco.dump', size: big.length, body: bodyChunks() }]);
  const outHash = createHash('sha256');
  for await (const entry of readTarFromNodeStream(readable)) {
    for await (const chunk of entry.body()) outHash.update(chunk);
  }
  assert.equal(outHash.digest('hex'), expectedHash);
});

test('tar: tamanho declarado diferente do conteúdo real falha ao escrever', async () => {
  const bad: TarEntryInput = { type: 'file', name: 'mentiroso.txt', size: 100, body: Readable.from([Buffer.from('curto')]) };
  await assert.rejects(collect(tarStream([bad])));
});
