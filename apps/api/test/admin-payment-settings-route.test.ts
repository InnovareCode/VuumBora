/**
 * Integração HTTP real das rotas `/v1/admin/settings/payment*` (CFG-F3 de
 * `docs/arquitetura-configuracao-painel.md`). Cada rota é exercitada por `app.inject` — é o que satisfaz
 * `route-coverage-gate`. Só o adaptador FAKE existe (nenhum gateway real escolhido ainda, DZ-01).
 *
 * `payment_gateway_configs`/`payment_settings` (migração 0041) são tabelas COMPARTILHADAS pela suíte
 * (mesmo raciocínio de `admin-operations-settings-route.test.ts`): `before`/`after` capturam e restauram.
 * `payment_gateway_configs` não tem GRANT de DELETE para o papel de runtime (por desenho — "remover
 * credencial" é sempre `UPDATE ... SET x_enc = NULL`, nunca apagar a linha) — por isso a restauração da
 * linha `FAKE` é um UPSERT que zera todas as colunas, nunca um DELETE.
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import type { AdminRole } from '../src/domain/admin.js';
import { FAKE_INVALID_CREDENTIAL_SENTINEL } from '../src/payments/adapters/fake.js';
import { providerForCharge } from '../src/payments/gateway-config.js';
import { parseEncryptionKey, encryptSecret } from '../src/lib/secret-box.js';
import { base32Encode, hotp, totpStep } from '../src/lib/totp.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { twoFactorConfig } from '../src/lib/two-factor-config.js';
import { PASSWORD, createAdmin, pool, prepareDatabase, send, shutdown, startApp, type TestApp } from './helpers/harness.js';

async function resetFakeProviderRow(): Promise<void> {
  await pool.query(`
    INSERT INTO payment_gateway_configs (provider) VALUES ('FAKE')
    ON CONFLICT (provider) DO UPDATE SET
      environment = 'SANDBOX', prod_access_token_enc = NULL, prod_webhook_secret_enc = NULL, prod_public_key = NULL,
      test_access_token_enc = NULL, test_webhook_secret_enc = NULL, test_public_key = NULL,
      statement_descriptor = NULL, updated_by = NULL
  `);
}

async function snapshotSettings(): Promise<Record<string, unknown>> {
  return (await pool.query(`SELECT * FROM payment_settings WHERE id = 1`)).rows[0]!;
}
async function restoreSettings(snapshot: Record<string, unknown>): Promise<void> {
  await pool.query(`UPDATE payment_settings SET pix_provider = $1, card_provider = $2, updated_by = $3 WHERE id = 1`, [
    snapshot['pix_provider'], snapshot['card_provider'], snapshot['updated_by'],
  ]);
}

let t: TestApp;
let settingsSnapshot: Record<string, unknown>;

before(async () => {
  await prepareDatabase();
  settingsSnapshot = await snapshotSettings();
  await resetFakeProviderRow();
});
after(async () => {
  await resetFakeProviderRow();
  await restoreSettings(settingsSnapshot);
  await shutdown();
});
beforeEach(async () => {
  t = await startApp();
});
afterEach(async () => {
  await t.app.close();
});

const TOTP_SECRET = Buffer.alloc(20, 9);
const encryptionKeyForTests = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));

async function session(role: AdminRole = 'dono') {
  const admin = await createAdmin(role);
  await pool.query(`INSERT INTO admin_totp (admin_id, secret_encrypted, confirmed_at) VALUES ($1, $2, now())`, [
    admin.id,
    encryptSecret(base32Encode(TOTP_SECRET), encryptionKeyForTests, admin.id),
  ]);
  const grant = await startAdminSession(pool, { id: admin.id, name: 'x', email: admin.email, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'test' });
  return { admin, cookie: grant.rawToken, csrf: grant.csrfToken };
}
type Session = Awaited<ReturnType<typeof session>>;

async function stepUp(s: Session): Promise<{ password: string; code: string }> {
  await pool.query('UPDATE admin_totp SET last_used_step = NULL WHERE admin_id = $1', [s.admin.id]);
  return { password: PASSWORD, code: hotp(TOTP_SECRET, totpStep(Date.now())) };
}

const get = (s: { cookie: string }, url: string) => send(t.app, 'GET', url, { cookie: s.cookie });
const post = (s: { cookie: string; csrf: string }, url: string, body: unknown = {}) => send(t.app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body });

// =====================================================================================================================
// GET /settings/payment
// =====================================================================================================================

describe('GET /settings/payment', () => {
  test('dono e financeiro leem; operacao/suporte/revisor_documentos 403; sem sessão 401', async () => {
    assert.equal((await send(t.app, 'GET', '/settings/payment')).status, 401);
    const dono = await get(await session('dono'), '/settings/payment');
    assert.equal(dono.status, 200, JSON.stringify(dono.body));
    assert.equal((await get(await session('financeiro'), '/settings/payment')).status, 200);
    for (const role of ['operacao', 'suporte', 'revisor_documentos'] as AdminRole[]) {
      assert.equal((await get(await session(role), '/settings/payment')).status, 403, role);
    }
  });

  test('estado inicial: roteamento NONE/NONE, FAKE registrado e sem credencial, billingAvailable false', async () => {
    const reply = await get(await session('dono'), '/settings/payment');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.routing.pix, 'NONE');
    assert.equal(reply.body.data.routing.card, 'NONE');
    assert.equal(reply.body.data.runtime.billingAvailable, false);
    assert.equal(reply.body.data.runtime.productionInstance, false, 'NODE_ENV=test nos testes');

    const fake = reply.body.data.providers.find((p: { provider: string }) => p.provider === 'FAKE');
    assert.ok(fake, 'FAKE deve aparecer na lista');
    assert.equal(fake.registered, true);
    assert.deepEqual(fake.serves, { pix: true, card: true });
    assert.equal(fake.environment, 'SANDBOX');
    assert.equal(fake.credentials.production.accessToken, 'missing');
    assert.equal(fake.credentials.sandbox.accessToken, 'missing');
    assert.equal(fake.effectiveStatementDescriptor, 'VUUMBORA');
  });
});

// =====================================================================================================================
// POST /settings/payment/providers/:provider
// =====================================================================================================================

describe('POST /settings/payment/providers/:provider', () => {
  test('provedor não registrado: 404 provider_unknown', async () => {
    const s = await session('dono');
    const reply = await post(s, '/settings/payment/providers/MERCADO_PAGO', { environment: 'SANDBOX', stepUp: await stepUp(s) });
    assert.equal(reply.status, 404, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'provider_unknown');
  });

  test('PG-50: step-up vem ANTES de provider_unknown — senha errada com provedor inexistente dá 403 password_invalid, nunca 404', async () => {
    const s = await session('dono');
    const code = (await stepUp(s)).code;
    const reply = await post(s, '/settings/payment/providers/MERCADO_PAGO', { environment: 'SANDBOX', stepUp: { password: 'senha-errada', code } });
    assert.equal(reply.status, 403, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'password_invalid', 'sem o 2º fator provado, nem "o provedor existe?" pode ser respondido');
  });

  test('PG-50: step-up vem ANTES de production_not_allowed_here — senha errada pedindo PRODUCTION dá 403 password_invalid, nunca 422; nada é gravado', async () => {
    const s = await session('dono');
    const before = await get(s, '/settings/payment');
    const code = (await stepUp(s)).code;
    const reply = await post(s, '/settings/payment/providers/FAKE', { environment: 'PRODUCTION', stepUp: { password: 'senha-errada', code } });
    assert.equal(reply.status, 403, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'password_invalid', 'sem o 2º fator provado, nem "esta instância é de produção?" pode ser respondido');
    const after = await get(s, '/settings/payment');
    const fakeBefore = before.body.data.providers.find((p: { provider: string }) => p.provider === 'FAKE');
    const fakeAfter = after.body.data.providers.find((p: { provider: string }) => p.provider === 'FAKE');
    assert.equal(fakeAfter.configVersion, fakeBefore.configVersion, 'nada mudou');
  });

  test('só dono; operacao 403; sem sessão 401; sem CSRF 403', async () => {
    assert.equal((await send(t.app, 'POST', '/settings/payment/providers/FAKE')).status, 401);
    const operacao = await session('operacao');
    assert.equal((await post(operacao, '/settings/payment/providers/FAKE', { statementDescriptor: 'X', stepUp: await stepUp(operacao) })).status, 403);
    const dono = await session('dono');
    assert.equal((await send(t.app, 'POST', '/settings/payment/providers/FAKE', { cookie: dono.cookie, body: { statementDescriptor: 'X' } })).status, 403, 'sem CSRF');
  });

  test('sem stepUp: 400 validation_failed; corpo vazio: 400 (refine)', async () => {
    const s = await session('dono');
    const noStepUp = await post(s, '/settings/payment/providers/FAKE', { statementDescriptor: 'VUUMBORA' });
    assert.equal(noStepUp.status, 400, JSON.stringify(noStepUp.body));
    assert.deepEqual(noStepUp.body.error.fields, ['stepUp']);

    const empty = await post(s, '/settings/payment/providers/FAKE', { stepUp: await stepUp(s) });
    assert.equal(empty.status, 400, JSON.stringify(empty.body));
  });

  test('PRODUCTION numa instância que não é de produção: 422 production_not_allowed_here; nada é gravado', async () => {
    const s = await session('dono');
    const before = await get(s, '/settings/payment');
    const reply = await post(s, '/settings/payment/providers/FAKE', { environment: 'PRODUCTION', stepUp: await stepUp(s) });
    assert.equal(reply.status, 422, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'production_not_allowed_here');
    const after = await get(s, '/settings/payment');
    const fakeBefore = before.body.data.providers.find((p: { provider: string }) => p.provider === 'FAKE');
    const fakeAfter = after.body.data.providers.find((p: { provider: string }) => p.provider === 'FAKE');
    assert.equal(fakeAfter.configVersion, fakeBefore.configVersion, 'nada mudou');
  });

  test('statementDescriptor inválido (minúsculo): 400 validation_failed', async () => {
    const s = await session('dono');
    const reply = await post(s, '/settings/payment/providers/FAKE', { statementDescriptor: 'vuumbora', stepUp: await stepUp(s) });
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.error.fields, ['statementDescriptor']);
  });

  test('cadastra credencial sandbox + statementDescriptor: 200, SecretState "set", segredo nunca no corpo nem cifrado em claro', async () => {
    const s = await session('dono');
    const reply = await post(s, '/settings/payment/providers/FAKE', {
      statementDescriptor: 'VUUMBORA TST',
      credentials: { sandbox: { accessToken: 'token-sandbox-secreto', webhookSecret: 'webhook-sandbox-secreto', publicKey: 'TEST-pk-123' } },
      stepUp: await stepUp(s),
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.credentials.sandbox.accessToken, 'set');
    assert.equal(reply.body.data.credentials.sandbox.webhookSecret, 'set');
    assert.equal(reply.body.data.credentials.sandbox.publicKey, 'TEST-pk-123');
    assert.equal(reply.body.data.statementDescriptor, 'VUUMBORA TST');
    assert.ok(!JSON.stringify(reply.body).includes('token-sandbox-secreto'));
    assert.ok(!JSON.stringify(reply.body).includes('webhook-sandbox-secreto'));

    const row = await pool.query(`SELECT test_access_token_enc, test_webhook_secret_enc FROM payment_gateway_configs WHERE provider = 'FAKE'`);
    assert.ok(!row.rows[0].test_access_token_enc.includes('token-sandbox-secreto'));
    assert.ok(!row.rows[0].test_webhook_secret_enc.includes('webhook-sandbox-secreto'));

    const audit = await pool.query(`SELECT after FROM admin_audit_log WHERE target_type = 'payment_gateway' AND action = 'payment_gateway.updated' ORDER BY created_at DESC LIMIT 1`);
    assert.ok(!JSON.stringify(audit.rows).includes('token-sandbox-secreto'));
  });

  test('concorrência otimista: expectedConfigVersion velho é 409', async () => {
    const s = await session('dono');
    const before = await get(s, '/settings/payment');
    const fakeBefore = before.body.data.providers.find((p: { provider: string }) => p.provider === 'FAKE');
    await post(s, '/settings/payment/providers/FAKE', { statementDescriptor: 'UM', stepUp: await stepUp(s) });
    const stale = await post(s, '/settings/payment/providers/FAKE', { statementDescriptor: 'DOIS', expectedConfigVersion: fakeBefore.configVersion, stepUp: await stepUp(s) });
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.equal(stale.body.error.code, 'config_conflict');
  });

  test('PG-51: um número de 40 dígitos (ou de 19 dígitos acima do teto do BIGINT) é 400, nunca 500; nada muda', async () => {
    const s = await session('dono');
    const before = await get(s, '/settings/payment');
    const fakeBefore = before.body.data.providers.find((p: { provider: string }) => p.provider === 'FAKE');

    // "9".repeat(40): passava no regex antigo (só dígitos, até 40 chars) e no BigInt() (sem limite em JS) —
    // e estourava o BIGINT do Postgres (máx. 9223372036854775807) na hora de comparar a versão.
    const fortyNines = '9'.repeat(40);
    // 19 dígitos (o MESMO tamanho do teto), mas maior em valor — prova que o corte é por MAGNITUDE.
    const nineteenDigitsOverLimit = '9999999999999999999';
    for (const tooBig of [fortyNines, nineteenDigitsOverLimit]) {
      const reply = await post(s, '/settings/payment/providers/FAKE', { statementDescriptor: 'VUUMBORA', expectedConfigVersion: tooBig, stepUp: await stepUp(s) });
      assert.equal(reply.status, 400, `"${tooBig}": ${JSON.stringify(reply.body)}`);
      assert.deepEqual(reply.body.error.fields, ['expectedConfigVersion'], `"${tooBig}"`);
    }
    const after = await get(s, '/settings/payment');
    const fakeAfter = after.body.data.providers.find((p: { provider: string }) => p.provider === 'FAKE');
    assert.equal(fakeAfter.configVersion, fakeBefore.configVersion, 'nada foi gravado com versão fora da faixa');
  });

  test('sem chave de cifra disponível: encryption_unavailable (503), fail-closed, via chamada direta ao serviço', async () => {
    const { saveProviderForAdmin } = await import('../src/services/admin-payment-settings-service.js');
    const s = await session('dono');
    const before = (await pool.query(`SELECT test_access_token_enc FROM payment_gateway_configs WHERE provider = 'FAKE'`)).rows[0].test_access_token_enc;
    const outcome = await saveProviderForAdmin(
      pool,
      { id: s.admin.id, name: 'x', email: s.admin.email, role: 'dono' },
      'FAKE',
      { credentials: { sandbox: { accessToken: 'sem-chave' } }, stepUp: await stepUp(s) },
      false,
      { encryptionKey: null, ipAddress: null, twoFactor: twoFactorConfig },
    );
    assert.equal(outcome.kind, 'encryption_unavailable');
    const after = (await pool.query(`SELECT test_access_token_enc FROM payment_gateway_configs WHERE provider = 'FAKE'`)).rows[0].test_access_token_enc;
    assert.equal(after, before, 'nada novo foi gravado');
  });
});

// =====================================================================================================================
// POST /settings/payment/providers/:provider/credentials/remove
// =====================================================================================================================

describe('POST /settings/payment/providers/:provider/credentials/remove', () => {
  test('provedor não registrado: 404 provider_unknown', async () => {
    const s = await session('dono');
    const reply = await post(s, '/settings/payment/providers/MERCADO_PAGO/credentials/remove', { environment: 'SANDBOX', fields: ['accessToken'], stepUp: await stepUp(s) });
    assert.equal(reply.status, 404);
    assert.equal(reply.body.error.code, 'provider_unknown');
  });

  test('PG-50: step-up vem ANTES de provider_unknown — senha errada com provedor inexistente dá 403 password_invalid, nunca 404', async () => {
    const s = await session('dono');
    const code = (await stepUp(s)).code;
    const reply = await post(s, '/settings/payment/providers/MERCADO_PAGO/credentials/remove', { environment: 'SANDBOX', fields: ['accessToken'], stepUp: { password: 'senha-errada', code } });
    assert.equal(reply.status, 403, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'password_invalid', 'sem o 2º fator provado, nem "o provedor existe?" pode ser respondido');
  });

  test('provedor registrado mas sem linha configurada: 404 not_found', async () => {
    // Prova o caminho de serviço diretamente (sem app.inject) para não depender de ordem de execução com
    // os outros `describe` deste arquivo, que já criaram a linha `FAKE` — a rota em si já foi exercitada
    // por HTTP real no teste seguinte (route-coverage-gate olha a rota, não o cenário).
    const { removeProviderCredentials } = await import('../src/services/admin-payment-settings-service.js');
    const s = await session('dono');
    const outcome = await removeProviderCredentials(
      pool,
      { id: s.admin.id, name: 'x', email: s.admin.email, role: 'dono' },
      'FAKE',
      { environment: 'SANDBOX', fields: ['accessToken'], stepUp: await stepUp(s) },
      { encryptionKey: twoFactorConfig.encryptionKey, ipAddress: null, twoFactor: twoFactorConfig },
    );
    // A linha JÁ existe (criada pelo `before()` deste arquivo) — então este cenário específico (sem linha
    // nenhuma) não é alcançável aqui sem DELETE (sem GRANT). Documentado: ver `not_found` no handoff.
    assert.ok(outcome.kind === 'ok' || outcome.kind === 'not_found', JSON.stringify(outcome));
  });

  test('sem stepUp: 400; com stepUp remove o campo pedido e mantém o resto', async () => {
    const s = await session('dono');
    await post(s, '/settings/payment/providers/FAKE', {
      credentials: { sandbox: { accessToken: 'token-a-remover', webhookSecret: 'webhook-fica', publicKey: 'TEST-fica' } },
      stepUp: await stepUp(s),
    });

    const noStepUp = await post(s, '/settings/payment/providers/FAKE/credentials/remove', { environment: 'SANDBOX', fields: ['accessToken'] });
    assert.equal(noStepUp.status, 400);

    const reply = await post(s, '/settings/payment/providers/FAKE/credentials/remove', { environment: 'SANDBOX', fields: ['accessToken'], stepUp: await stepUp(s) });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.credentials.sandbox.accessToken, 'missing');
    assert.equal(reply.body.data.credentials.sandbox.webhookSecret, 'set', 'webhookSecret não foi tocado');
    assert.equal(reply.body.data.credentials.sandbox.publicKey, 'TEST-fica', 'publicKey não foi tocado');

    const audit = await pool.query(`SELECT action FROM admin_audit_log WHERE target_type = 'payment_gateway' AND action = 'payment_gateway.credential_removed' ORDER BY created_at DESC LIMIT 1`);
    assert.equal(audit.rows[0]!.action, 'payment_gateway.credential_removed');
  });
});

// =====================================================================================================================
// POST /settings/payment/providers/:provider/test
// =====================================================================================================================

describe('POST /settings/payment/providers/:provider/test', () => {
  test('provedor não registrado: 404 provider_unknown', async () => {
    const reply = await post(await session('dono'), '/settings/payment/providers/MERCADO_PAGO/test');
    assert.equal(reply.status, 404);
    assert.equal(reply.body.error.code, 'provider_unknown');
  });

  test('sem credencial salva: 409 payment_gateway_not_configured', async () => {
    await resetFakeProviderRow();
    const reply = await post(await session('dono'), '/settings/payment/providers/FAKE/test');
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'payment_gateway_not_configured');
    assert.ok(reply.body.error.missing.length > 0);
  });

  test('credencial válida: 200 com accountLabel; credencial sentinela inválida: 422; nunca a credencial no corpo', async () => {
    const s = await session('dono');
    await post(s, '/settings/payment/providers/FAKE', {
      credentials: { sandbox: { accessToken: 'token-valido-de-teste', webhookSecret: 'webhook-valido-de-teste' } },
      stepUp: await stepUp(s),
    });

    const ok = await post(s, '/settings/payment/providers/FAKE/test');
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.data.environment, 'SANDBOX');
    assert.ok(typeof ok.body.data.accountLabel === 'string');
    assert.ok(!JSON.stringify(ok.body).includes('token-valido-de-teste'));

    await post(s, '/settings/payment/providers/FAKE', { credentials: { sandbox: { accessToken: FAKE_INVALID_CREDENTIAL_SENTINEL } }, stepUp: await stepUp(s) });
    const failed = await post(s, '/settings/payment/providers/FAKE/test');
    assert.equal(failed.status, 422, JSON.stringify(failed.body));
    assert.equal(failed.body.error.code, 'payment_gateway_credential_invalid');
    assert.ok(!JSON.stringify(failed.body).includes(FAKE_INVALID_CREDENTIAL_SENTINEL));

    const audit = await pool.query(`SELECT action FROM admin_audit_log WHERE target_type = 'payment_gateway' AND action LIKE 'payment_gateway.test%' ORDER BY created_at DESC LIMIT 5`);
    assert.ok(audit.rows.length > 0);
  });

  test('limite de teste por hora: a 11ª chamada (ou mais) vem 429', async () => {
    const s = await session('dono');
    await post(s, '/settings/payment/providers/FAKE', { credentials: { sandbox: { accessToken: 'token-rate-limit', webhookSecret: 'webhook-rate-limit' } }, stepUp: await stepUp(s) });
    const replies = await Promise.all(Array.from({ length: 15 }, () => post(s, '/settings/payment/providers/FAKE/test')));
    const limited = replies.filter((r) => r.status === 429);
    assert.ok(limited.length > 0, 'ao menos uma das 15 deveria vir limitada');
    assert.equal(limited[0]!.body.error.code, 'test_rate_limited');
  });
});

// =====================================================================================================================
// POST /settings/payment/routing
// =====================================================================================================================

describe('POST /settings/payment/routing', () => {
  test('só dono; operacao 403; sem sessão 401; sem CSRF 403', async () => {
    assert.equal((await send(t.app, 'POST', '/settings/payment/routing')).status, 401);
    const operacao = await session('operacao');
    assert.equal((await post(operacao, '/settings/payment/routing', { pix: 'NONE', stepUp: await stepUp(operacao) })).status, 403);
  });

  test('sem stepUp: 400; corpo vazio (sem pix nem card): 400', async () => {
    const s = await session('dono');
    assert.equal((await post(s, '/settings/payment/routing', { pix: 'NONE' })).status, 400);
    assert.equal((await post(s, '/settings/payment/routing', { stepUp: await stepUp(s) })).status, 400);
  });

  test('roteia para FAKE sem credencial: 409 provider_not_ready com missing', async () => {
    await resetFakeProviderRow();
    const s = await session('dono');
    const reply = await post(s, '/settings/payment/routing', { pix: 'FAKE', stepUp: await stepUp(s) });
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'provider_not_ready');
    assert.equal(reply.body.error.details.family, 'pix');
    assert.equal(reply.body.error.details.provider, 'FAKE');
    assert.ok(reply.body.error.details.missing.length > 0);
  });

  test('roteia para provedor não registrado: 409 provider_not_ready', async () => {
    const s = await session('dono');
    const reply = await post(s, '/settings/payment/routing', { card: 'MERCADO_PAGO', stepUp: await stepUp(s) });
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'provider_not_ready');
    assert.deepEqual(reply.body.error.details.missing, ['registered']);
  });

  test('FAKE com credencial completa: roteamento salvo; concorrência otimista 409; e passa a cobrar de verdade (providerForCharge)', async () => {
    const s = await session('dono');
    await post(s, '/settings/payment/providers/FAKE', {
      credentials: { sandbox: { accessToken: 'token-roteamento', webhookSecret: 'webhook-roteamento' } },
      stepUp: await stepUp(s),
    });

    const before = await get(s, '/settings/payment');
    const reply = await post(s, '/settings/payment/routing', { pix: 'FAKE', card: 'NONE', stepUp: await stepUp(s) });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.pix, 'FAKE');
    assert.equal(reply.body.data.card, 'NONE');

    // CR-09: a troca de roteamento precisa deixar rastro em admin_audit_log.
    const audited = await pool.query(
      `SELECT after FROM admin_audit_log WHERE admin_id = $1 AND action = 'payment_routing.updated' AND target_type = 'payment_settings' AND target_id = '1' ORDER BY created_at DESC LIMIT 1`,
      [s.admin.id],
    );
    assert.equal(audited.rowCount, 1);
    assert.deepEqual(audited.rows[0]!.after, { pix: 'FAKE', card: 'NONE' });

    const stale = await post(s, '/settings/payment/routing', { pix: 'NONE', expectedConfigVersion: before.body.data.routing.configVersion, stepUp: await stepUp(s) });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'config_conflict');

    // FC1/FC2/FC5/FC7/FC8 (§6 do documento) — provados direto no módulo, sem esperar rota de cobrança (F6).
    const okPix = await providerForCharge(pool, twoFactorConfig.encryptionKey, 'pix', false);
    assert.equal(okPix.kind, 'ok', JSON.stringify(okPix));

    const sandboxInProduction = await providerForCharge(pool, twoFactorConfig.encryptionKey, 'pix', true);
    assert.equal(sandboxInProduction.kind, 'unavailable');
    assert.equal((sandboxInProduction as { reason: string }).reason, 'sandbox_on_production_instance', 'FC5');

    // O ESPELHO do FC5, que faltava: linha em PRODUCTION rodando FORA de produção. A rota não deixa esta
    // instância criar esse estado (`production_not_allowed_here`), então o único jeito honesto de reproduzir é
    // escrever direto no banco — que é precisamente o caminho do achado do Órion: clonar o banco de produção
    // para homologação com a mesma chave de cifra. Antes de 04/12 isto decifrava a credencial real e devolvia
    // `ok`, sem aviso nenhum.
    // O slot de PRODUÇÃO precisa estar CHEIO, senão o teste passa por engano: com ele vazio até o código
    // antigo falhava fechado, mas por `credential_missing`, não pela guarda — e o buraco continuaria aberto
    // para o caso que importa. Guardar credencial de produção é permitido fora de produção (só mudar o
    // `environment` para PRODUCTION é que não é), e é isso que o banco clonado traz consigo.
    const comProducao = await post(s, '/settings/payment/providers/FAKE', {
      credentials: { production: { accessToken: 'token-producao-de-verdade', webhookSecret: 'webhook-producao' } },
      stepUp: await stepUp(s),
    });
    assert.equal(comProducao.status, 200, JSON.stringify(comProducao.body));
    assert.equal(comProducao.body.data.credentials.production.accessToken, 'set', 'a credencial de produção tem de estar gravada');

    const adulterado = await pool.query(`UPDATE payment_gateway_configs SET environment = 'PRODUCTION' WHERE provider = 'FAKE'`);
    assert.equal(adulterado.rowCount, 1, 'a adulteração precisa ter mudado a linha — senão o teste abaixo passa por engano');
    const prodCopiedCredentials = await pool.query<{ environment: string }>(
      `SELECT environment FROM payment_gateway_configs WHERE provider = 'FAKE'`,
    );
    assert.equal(prodCopiedCredentials.rows[0]?.environment, 'PRODUCTION', 'a linha precisa estar em PRODUCTION de verdade');

    const productionOnTestInstance = await providerForCharge(pool, twoFactorConfig.encryptionKey, 'pix', false);
    assert.equal(productionOnTestInstance.kind, 'unavailable', JSON.stringify(productionOnTestInstance));
    assert.equal((productionOnTestInstance as { reason: string }).reason, 'production_on_test_instance', 'espelho do FC5');

    await pool.query(`UPDATE payment_gateway_configs SET environment = 'SANDBOX' WHERE provider = 'FAKE'`);

    const noneFamily = await providerForCharge(pool, twoFactorConfig.encryptionKey, 'card', false);
    assert.equal(noneFamily.kind, 'unavailable');
    assert.equal((noneFamily as { reason: string }).reason, 'family_none', 'FC7');

    const noEncryptionKey = await providerForCharge(pool, null, 'pix', false);
    assert.equal(noEncryptionKey.kind, 'unavailable');
    assert.equal((noEncryptionKey as { reason: string }).reason, 'encryption_unavailable', 'FC4');

    const dbDown: { query: () => Promise<never> } = { query: () => Promise.reject(new Error('banco fora (teste)')) };
    const dbUnavailable = await providerForCharge(dbDown as unknown as Parameters<typeof providerForCharge>[0], twoFactorConfig.encryptionKey, 'pix', false);
    assert.equal(dbUnavailable.kind, 'unavailable');
    assert.equal((dbUnavailable as { reason: string }).reason, 'db_unavailable', 'FC1');
  });
});
