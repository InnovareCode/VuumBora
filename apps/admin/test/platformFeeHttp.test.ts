/**
 * Adaptador http de Comissão/Taxa de cancelamento (F4) contra um `fetch` falso: rota, método,
 * cabeçalhos (`Idempotency-Key`, CSRF só em mutação), corpo, e a tradução de erro — mesmo molde de
 * `documentReviewHttp.test.ts`.
 *
 * `platformFee.ts` NÃO passa `fieldByCode` (mesma lacuna de `fare.ts` — ver aviso em `fareHttp.test.ts`):
 * um `400 invalid_cursor`/`invalid_body` aqui vira `unknown` genérico, não `validation` com campo.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createHttpPlatformFeeAdapter } from '../src/api/platformFee';
import { clearCsrfToken, setCsrfToken } from '../src/api/csrf';

const BASE = 'https://api.exemplo.invalid';
const RATES = [{ categorySlug: 'vuumbora', commissionBp: 2000, cancellationFeeCents: 500 }];
const VERSION = { feeVersionId: 'f1', validFrom: '2026-12-04T12:00:00Z', rates: RATES };

interface Call {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly credentials: RequestCredentials | undefined;
}

let calls: Call[] = [];
let reply: (call: Call) => { readonly status: number; readonly body: unknown } = () => ({ status: 200, body: { ok: true, data: {} } });
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls = [];
  setCsrfToken('csrf-de-teste');
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: { ...((init?.headers as Record<string, string> | undefined) ?? {}) },
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      credentials: init?.credentials,
    };
    calls.push(call);
    const { status, body } = reply(call);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  clearCsrfToken();
});

const ok = (data: unknown) => () => ({ status: 200, body: { ok: true, data } });
const err = (status: number, code: string, message = 'msg do servidor') => () => ({ status, body: { ok: false, error: { code, message } } });

describe('rotas, métodos e cabeçalhos', () => {
  test('histórico: GET com filtros na query', async () => {
    reply = ok({ items: [], nextCursor: null });
    const result = await createHttpPlatformFeeAdapter(BASE).platformFees({ cursor: 'c1', limit: 5 });
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/settings/platform-fees?cursor=c1&limit=5`);
    assert.equal(calls[0]?.credentials, 'include');
  });

  test('publicar: POST com Idempotency-Key, CSRF e stepUp no corpo', async () => {
    reply = ok(VERSION);
    const result = await createHttpPlatformFeeAdapter(BASE).publish({ rates: RATES, stepUp: { password: 'p', code: '123456' } }, 'chave-1');
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/settings/platform-fees`);
    assert.deepEqual(calls[0]?.body, { rates: RATES, stepUp: { password: 'p', code: '123456' } });
    assert.equal(calls[0]?.headers['Idempotency-Key'], 'chave-1');
    assert.equal(calls[0]?.headers['X-CSRF-Token'], 'csrf-de-teste');
  });
});

describe('erros do servidor (sem fieldByCode nesta porta — ver aviso no topo do arquivo)', () => {
  const cases: ReadonlyArray<readonly [string, number, string, unknown]> = [
    ['403 forbidden (papel)', 403, 'forbidden', { kind: 'forbidden' }],
    ['403 senha de reautenticação errada', 403, 'password_invalid', { kind: 'password_invalid' }],
    ['409 chave reusada', 409, 'idempotency_key_reused', { kind: 'conflict', reason: 'idempotency_key_reused' }],
    ['409 2FA não ativado (step-up)', 409, 'two_factor_not_enrolled', { kind: 'two_factor_not_enrolled' }],
    ['422 código desconhecido do catálogo (sem mapeamento específico) → unknown genérico', 422, 'codigo_nao_catalogado', { kind: 'unknown', message: 'msg do servidor' }],
    ['400 invalid_body (sem fieldByCode) → unknown genérico, NÃO validation', 400, 'invalid_body', { kind: 'unknown', message: 'msg do servidor' }],
    ['503', 503, 'unavailable', { kind: 'unavailable', retryable: true }],
    ['503 2FA indisponível', 503, 'two_factor_unavailable', { kind: 'two_factor_unavailable' }],
  ];
  for (const [name, status, code, expected] of cases) {
    test(name, async () => {
      reply = err(status, code);
      const result = await createHttpPlatformFeeAdapter(BASE).publish({ rates: RATES, stepUp: { password: 'p', code: '123456' } }, 'k');
      assert.deepEqual(result, { ok: false, error: expected });
    });
  }

  test('rede caída → network', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('failed to fetch');
    }) as typeof fetch;
    assert.deepEqual(await createHttpPlatformFeeAdapter(BASE).platformFees(), { ok: false, error: { kind: 'network', retryable: true } });
  });
});

describe('resposta malformada → contract_mismatch, falha fechada', () => {
  test('histórico sem "items"', async () => {
    reply = ok({ nextCursor: null });
    assert.deepEqual(await createHttpPlatformFeeAdapter(BASE).platformFees(), { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('versão com commissionBp negativo (inteiro inválido)', async () => {
    reply = ok({ feeVersionId: 'f1', validFrom: 'a', rates: [{ categorySlug: 'vuumbora', commissionBp: -1, cancellationFeeCents: 0 }] });
    assert.deepEqual(await createHttpPlatformFeeAdapter(BASE).publish({ rates: RATES, stepUp: { password: 'p', code: '123456' } }, 'k'), { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('corpo que não é objeto', async () => {
    reply = ok('isto não é um objeto');
    assert.deepEqual(await createHttpPlatformFeeAdapter(BASE).platformFees(), { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('histórico aceita nextCursor null como "não há mais"', async () => {
    reply = ok({ items: [], nextCursor: null });
    assert.deepEqual(await createHttpPlatformFeeAdapter(BASE).platformFees(), { ok: true, data: { items: [], nextCursor: null }, origin: 'real' });
  });

  test('histórico aceita nextCursor AUSENTE (é o que a API manda na última página) como "não há mais"', async () => {
    reply = ok({ items: [] });
    assert.deepEqual(await createHttpPlatformFeeAdapter(BASE).platformFees(), { ok: true, data: { items: [], nextCursor: null }, origin: 'real' });
  });
});
