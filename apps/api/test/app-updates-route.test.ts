/**
 * Atualizações dos apps (docs/atualizacao-dos-apps.md), pela porta da frente: anunciar, enviar, entrar no ar e servir; e
 * tudo que NÃO pode entrar (sem assinatura, adulterado, de outro servidor, mais velho, arquivo não anunciado ou trocado).
 */
import './helpers/auth-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { createHash, createSign, createVerify, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { RELEASE_CONTENT_TYPE } from '../src/app-updates/route.js';
import { AppUpdateStore } from '../src/app-updates/store.js';
import { randomIp } from './helpers/identity-kit.js';
import { shutdown } from './helpers/harness.js';

const SERVER = 'https://atualizacoes.teste';
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = keys.publicKey.export({ type: 'spki', format: 'pem' }) as string;
const sign = (text: string, key: KeyObject = keys.privateKey) => createSign('RSA-SHA256').update(text, 'utf8').sign(key, 'base64');
const sha = (body: Buffer) => createHash('sha256').update(body).digest('hex');

let dir = '';
let app: FastifyInstance;

async function start(): Promise<void> {
  app = await buildApp({ appUpdates: new AppUpdateStore(dir, SERVER, publicPem) });
  await app.ready();
}
before(() => { dir = mkdtempSync(join(tmpdir(), 'vb-upd-')); });
beforeEach(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
  await start();
});
after(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
  await shutdown();
});

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 12, minute)).toISOString();
function update(body: Buffer, minute: number, extra: Record<string, unknown> = {}) {
  const manifest = JSON.stringify({ id: `id-${minute}`, createdAt: at(minute), runtimeVersion: '1' });
  return {
    server: SERVER, app: 'driver', platform: 'android', version: '0.8.0', createdAt: at(minute), kind: 'update', runtime: '1',
    manifest, manifestSignature: sign(manifest), files: [{ sha256: sha(body), size: body.length, contentType: 'application/javascript' }], ...extra,
  };
}
async function announce(release: object, signature?: string) {
  const text = JSON.stringify(release);
  const reply = await app.inject({
    method: 'POST', url: '/v1/app-updates/releases', payload: text,
    headers: { 'content-type': RELEASE_CONTENT_TYPE, 'x-release-signature': signature ?? sign(text), 'x-forwarded-for': randomIp() },
  });
  return { status: reply.statusCode, body: reply.json() as any };
}
async function send(hash: string, body: Buffer) {
  const reply = await app.inject({ method: 'PUT', url: `/v1/app-updates/files/${hash}`, payload: body, headers: { 'content-type': 'application/octet-stream' } });
  return reply.statusCode;
}
const get = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers });
const manifest = (runtime = '1', name = 'driver') =>
  get(`/v1/app-updates/${name}/manifest`, { 'expo-platform': 'android', 'expo-runtime-version': runtime });
async function goLive(body: Buffer, minute: number, extra: Record<string, unknown> = {}) {
  const release = update(body, minute, extra);
  await announce(release);
  await send(sha(body), body);
  assert.equal((await announce(release)).body.data.live, true);
  return release;
}

describe('atualizações dos apps', () => {
  test('anuncia, envia, entra no ar e chega ao app com a assinatura que ele confere', async () => {
    const body = Buffer.from('codigo do app '.repeat(500));
    const release = update(body, 1);
    assert.deepEqual((await announce(release)).body.data, { live: false, missing: [sha(body)] });
    assert.equal((await manifest()).statusCode, 204, 'sem os arquivos ainda não está no ar');
    assert.equal(await send(sha(body), body), 200);
    assert.deepEqual((await announce(release)).body.data, { live: true, missing: [] });

    const served = await manifest();
    assert.equal(served.statusCode, 200);
    assert.match(String(served.headers['content-type']), /^application\/expo\+json/);
    assert.equal(served.headers['expo-protocol-version'], '1');
    assert.equal(served.body, release.manifest);
    const signature = /sig="([^"]+)"/.exec(String(served.headers['expo-signature']))![1]!;
    assert.ok(createVerify('RSA-SHA256').update(served.body).verify(publicPem, signature, 'base64'));

    const plain = await get(`/v1/app-updates/files/${sha(body)}`);
    assert.deepEqual(plain.rawPayload, body);
    const zipped = await get(`/v1/app-updates/files/${sha(body)}`, { 'accept-encoding': 'br,gzip' });
    assert.equal(zipped.headers['content-encoding'], 'gzip');
    assert.deepEqual(gunzipSync(zipped.rawPayload), body);
  });

  test('só chega a quem tem a mesma parte nativa e o mesmo app', async () => {
    await goLive(Buffer.from('a'), 1);
    assert.equal((await manifest('2')).statusCode, 204);
    assert.equal((await manifest('1', 'passenger')).statusCode, 204);
    assert.equal((await manifest('1', 'admin')).statusCode, 404);
  });

  test('sobrevive ao reinício do servidor', async () => {
    const release = await goLive(Buffer.from('a'), 1);
    await app.close();
    await start();
    assert.equal((await manifest()).body, release.manifest);
  });

  test('recusa: assinatura de outra chave, conteúdo adulterado, manifesto sem assinatura válida, outro servidor', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const release = update(Buffer.from('a'), 1);
    assert.equal((await announce(release, sign(JSON.stringify(release), other))).status, 403);
    assert.equal((await announce({ ...release, version: '0.9.0' }, sign(JSON.stringify(release)))).status, 403);
    assert.equal((await announce(release, '')).status, 403);
    assert.equal((await announce({ ...release, manifestSignature: sign(release.manifest, other) })).status, 403);
    assert.deepEqual((await announce({ ...release, server: 'https://outro.teste' })).body.error.code, 'server');
    assert.equal((await announce({ ...release, app: 'admin' })).status, 409);
    assert.equal(readdirSync(join(dir, 'files')).length, 0);
  });

  test('anúncio antigo guardado não derruba a versão nova; o mesmo anúncio repetido não muda nada', async () => {
    const old = await goLive(Buffer.from('a'), 1);
    const fresh = await goLive(Buffer.from('b'), 2);
    assert.deepEqual((await announce(old)).body.error.code, 'older');
    assert.equal((await announce(fresh)).body.data.live, true);
    assert.equal((await manifest()).body, fresh.manifest);
    assert.equal((await get(`/v1/app-updates/files/${sha(Buffer.from('a'))}`)).statusCode, 200, 'a anterior fica para quem está baixando');
    await goLive(Buffer.from('c'), 3);
    assert.equal((await get(`/v1/app-updates/files/${sha(Buffer.from('a'))}`)).statusCode, 404);
  });

  test('arquivo não anunciado, trocado ou maior não entra, e não sobra no disco', async () => {
    const body = Buffer.from('conteudo certo');
    assert.equal(await send(sha(body), body), 404, 'ninguém anunciou');
    await announce(update(body, 1));
    assert.equal(await send(sha(body), Buffer.from('conteudo troca')), 400);
    assert.equal(await send(sha(body), Buffer.concat([body, body])), 400);
    assert.equal(await send('../../etc/passwd', body), 404);
    assert.equal(readdirSync(join(dir, 'files')).length, 0);
    assert.equal((await get(`/v1/app-updates/files/${sha(body)}`)).statusCode, 404);
  });

  test('status: versão mínima e app completo, com o nome certo no download', async () => {
    const status = async () => (await get('/v1/app-updates/driver/status')).json().data;
    assert.deepEqual(await status(), { minimumVersion: null, apk: null });
    const body = Buffer.from('apk');
    const base = { server: SERVER, app: 'driver', platform: 'android', version: '0.8.0' };
    const apk = { ...base, createdAt: at(1), kind: 'apk', runtime: '2', files: [{ sha256: sha(body), size: body.length, contentType: 'application/vnd.android.package-archive' }] };
    await announce(apk);
    await send(sha(body), body);
    await announce(apk);
    assert.equal((await announce({ ...base, createdAt: at(1), kind: 'minimum' })).body.data.live, true);
    const url = `${SERVER}/v1/app-updates/files/${sha(body)}`;
    assert.deepEqual(await status(), { minimumVersion: '0.8.0', apk: { version: '0.8.0', runtime: '2', url } });
    const download = await get(url.slice(SERVER.length));
    assert.equal(download.headers['content-disposition'], 'attachment; filename="vuumbora-motorista-0.8.0.apk"');
    assert.deepEqual(download.rawPayload, body);
  });

  test('servidor sem configuração: o app entende "nada novo" e publicar responde 503', async () => {
    await app.close();
    app = await buildApp();
    await app.ready();
    assert.equal((await manifest()).statusCode, 204);
    assert.deepEqual((await get('/v1/app-updates/driver/status')).json().data, { minimumVersion: null, apk: null });
    assert.equal((await announce(update(Buffer.from('a'), 1))).status, 503);
    assert.equal(await send('a'.repeat(64), Buffer.from('a')), 503);
  });
});
