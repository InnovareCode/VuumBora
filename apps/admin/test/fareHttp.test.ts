/**
 * Adaptador http de Tarifa (G5) contra um `fetch` falso: rota, método, cabeçalhos (`Idempotency-Key`,
 * CSRF só em mutação), corpo, e a tradução de erro — mesmo molde de `documentReviewHttp.test.ts`.
 *
 * `fare.ts` NÃO passa `fieldByCode` ao `createHttpRequester` (ao contrário de `privacy.ts`/
 * `documentReview.ts`): um `400 invalid_cursor`/`invalid_body` aqui vira `unknown` genérico, não
 * `validation` com campo — comportamento ATUAL, não o que eu gostaria que fosse (ver handoff).
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createHttpFareAdapter } from '../src/api/fare';
import { clearCsrfToken, setCsrfToken } from '../src/api/csrf';

const BASE = 'https://api.exemplo.invalid';
const DRAFT = { isTest: false as const, categories: [{ categorySlug: 'vuumbora', baseCents: 400, perKmCents: 150, perMinuteCents: 25, minimumFareCents: 800 }] };
const VERSION = { fareVersionId: 'f1', isTest: false, validFrom: '2026-12-04T12:00:00Z', categories: DRAFT.categories };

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
    const result = await createHttpFareAdapter(BASE).fareTables({ cursor: 'c1', limit: 5 });
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/fare-tables?cursor=c1&limit=5`);
    assert.equal(calls[0]?.credentials, 'include');
  });

  test('publicar: POST com Idempotency-Key, CSRF e stepUp no corpo', async () => {
    reply = ok(VERSION);
    const result = await createHttpFareAdapter(BASE).publish({ draft: DRAFT, stepUp: { password: 'p', code: '123456' } }, 'chave-1');
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/fare-tables`);
    assert.deepEqual(calls[0]?.body, { ...DRAFT, stepUp: { password: 'p', code: '123456' } });
    assert.equal(calls[0]?.headers['Idempotency-Key'], 'chave-1');
    assert.equal(calls[0]?.headers['X-CSRF-Token'], 'csrf-de-teste');
  });

  test('simular: POST sem Idempotency-Key', async () => {
    reply = ok({ rows: [] });
    await createHttpFareAdapter(BASE).simulate({ versionDraft: DRAFT, routes: [{ distanceM: 2000, durationS: 360 }] });
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/fare-tables/simulate`);
    assert.equal(calls[0]?.headers['Idempotency-Key'], undefined);
  });
});

describe('erros do servidor (sem fieldByCode nesta porta — ver aviso no topo do arquivo)', () => {
  const cases: ReadonlyArray<readonly [string, number, string, unknown]> = [
    ['403 forbidden (papel)', 403, 'forbidden', { kind: 'forbidden' }],
    ['403 senha de reautenticação errada', 403, 'password_invalid', { kind: 'password_invalid' }],
    ['409 chave reusada', 409, 'idempotency_key_reused', { kind: 'conflict', reason: 'idempotency_key_reused' }],
    ['409 2FA não ativado (step-up)', 409, 'two_factor_not_enrolled', { kind: 'two_factor_not_enrolled' }],
    ['422 código desconhecido do catálogo (sem mapeamento específico) → unknown genérico', 422, 'codigo_nao_catalogado', { kind: 'unknown', message: 'msg do servidor' }],
    ['400 invalid_cursor (sem fieldByCode) → unknown genérico, NÃO validation', 400, 'invalid_cursor', { kind: 'unknown', message: 'msg do servidor' }],
    ['503', 503, 'unavailable', { kind: 'unavailable', retryable: true }],
    ['503 2FA indisponível', 503, 'two_factor_unavailable', { kind: 'two_factor_unavailable' }],
  ];
  for (const [name, status, code, expected] of cases) {
    test(name, async () => {
      reply = err(status, code);
      const result = await createHttpFareAdapter(BASE).publish({ draft: DRAFT, stepUp: { password: 'p', code: '123456' } }, 'k');
      assert.deepEqual(result, { ok: false, error: expected });
    });
  }

  test('rede caída → network', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('failed to fetch');
    }) as typeof fetch;
    assert.deepEqual(await createHttpFareAdapter(BASE).fareTables(), { ok: false, error: { kind: 'network', retryable: true } });
  });
});

describe('resposta malformada → contract_mismatch, falha fechada', () => {
  test('histórico sem "items"', async () => {
    reply = ok({ nextCursor: null });
    assert.deepEqual(await createHttpFareAdapter(BASE).fareTables(), { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('versão sem "categories" (não é lista)', async () => {
    reply = ok({ fareVersionId: 'f1', isTest: false, validFrom: 'a' });
    assert.deepEqual(await createHttpFareAdapter(BASE).publish({ draft: DRAFT, stepUp: { password: 'p', code: '123456' } }, 'k'), { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('simulação com driverEarningsCents faltando fee25', async () => {
    reply = ok({ rows: [{ routeIndex: 0, categorySlug: 'vuumbora', passengerPriceCents: 1000, driverEarningsCents: { fee20: 800 } }] });
    assert.deepEqual(await createHttpFareAdapter(BASE).simulate({ versionDraft: DRAFT, routes: [{ distanceM: 1, durationS: 1 }] }), { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('corpo que não é objeto', async () => {
    reply = ok('isto não é um objeto');
    assert.deepEqual(await createHttpFareAdapter(BASE).fareTables(), { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('histórico aceita nextCursor null como "não há mais"', async () => {
    reply = ok({ items: [], nextCursor: null });
    assert.deepEqual(await createHttpFareAdapter(BASE).fareTables(), { ok: true, data: { items: [], nextCursor: null }, origin: 'real' });
  });

  test('histórico aceita nextCursor AUSENTE (é o que a API manda na última página) como "não há mais"', async () => {
    reply = ok({ items: [] });
    assert.deepEqual(await createHttpFareAdapter(BASE).fareTables(), { ok: true, data: { items: [], nextCursor: null }, origin: 'real' });
  });
});
