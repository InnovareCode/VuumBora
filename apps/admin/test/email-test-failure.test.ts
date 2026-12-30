/**
 * Teste de e-mail que FALHA: o painel mostra o que o servidor SMTP disse, nunca "Não foi possível conectar à API".
 * 30/12/2026: a API respondia 502, o proxy da hospedagem trocava a resposta e o motivo (554) sumia da tela.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createHttpEmailSettingsAdapter } from '../src/api/emailSettings';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function replyWith(status: number, body: unknown): void {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
}

const FAILURE = {
  ok: false,
  error: {
    code: 'smtp_delivery_failed',
    message: 'O servidor de e-mail recusou o envio.',
    details: { kind: 'smtp', serverMessage: 'Invalid greeting. response=554 Blacklisted', smtpCode: 'EPROTOCOL', responseCode: 554 },
  },
};

describe('falha no teste de e-mail', () => {
  // 502: o painel novo continua entendendo a API antiga durante a publicação.
  for (const status of [503, 502]) {
    test(`${status} smtp_delivery_failed: chega o texto do servidor`, async () => {
      replyWith(status, FAILURE);
      const result = await createHttpEmailSettingsAdapter('https://api.teste').sendTest('a@exemplo.com.br');
      assert.deepEqual(result, { ok: false, error: { kind: 'smtp_delivery_failed', details: FAILURE.error.details } });
    });
  }

  test('503 sem código conhecido continua sendo "indisponível"', async () => {
    replyWith(503, { ok: false, error: { code: 'unavailable', message: 'x' } });
    const result = await createHttpEmailSettingsAdapter('https://api.teste').sendTest();
    assert.deepEqual(result, { ok: false, error: { kind: 'unavailable', retryable: true } });
  });
});
