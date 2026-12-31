/**
 * `lib/push-config.ts` (M5, fatia C13) — regra pura, sem banco: ausente/inválido nunca derruba o boot,
 * só desliga o push em silêncio. Mesmo padrão de `geo-budget.test.ts` (sem `./helpers/setup.js`).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { loadPushConfig, resetPushConfigCacheForTest } from '../src/lib/push-config.js';

const SERVICE_ACCOUNT = {
  project_id: 'vuumbora-push-test',
  client_email: 'push@vuumbora-push-test.iam.gserviceaccount.com',
  private_key: '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----\n',
};

describe('loadPushConfig', () => {
  test('ausente: null, sem lançar (push desligado em silêncio)', () => {
    resetPushConfigCacheForTest();
    const { config, problems } = loadPushConfig({});
    assert.equal(config, null);
    assert.ok(problems.some((p) => p.includes('FCM_SERVICE_ACCOUNT_JSON')));
  });

  test('JSON inválido: null, sem lançar', () => {
    resetPushConfigCacheForTest();
    const { config } = loadPushConfig({ FCM_SERVICE_ACCOUNT_JSON: '{ não é json' });
    assert.equal(config, null);
  });

  test('falta campo obrigatório: null', () => {
    resetPushConfigCacheForTest();
    const { config, problems } = loadPushConfig({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ ...SERVICE_ACCOUNT, private_key: undefined }) });
    assert.equal(config, null);
    assert.ok(problems.some((p) => p.includes('private_key')));
  });

  test('válido: devolve os três campos', () => {
    resetPushConfigCacheForTest();
    const { config, problems } = loadPushConfig({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(SERVICE_ACCOUNT) });
    assert.deepEqual(config, { projectId: SERVICE_ACCOUNT.project_id, clientEmail: SERVICE_ACCOUNT.client_email, privateKey: SERVICE_ACCOUNT.private_key });
    assert.deepEqual(problems, []);
  });

  test('cacheia: a segunda chamada ignora uma fonte diferente', () => {
    resetPushConfigCacheForTest();
    loadPushConfig({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(SERVICE_ACCOUNT) });
    const second = loadPushConfig({}); // fonte vazia — se não tivesse cache, voltaria null
    assert.notEqual(second.config, null);
  });
});
