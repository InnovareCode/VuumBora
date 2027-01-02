import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { loadOrCreateServiceIdentity } from '../src/service-identity.js';
import { keyIdOf } from '../src/sealed-box.js';

test('service-identity: primeiro boot gera a chave (0600) e os boots seguintes reaproveitam a mesma', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'identity-test-'));
  const first = await loadOrCreateServiceIdentity(dir);
  assert.equal(first.generated, true);
  assert.equal(first.keyId, keyIdOf(first.publicKey));

  const stat = await fs.stat(path.join(dir, '.service-key'));
  if (process.platform !== 'win32') assert.equal(stat.mode & 0o777, 0o600);

  const second = await loadOrCreateServiceIdentity(dir);
  assert.equal(second.generated, false);
  assert.deepEqual(second.publicKey, first.publicKey);
  assert.deepEqual(second.privateKey, first.privateKey);
  assert.equal(second.keyId, first.keyId);
});

test('service-identity: dois diretórios geram pares diferentes', async () => {
  const dirA = await fs.mkdtemp(path.join(os.tmpdir(), 'identity-a-'));
  const dirB = await fs.mkdtemp(path.join(os.tmpdir(), 'identity-b-'));
  const a = await loadOrCreateServiceIdentity(dirA);
  const b = await loadOrCreateServiceIdentity(dirB);
  assert.notDeepEqual(a.publicKey, b.publicKey);
});
