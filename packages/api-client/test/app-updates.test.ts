import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions, decideAppUpdate, fetchAppUpdateStatus } from '../src/app-updates/index';

const apk = { version: '0.9.0', runtime: '2', url: 'https://api.teste/v1/app-updates/files/x' };
const me = { version: '0.8.0', runtime: '1', ready: false, status: null };

test('compara versões como número, e na dúvida empata', () => {
  assert.ok(compareVersions('0.9.0', '0.10.0') < 0);
  assert.ok(compareVersions('1.0.0', '0.99.99') > 0);
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('abc', '9.9.9'), 0);
});

test('sem resposta ou nada novo: não mostra nada', () => {
  assert.deepEqual(decideAppUpdate(me), { kind: 'none' });
  assert.deepEqual(decideAppUpdate({ ...me, status: { minimumVersion: '0.8.0', apk: null } }), { kind: 'none' });
});

test('app completo só é oferecido quando a parte nativa mudou', () => {
  assert.deepEqual(decideAppUpdate({ ...me, status: { minimumVersion: null, apk } }), { kind: 'install', version: '0.9.0', url: apk.url });
  assert.deepEqual(decideAppUpdate({ ...me, runtime: '2', status: { minimumVersion: null, apk } }), { kind: 'none' });
});

test('baixada vem antes do convite a instalar', () => {
  assert.deepEqual(decideAppUpdate({ ...me, ready: true, status: { minimumVersion: null, apk } }), { kind: 'ready' });
});

test('abaixo da mínima: obriga, com o melhor caminho disponível', () => {
  assert.deepEqual(decideAppUpdate({ ...me, status: { minimumVersion: '0.9.0', apk } }), { kind: 'required', ready: false, url: apk.url });
  assert.deepEqual(decideAppUpdate({ ...me, ready: true, status: { minimumVersion: '0.9.0', apk: null } }), { kind: 'required', ready: true, url: null });
  assert.deepEqual(decideAppUpdate({ ...me, status: { minimumVersion: '0.9.0', apk: { ...apk, version: '0.8.0' } } }), { kind: 'required', ready: false, url: null });
});

test('lê a resposta do servidor, recusa link de outro lugar e nunca lança', async () => {
  const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  const read = (body: unknown, status?: number) => fetchAppUpdateStatus('https://api.teste/', 'driver', reply(body, status));
  assert.deepEqual(await read({ ok: true, data: { minimumVersion: '0.8.0', apk } }), { minimumVersion: '0.8.0', apk });
  assert.deepEqual(await read({ ok: true, data: { minimumVersion: 'x', apk: { ...apk, url: 'https://api.teste.golpe/x' } } }), { minimumVersion: null, apk: null });
  assert.equal(await read({ ok: false }), null);
  assert.equal(await read({}, 503), null);
  assert.equal(await fetchAppUpdateStatus('https://api.teste', 'driver', (async () => { throw new Error('sem rede'); }) as typeof fetch), null);
});
