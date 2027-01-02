import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { computeConnectMac, computeSettingsMac, deriveSigningKey, signerFingerprint } from '../src/backup-signature.js';

const vector = JSON.parse(readFileSync(new URL('../../../docs/vetores/backup-settings-mac.json', import.meta.url), 'utf8'));
const key = deriveSigningKey(vector.serverMasterKeyRaw);

test('assinatura do backup: os dois lados calculam o mesmo valor do vetor', () => {
  assert.equal(key.toString('hex'), vector.signingKeyHex);
  for (const { fields, mac } of vector.settingsMacVectors) assert.equal(computeSettingsMac(key, fields), mac);
  assert.equal(computeConnectMac(key, vector.connectMacVector.fields), vector.connectMacVector.mac);
  assert.equal(signerFingerprint(key), vector.signerFingerprint);
});

test('impressao-assinatura.mjs imprime só a impressão do vetor', () => {
  const script = fileURLToPath(new URL('../../api/scripts/impressao-assinatura.mjs', import.meta.url));
  const out = execFileSync(process.execPath, [script], { env: { ...process.env, ADMIN_TOTP_ENCRYPTION_KEY: vector.serverMasterKeyRaw } }).toString();
  assert.equal(out.trim(), vector.signerFingerprint);
});
