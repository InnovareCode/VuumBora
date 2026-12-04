/**
 * Gateway de pagamento (F3): o mock do painel (`createMockPaymentAdapter`) e o adaptador http contra um
 * `fetch` falso — cobre papel (leitura dono/financeiro, escrita só dono), step-up sempre obrigatório,
 * concorrência otimista, FC6 (produção fora de instância de produção), teste de conexão honesto em mock,
 * e a tradução dos códigos novos (`provider_unknown`, `payment_gateway_not_configured`,
 * `payment_gateway_credential_invalid`/`_connection_failed`, `provider_not_ready`).
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createHttpPaymentAdapter, createMockPaymentAdapter } from '../src/api/payment';
import type { AdminRole } from '../src/api/types';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const STEP_UP = { password: 'qualquer-coisa', code: '123456' };

function mock(initialRole: AdminRole | null = 'dono') {
  let role = initialRole;
  const port = createMockPaymentAdapter({ role: () => role, now: () => NOW });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('getAll: leitura dono/financeiro, 403 para os demais', () => {
  for (const role of ['suporte', 'revisor_documentos', 'operacao', null] as const) {
    test(`${role ?? 'sem sessão'}: 403`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.getAll(), { ok: false, error: { kind: 'forbidden' } });
    });
  }

  test('financeiro: lê, mas FAKE nasce sem credencial (nada cobra ainda)', async () => {
    const { port } = mock('financeiro');
    const data = ok(await port.getAll());
    assert.equal(data.providers.length, 1);
    assert.equal(data.providers[0]!.provider, 'FAKE');
    assert.equal(data.providers[0]!.credentials.sandbox.accessToken, 'missing');
    assert.equal(data.routing.pix, 'NONE');
    assert.equal(data.runtime.billingAvailable, false);
    assert.deepEqual(data.runtime.reasons, ['pix:family_none', 'card:family_none']);
  });

  test('dono: mesma leitura, instância nunca é de produção no mock', async () => {
    const { port } = mock('dono');
    const data = ok(await port.getAll());
    assert.equal(data.runtime.productionInstance, false);
  });
});

describe('saveProvider: papel, step-up sempre, FC6, concorrência', () => {
  test('financeiro: 403 mesmo só lendo mutação', async () => {
    const { port } = mock('financeiro');
    const result = await port.saveProvider('FAKE', { statementDescriptor: 'LOJA', expectedConfigVersion: '1', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
  });

  test('provedor sem adaptador: payment_provider_unknown', async () => {
    const { port } = mock('dono');
    const result = await port.saveProvider('MERCADO_PAGO', { statementDescriptor: 'LOJA', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'payment_provider_unknown' } });
  });

  test('FC6: instância não-produção pedindo PRODUCTION é recusada', async () => {
    const { port } = mock('dono');
    const result = await port.saveProvider('FAKE', { environment: 'PRODUCTION', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'payment_production_not_allowed' } });
  });

  test('sem stepUp: recusado mesmo trocando só o nome na fatura', async () => {
    const { port } = mock('dono');
    // @ts-expect-error — propositalmente sem stepUp (o tipo exige, o mock defende também em runtime).
    const result = await port.saveProvider('FAKE', { statementDescriptor: 'LOJA' });
    assert.equal(result.ok, false);
  });

  test('dono com stepUp: salva a credencial e o selo passa a "set"', async () => {
    const { port } = mock('dono');
    const saved = ok(await port.saveProvider('FAKE', { credentials: { sandbox: { accessToken: 'tok_abc', webhookSecret: 'whsec_abc' } }, stepUp: STEP_UP }));
    assert.equal(saved.credentials.sandbox.accessToken, 'set');
    assert.equal(saved.credentials.sandbox.webhookSecret, 'set');
    assert.equal(saved.configVersion, '1');
  });

  test('expectedConfigVersion desatualizado: 409 config_conflict', async () => {
    const { port } = mock('dono');
    await port.saveProvider('FAKE', { statementDescriptor: 'LOJA', stepUp: STEP_UP });
    const result = await port.saveProvider('FAKE', { statementDescriptor: 'OUTRA', expectedConfigVersion: '999', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
  });
});

describe('removeCredentials: papel, step-up, "não configurado" antes da primeira gravação', () => {
  test('operacao: 403', async () => {
    const { port } = mock('operacao');
    const result = await port.removeCredentials('FAKE', { environment: 'SANDBOX', fields: ['accessToken'], stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
  });

  test('provedor nunca salvo: not_found', async () => {
    const { port } = mock('dono');
    const result = await port.removeCredentials('FAKE', { environment: 'SANDBOX', fields: ['accessToken'], stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'not_found' } });
  });

  test('remove a chave de acesso salva: o selo volta a "ausente"', async () => {
    const { port } = mock('dono');
    const saved = ok(await port.saveProvider('FAKE', { credentials: { sandbox: { accessToken: 'tok', webhookSecret: 'whsec' } }, stepUp: STEP_UP }));
    const removed = ok(await port.removeCredentials('FAKE', { environment: 'SANDBOX', fields: ['accessToken'], expectedConfigVersion: saved.configVersion!, stepUp: STEP_UP }));
    assert.equal(removed.credentials.sandbox.accessToken, 'missing');
    assert.equal(removed.credentials.sandbox.webhookSecret, 'set');
  });
});

describe('testProvider: honesto em modo mock (nunca finge "ok")', () => {
  test('sem credencial salva: payment_not_configured, nomeia o campo', async () => {
    const { port } = mock('dono');
    const result = await port.testProvider('FAKE');
    assert.deepEqual(result, { ok: false, error: { kind: 'payment_not_configured', missing: ['accessToken', 'webhookSecret'] } });
  });

  test('com credencial salva: aviso claro, não um reachable fictício', async () => {
    const { port } = mock('dono');
    await port.saveProvider('FAKE', { credentials: { sandbox: { accessToken: 'tok', webhookSecret: 'whsec' } }, stepUp: STEP_UP });
    const result = await port.testProvider('FAKE');
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.kind, 'unknown');
  });

  test('financeiro não pode nem tentar (teste é mutação, só dono)', async () => {
    const { port } = mock('financeiro');
    assert.deepEqual(await port.testProvider('FAKE'), { ok: false, error: { kind: 'forbidden' } });
  });
});

describe('saveRouting: papel, step-up, "provedor não está pronto"', () => {
  test('financeiro: 403', async () => {
    const { port } = mock('financeiro');
    const result = await port.saveRouting({ pix: 'FAKE', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
  });

  test('rotear para FAKE sem credencial salva: payment_provider_not_ready', async () => {
    const { port } = mock('dono');
    const result = await port.saveRouting({ pix: 'FAKE', stepUp: STEP_UP });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.kind, 'payment_provider_not_ready');
      if (result.error.kind === 'payment_provider_not_ready') {
        assert.equal(result.error.family, 'pix');
        assert.equal(result.error.provider, 'FAKE');
      }
    }
  });

  test('com credencial salva: roteia com sucesso', async () => {
    const { port } = mock('dono');
    await port.saveProvider('FAKE', { credentials: { sandbox: { accessToken: 'tok', webhookSecret: 'whsec' } }, stepUp: STEP_UP });
    const saved = ok(await port.saveRouting({ pix: 'FAKE', card: 'FAKE', stepUp: STEP_UP }));
    assert.equal(saved.pix, 'FAKE');
    assert.equal(saved.card, 'FAKE');
  });

  test('desligar a família (NONE): sempre aceito, sem checar credencial', async () => {
    const { port } = mock('dono');
    const saved = ok(await port.saveRouting({ pix: 'NONE', stepUp: STEP_UP }));
    assert.equal(saved.pix, 'NONE');
  });

  test('expectedConfigVersion desatualizado: 409 config_conflict', async () => {
    const { port } = mock('dono');
    const result = await port.saveRouting({ pix: 'NONE', expectedConfigVersion: '999', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
  });
});

// =======================================================================================================
// Adaptador http contra um `fetch` falso — prova a tradução de status/código em `client.ts`.
// =======================================================================================================

const BASE = 'https://api.exemplo.invalid';

let reply: () => { readonly status: number; readonly body: unknown } = () => ({ status: 200, body: { ok: true, data: {} } });
const realFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = (async () => {
    const { status, body } = reply();
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('http: traduções específicas desta área', () => {
  test('POST providers/:provider → 404 provider_unknown: nunca o 404 genérico', async () => {
    reply = () => ({ status: 404, body: { ok: false, error: { code: 'provider_unknown', message: 'sem adaptador' } } });
    const port = createHttpPaymentAdapter(BASE);
    const result = await port.saveProvider('EFI', { statementDescriptor: 'LOJA', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'payment_provider_unknown' } });
  });

  test('POST providers/:provider/credentials/remove → 404 not_found: provedor ainda não configurado', async () => {
    reply = () => ({ status: 404, body: { ok: false, error: { code: 'not_found', message: 'ainda não configurado' } } });
    const port = createHttpPaymentAdapter(BASE);
    const result = await port.removeCredentials('FAKE', { environment: 'SANDBOX', fields: ['accessToken'], stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'not_found' } });
  });

  test('POST providers/:provider → 422 production_not_allowed_here (FC6)', async () => {
    reply = () => ({ status: 422, body: { ok: false, error: { code: 'production_not_allowed_here', message: 'não permitido' } } });
    const port = createHttpPaymentAdapter(BASE);
    const result = await port.saveProvider('FAKE', { environment: 'PRODUCTION', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'payment_production_not_allowed' } });
  });

  test('POST providers/:provider/test → 409 payment_gateway_not_configured: nomeia o campo, nunca o valor', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'payment_gateway_not_configured', message: 'configure antes', missing: ['credentials'] } } });
    const port = createHttpPaymentAdapter(BASE);
    const result = await port.testProvider('FAKE');
    assert.deepEqual(result, { ok: false, error: { kind: 'payment_not_configured', missing: ['credentials'] } });
  });

  test('POST providers/:provider/test → 422 payment_gateway_credential_invalid: falha de CREDENCIAL', async () => {
    reply = () => ({ status: 422, body: { ok: false, error: { code: 'payment_gateway_credential_invalid', message: 'recusado', details: { failure: 'invalid_credential' } } } });
    const port = createHttpPaymentAdapter(BASE);
    const result = await port.testProvider('FAKE');
    assert.deepEqual(result, { ok: false, error: { kind: 'payment_test_failed', credential: true, reason: 'invalid_credential' } });
  });

  test('POST providers/:provider/test → 502 payment_gateway_connection_failed: falha de REDE, não credencial', async () => {
    reply = () => ({ status: 502, body: { ok: false, error: { code: 'payment_gateway_connection_failed', message: 'falhou', details: { failure: 'timeout' } } } });
    const port = createHttpPaymentAdapter(BASE);
    const result = await port.testProvider('FAKE');
    assert.deepEqual(result, { ok: false, error: { kind: 'payment_test_failed', credential: false, reason: 'timeout' } });
  });

  test('POST providers/:provider/test → 429 test_rate_limited: limite por hora, com o tempo de espera', async () => {
    reply = () => ({ status: 429, body: { ok: false, error: { code: 'test_rate_limited', message: 'limite', retryAfterSeconds: 180 } } });
    const port = createHttpPaymentAdapter(BASE);
    const result = await port.testProvider('FAKE');
    assert.deepEqual(result, { ok: false, error: { kind: 'rate_limited', retryAfterSeconds: 180 } });
  });

  test('POST routing → 409 provider_not_ready: família, provedor e o que falta', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'provider_not_ready', message: 'não está pronto', details: { family: 'card', provider: 'FAKE', missing: ['sandbox.accessToken'] } } } });
    const port = createHttpPaymentAdapter(BASE);
    const result = await port.saveRouting({ card: 'FAKE', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'payment_provider_not_ready', family: 'card', provider: 'FAKE', missing: ['sandbox.accessToken'] } });
  });

  test('POST providers/:provider → 409 config_conflict', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'config_conflict', message: 'conflito' } } });
    const port = createHttpPaymentAdapter(BASE);
    const result = await port.saveProvider('FAKE', { statementDescriptor: 'LOJA', expectedConfigVersion: '1', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
  });

  test('GET /settings/payment: visão agregada com um provedor', async () => {
    reply = () => ({
      status: 200,
      body: {
        ok: true,
        data: {
          routing: { pix: 'NONE', card: 'NONE', configVersion: '1' },
          runtime: { productionInstance: false, billingAvailable: false, reasons: ['pix:family_none', 'card:family_none'] },
          providers: [
            {
              provider: 'FAKE',
              displayName: 'FAKE (homologação)',
              registered: true,
              serves: { pix: true, card: true },
              environment: 'SANDBOX',
              credentials: {
                production: { accessToken: 'missing', webhookSecret: 'missing', publicKey: null },
                sandbox: { accessToken: 'missing', webhookSecret: 'missing', publicKey: null },
              },
              statementDescriptor: null,
              effectiveStatementDescriptor: 'VUUMBORA',
              webhookUrl: '/v1/payments/webhooks/FAKE',
              updatedAt: null,
              updatedBy: null,
              configVersion: null,
            },
          ],
        },
      },
    });
    const port = createHttpPaymentAdapter(BASE);
    const data = ok(await port.getAll());
    assert.equal(data.providers.length, 1);
    assert.equal(data.providers[0]!.configVersion, null);
  });
});
