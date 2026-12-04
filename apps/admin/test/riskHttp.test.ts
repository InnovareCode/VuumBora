/**
 * Adaptador http dos casos do antifraude (A2) contra um `fetch` falso: rota, método, cabeçalhos
 * (CSRF e `Idempotency-Key` só em mutação) e a tradução de erro — mesmo molde de `privacyHttp.test.ts`.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createHttpRiskAdapter } from '../src/api/risk';
import { clearCsrfToken, setCsrfToken } from '../src/api/csrf';

const BASE = 'https://api.exemplo.invalid';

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

const QUEUE_ITEM = {
  id: 'risk-case-1', subjectAccountId: 'acc-1', subjectKind: 'passenger', status: 'open', priority: 'high',
  openedAt: '2026-12-01T00:00:00.000Z', lastSignalAt: '2026-12-02T00:00:00.000Z', signalCount: 1, resolvedAt: null, resolution: null,
};

describe('rotas, métodos e cabeçalhos', () => {
  test('fila: GET com filtros na query, sem CSRF nem Idempotency-Key', async () => {
    reply = ok({ items: [], nextCursor: null });
    const port = createHttpRiskAdapter(BASE);
    const result = await port.cases({ status: 'open', priority: 'high', subjectKind: 'driver', cursor: 'c1', limit: 10 });
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/risk/cases?status=open&priority=high&subjectKind=driver&cursor=c1&limit=10`);
    assert.equal(calls[0]?.credentials, 'include');
    assert.equal(calls[0]?.headers['X-CSRF-Token'], undefined);
  });

  test('detalhe: GET por id codificado na rota', async () => {
    reply = ok({ ...QUEUE_ITEM, id: 'risk/1', openedBy: null, assignedTo: null, resolvedBy: null, resolutionNote: null, version: 1, subject: null, signals: [], holds: [] });
    const port = createHttpRiskAdapter(BASE);
    const result = await port.caseDetail('risk/1');
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/risk/cases/risk%2F1`);
  });

  test('resolver: POST com CSRF e Idempotency-Key, corpo com resolution/note/expectedVersion', async () => {
    reply = ok({ id: 'risk-case-1', status: 'resolved', resolution: 'dismissed', resolvedAt: '2026-12-04T12:00:00.000Z', version: 2 });
    const port = createHttpRiskAdapter(BASE);
    const result = await port.resolveCase('risk-case-1', { resolution: 'dismissed', note: 'nota com dez ou mais caracteres', expectedVersion: 1 }, 'idem-1');
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/risk/cases/risk-case-1/resolve`);
    assert.deepEqual(calls[0]?.body, { resolution: 'dismissed', note: 'nota com dez ou mais caracteres', expectedVersion: 1 });
    assert.equal(calls[0]?.headers['X-CSRF-Token'], 'csrf-de-teste');
    assert.equal(calls[0]?.headers['Idempotency-Key'], 'idem-1');
  });
});

describe('erros do servidor ({ code, message }, sem fields)', () => {
  const cases: ReadonlyArray<readonly [string, number, string, unknown]> = [
    ['401 sessão expirada', 401, 'unauthorized', { kind: 'unauthorized' }],
    ['403 forbidden (papel)', 403, 'forbidden', { kind: 'forbidden' }],
    ['404 não encontrado', 404, 'not_found', { kind: 'not_found' }],
    ['409 genérico (não documentado para esta porta, fallback)', 409, 'algo_inesperado', { kind: 'conflict', reason: 'algo_inesperado' }],
    ['400 cursor inválido → campo cursor', 400, 'invalid_cursor', { kind: 'validation', fields: { cursor: 'msg do servidor' } }],
    ['503', 503, 'unavailable', { kind: 'unavailable', retryable: true }],
  ];
  for (const [name, status, code, expected] of cases) {
    test(`${name} (cases)`, async () => {
      reply = err(status, code);
      const result = await createHttpRiskAdapter(BASE).cases();
      assert.deepEqual(result, { ok: false, error: expected });
    });
  }

  test('404 no detalhe', async () => {
    reply = err(404, 'not_found');
    const result = await createHttpRiskAdapter(BASE).caseDetail('inexistente');
    assert.deepEqual(result, { ok: false, error: { kind: 'not_found' } });
  });

  test('resolver: 400 validation_failed → campo note', async () => {
    reply = err(400, 'validation_failed');
    const result = await createHttpRiskAdapter(BASE).resolveCase('risk-case-1', { resolution: 'dismissed', note: 'nota com dez ou mais caracteres', expectedVersion: 1 }, 'idem-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'validation', fields: { note: 'msg do servidor' } } });
  });

  test('resolver: 409 case_already_resolved / case_conflict / resolution_not_applicable → conflict com reason', async () => {
    const port = createHttpRiskAdapter(BASE);
    const input = { resolution: 'dismissed' as const, note: 'nota com dez ou mais caracteres', expectedVersion: 1 };
    reply = err(409, 'case_already_resolved');
    assert.deepEqual(await port.resolveCase('risk-case-1', input, 'idem-1'), { ok: false, error: { kind: 'conflict', reason: 'case_already_resolved' } });
    reply = err(409, 'case_conflict');
    assert.deepEqual(await port.resolveCase('risk-case-1', input, 'idem-2'), { ok: false, error: { kind: 'conflict', reason: 'case_conflict' } });
    reply = err(409, 'resolution_not_applicable');
    assert.deepEqual(await port.resolveCase('risk-case-1', input, 'idem-3'), { ok: false, error: { kind: 'conflict', reason: 'resolution_not_applicable' } });
  });

  test('resolver: 403 driver_suspend_role_required → kind próprio, não "forbidden" genérico', async () => {
    reply = err(403, 'driver_suspend_role_required');
    const result = await createHttpRiskAdapter(BASE).resolveCase('risk-case-2', { resolution: 'suspended', note: 'nota com dez ou mais caracteres', expectedVersion: 1 }, 'idem-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'driver_suspend_role_required' } });
  });

  test('resolver: 403 own_registration', async () => {
    reply = err(403, 'own_registration');
    const result = await createHttpRiskAdapter(BASE).resolveCase('risk-case-1', { resolution: 'dismissed', note: 'nota com dez ou mais caracteres', expectedVersion: 1 }, 'idem-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'own_registration' } });
  });

  test('rede caída → network', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('failed to fetch');
    }) as typeof fetch;
    assert.deepEqual(await createHttpRiskAdapter(BASE).cases(), { ok: false, error: { kind: 'network', retryable: true } });
  });
});

describe('resposta malformada → contract_mismatch, falha fechada', () => {
  test('fila sem "items" (não é lista)', async () => {
    reply = ok({ nextCursor: null });
    const result = await createHttpRiskAdapter(BASE).cases();
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('item da fila com status fora do catálogo', async () => {
    reply = ok({ items: [{ ...QUEUE_ITEM, status: 'estado_inventado' }], nextCursor: null });
    const result = await createHttpRiskAdapter(BASE).cases();
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('detalhe sem "signals" (não é lista)', async () => {
    reply = ok({ ...QUEUE_ITEM, openedBy: null, assignedTo: null, resolvedBy: null, resolutionNote: null, version: 1, subject: null, holds: [] });
    const result = await createHttpRiskAdapter(BASE).caseDetail('risk-case-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('evidence que não é objeto', async () => {
    reply = ok({
      ...QUEUE_ITEM, openedBy: null, assignedTo: null, resolvedBy: null, resolutionNote: null, version: 1, subject: null, holds: [],
      signals: [{ id: 's1', ruleCode: 'X', windowStart: 'a', windowEnd: 'b', observedValue: 1, thresholdApplied: 1, evidence: 'não é objeto', createdAt: 'c' }],
    });
    const result = await createHttpRiskAdapter(BASE).caseDetail('risk-case-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('corpo que não é objeto nenhum', async () => {
    reply = ok('isto não é um objeto');
    const result = await createHttpRiskAdapter(BASE).cases();
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('fila aceita nextCursor null como "não há mais"', async () => {
    reply = ok({ items: [], nextCursor: null });
    assert.deepEqual(await createHttpRiskAdapter(BASE).cases(), { ok: true, data: { items: [], nextCursor: null }, origin: 'real' });
  });
});
