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

  test('abrir caso: POST com CSRF e Idempotency-Key, corpo com subjectAccountId/note', async () => {
    reply = ok({ id: 'risk-case-9', subjectAccountId: 'acc-9', subjectKind: 'passenger', status: 'open', priority: 'normal', openedAt: '2026-12-04T12:00:00.000Z', openedBy: 'admin-1', version: 1 });
    const port = createHttpRiskAdapter(BASE);
    const result = await port.openCase({ subjectAccountId: 'acc-9', note: 'nota com dez ou mais caracteres' }, 'idem-1');
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/risk/cases`);
    assert.deepEqual(calls[0]?.body, { subjectAccountId: 'acc-9', note: 'nota com dez ou mais caracteres' });
    assert.equal(calls[0]?.headers['X-CSRF-Token'], 'csrf-de-teste');
    assert.equal(calls[0]?.headers['Idempotency-Key'], 'idem-1');
  });

  test('assumir: POST sem corpo (objeto vazio), com CSRF e Idempotency-Key, id na rota', async () => {
    reply = ok({ id: 'risk-case-1', assignedTo: 'admin-1', version: 2 });
    const port = createHttpRiskAdapter(BASE);
    const result = await port.assignCase('risk/1', 'idem-1');
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/risk/cases/risk%2F1/assign`);
    assert.deepEqual(calls[0]?.body, {});
    assert.equal(calls[0]?.headers['X-CSRF-Token'], 'csrf-de-teste');
    assert.equal(calls[0]?.headers['Idempotency-Key'], 'idem-1');
  });

  test('liberar contenção: POST com CSRF e Idempotency-Key, corpo com note, id na rota', async () => {
    reply = ok({ id: 'risk-hold-1', caseId: 'risk-case-1', releasedAt: '2026-12-04T12:00:00.000Z', releasedBy: 'admin-1', releaseReason: 'cleared' });
    const port = createHttpRiskAdapter(BASE);
    const result = await port.releaseHold('risk-hold-1', { note: 'nota com dez ou mais caracteres' }, 'idem-1');
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/risk/holds/risk-hold-1/release`);
    assert.deepEqual(calls[0]?.body, { note: 'nota com dez ou mais caracteres' });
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

  test('abrir caso: 400 validation_failed → campo note; 404 not_found; 409 case_already_open/idempotency_key_reused', async () => {
    const port = createHttpRiskAdapter(BASE);
    const input = { subjectAccountId: 'acc-9', note: 'nota com dez ou mais caracteres' };
    reply = err(400, 'validation_failed');
    assert.deepEqual(await port.openCase(input, 'idem-1'), { ok: false, error: { kind: 'validation', fields: { note: 'msg do servidor' } } });
    reply = err(404, 'not_found');
    assert.deepEqual(await port.openCase(input, 'idem-2'), { ok: false, error: { kind: 'not_found' } });
    reply = err(409, 'case_already_open');
    assert.deepEqual(await port.openCase(input, 'idem-3'), { ok: false, error: { kind: 'conflict', reason: 'case_already_open' } });
    reply = err(409, 'idempotency_key_reused');
    assert.deepEqual(await port.openCase(input, 'idem-4'), { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } });
  });

  test('assumir: 404 not_found; 409 case_already_resolved/idempotency_key_reused', async () => {
    const port = createHttpRiskAdapter(BASE);
    reply = err(404, 'not_found');
    assert.deepEqual(await port.assignCase('risk-case-1', 'idem-1'), { ok: false, error: { kind: 'not_found' } });
    reply = err(409, 'case_already_resolved');
    assert.deepEqual(await port.assignCase('risk-case-1', 'idem-2'), { ok: false, error: { kind: 'conflict', reason: 'case_already_resolved' } });
    reply = err(409, 'idempotency_key_reused');
    assert.deepEqual(await port.assignCase('risk-case-1', 'idem-3'), { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } });
  });

  test('liberar contenção: 400 validation_failed → campo note; 404 not_found; 409 hold_already_released/idempotency_key_reused', async () => {
    const port = createHttpRiskAdapter(BASE);
    const input = { note: 'nota com dez ou mais caracteres' };
    reply = err(400, 'validation_failed');
    assert.deepEqual(await port.releaseHold('risk-hold-1', input, 'idem-1'), { ok: false, error: { kind: 'validation', fields: { note: 'msg do servidor' } } });
    reply = err(404, 'not_found');
    assert.deepEqual(await port.releaseHold('risk-hold-1', input, 'idem-2'), { ok: false, error: { kind: 'not_found' } });
    reply = err(409, 'hold_already_released');
    assert.deepEqual(await port.releaseHold('risk-hold-1', input, 'idem-3'), { ok: false, error: { kind: 'conflict', reason: 'hold_already_released' } });
    reply = err(409, 'idempotency_key_reused');
    assert.deepEqual(await port.releaseHold('risk-hold-1', input, 'idem-4'), { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } });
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

  test('abrir caso: sem "version" → contract_mismatch', async () => {
    reply = ok({ id: 'risk-case-9', subjectAccountId: 'acc-9', subjectKind: 'passenger', status: 'open', priority: 'normal', openedAt: '2026-12-04T12:00:00.000Z', openedBy: null });
    const result = await createHttpRiskAdapter(BASE).openCase({ subjectAccountId: 'acc-9', note: 'nota com dez ou mais caracteres' }, 'idem-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('assumir: assignedTo ausente → contract_mismatch', async () => {
    reply = ok({ id: 'risk-case-1', version: 2 });
    const result = await createHttpRiskAdapter(BASE).assignCase('risk-case-1', 'idem-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('liberar contenção: releaseReason diferente de "cleared" → contract_mismatch', async () => {
    reply = ok({ id: 'risk-hold-1', caseId: 'risk-case-1', releasedAt: '2026-12-04T12:00:00.000Z', releasedBy: 'admin-1', releaseReason: 'expired' });
    const result = await createHttpRiskAdapter(BASE).releaseHold('risk-hold-1', { note: 'nota com dez ou mais caracteres' }, 'idem-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });
});

const RULE = {
  code: 'VEH_PLATE_REUSED', action: 'case', enabled: false, threshold: null, windowHours: null, holdHours: null,
  configVersion: '1', updatedBy: null, updatedAt: '2026-12-04T12:00:00.000Z',
};

describe('rules/updateRule: rotas, corpo e erros', () => {
  test('rules: GET sem query', async () => {
    reply = ok([RULE]);
    const result = await createHttpRiskAdapter(BASE).rules();
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/risk/rules`);
  });

  test('updateRule: POST com CSRF, código na rota, corpo só com os campos presentes + expectedConfigVersion', async () => {
    reply = ok({ ...RULE, threshold: 5, windowHours: 2, configVersion: '2' });
    const port = createHttpRiskAdapter(BASE);
    const result = await port.updateRule('VEH_PLATE_REUSED', { threshold: 5, windowHours: 2, expectedConfigVersion: '1' });
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/risk/rules/VEH_PLATE_REUSED`);
    assert.deepEqual(calls[0]?.body, { threshold: 5, windowHours: 2, expectedConfigVersion: '1' });
    assert.equal(calls[0]?.headers['X-CSRF-Token'], 'csrf-de-teste');
  });

  test('updateRule: manda stepUp quando presente', async () => {
    reply = ok({ ...RULE, action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, configVersion: '2' });
    const port = createHttpRiskAdapter(BASE);
    await port.updateRule('VEH_PLATE_REUSED', {
      action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: '1', stepUp: { password: 'senha', code: '123456' },
    });
    assert.deepEqual(calls[0]?.body, {
      action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: '1', stepUp: { password: 'senha', code: '123456' },
    });
  });

  test('updateRule: 409 step_up_required → conflict com reason (não erro cru)', async () => {
    reply = err(409, 'step_up_required');
    const result = await createHttpRiskAdapter(BASE).updateRule('VEH_PLATE_REUSED', { action: 'hold', enabled: true, expectedConfigVersion: '1' });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'step_up_required' } });
  });

  test('updateRule: 409 config_conflict / enabled_requires_config / hold_requires_duration → conflict com reason', async () => {
    const port = createHttpRiskAdapter(BASE);
    reply = err(409, 'config_conflict');
    assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { threshold: 5, expectedConfigVersion: '1' }), { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
    reply = err(409, 'enabled_requires_config');
    assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { enabled: true, expectedConfigVersion: '1' }), { ok: false, error: { kind: 'conflict', reason: 'enabled_requires_config' } });
    reply = err(409, 'hold_requires_duration');
    assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { action: 'hold', expectedConfigVersion: '1' }), { ok: false, error: { kind: 'conflict', reason: 'hold_requires_duration' } });
  });

  test('updateRule: 404 not_found; 400 validation_failed sem fields → unknown com a mensagem do servidor', async () => {
    const port = createHttpRiskAdapter(BASE);
    reply = err(404, 'not_found');
    assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { threshold: 5, expectedConfigVersion: '1' }), { ok: false, error: { kind: 'not_found' } });
    reply = err(400, 'validation_failed', 'Dados inválidos. Confira os parâmetros e a versão esperada.');
    assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { expectedConfigVersion: '1' }), { ok: false, error: { kind: 'unknown', message: 'Dados inválidos. Confira os parâmetros e a versão esperada.' } });
  });

  test('updateRule: senha/código errados do step-up (403/401), nunca sessão expirada', async () => {
    const port = createHttpRiskAdapter(BASE);
    reply = err(403, 'password_invalid');
    assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { expectedConfigVersion: '1', stepUp: { password: 'errada', code: '123456' } }), { ok: false, error: { kind: 'password_invalid' } });
    reply = err(401, 'invalid_second_factor');
    assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { expectedConfigVersion: '1', stepUp: { password: 'x', code: '000000' } }), { ok: false, error: { kind: 'invalid_second_factor' } });
  });

  test('rules: resposta que não é lista → contract_mismatch', async () => {
    reply = ok({ items: [] });
    assert.deepEqual(await createHttpRiskAdapter(BASE).rules(), { ok: false, error: { kind: 'contract_mismatch' } });
  });
});
