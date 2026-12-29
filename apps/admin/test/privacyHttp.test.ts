/**
 * Adaptador http da fila LGPD (L0) contra um `fetch` falso: rota, método, cabeçalhos (CSRF só em
 * mutação), corpo, e a tradução de erro — mesmo molde de `documentReviewHttp.test.ts`.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createHttpPrivacyAdapter } from '../src/api/privacy';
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

describe('rotas, métodos e cabeçalhos', () => {
  test('fila: GET com filtros na query, sem CSRF', async () => {
    reply = ok({ items: [], nextCursor: null });
    const port = createHttpPrivacyAdapter(BASE);
    const result = await port.queue({ status: 'received', type: 'access', due: 'soon', cursor: 'c1', limit: 10 });
    assert.equal(result.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/privacy/requests?status=received&type=access&due=soon&cursor=c1&limit=10`);
    assert.equal(calls[0]?.credentials, 'include');
    assert.equal(calls[0]?.headers['X-CSRF-Token'], undefined);
  });

  test('registrar: POST com CSRF, só os campos presentes no corpo', async () => {
    reply = ok({
      id: 'p1', protocol: 'LGPD-2026-000001', type: 'access', channel: 'email', subjectKind: 'unidentified',
      identityStatus: 'pending', identityMethod: null,
      status: 'received', receivedAt: '2026-12-01T00:00:00.000Z', dueAt: '2026-12-16T00:00:00.000Z',
      deadlineDaysApplied: 15, dueStatus: 'on_time', riskCaseId: null, version: 1, createdAt: '2026-12-04T12:00:00.000Z',
    });
    const port = createHttpPrivacyAdapter(BASE);
    await port.create({ type: 'access', requesterEmail: 'titular@example.com', receivedAt: '2026-12-01' });
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/privacy/requests`);
    assert.deepEqual(calls[0]?.body, { type: 'access', requesterEmail: 'titular@example.com', receivedAt: '2026-12-01' });
    assert.equal(calls[0]?.headers['X-CSRF-Token'], 'csrf-de-teste');

    await port.create({ type: 'deletion', requesterEmail: 'outro@example.com', description: 'nota', receivedAt: '2026-12-02' });
    assert.deepEqual(calls[1]?.body, { type: 'deletion', requesterEmail: 'outro@example.com', description: 'nota', receivedAt: '2026-12-02' });
  });

  test('detalhe: GET por id codificado na rota', async () => {
    reply = ok({
      id: 'p/1', protocol: 'LGPD-2026-000002', type: 'deletion', channel: 'email', subjectKind: 'unidentified',
      identityStatus: 'pending', identityMethod: null,
      status: 'received', receivedAt: '2026-12-01T00:00:00.000Z', dueAt: '2026-12-16T00:00:00.000Z',
      deadlineDaysApplied: 15, dueStatus: 'on_time', riskCaseId: null, version: 1, createdAt: '2026-12-04T12:00:00.000Z',
      requesterEmail: 'titular@example.com', description: null, events: [],
    });
    const port = createHttpPrivacyAdapter(BASE);
    const result = await port.request('p/1');
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/privacy/requests/p%2F1`);
  });
});

describe('erros do servidor ({ code, message }, sem fields)', () => {
  const cases: ReadonlyArray<readonly [string, number, string, unknown]> = [
    ['401 sessão expirada', 401, 'unauthorized', { kind: 'unauthorized' }],
    ['403 forbidden (papel)', 403, 'forbidden', { kind: 'forbidden' }],
    ['403 csrf', 403, 'csrf_token_invalid', { kind: 'csrf_invalid' }],
    ['404 não encontrado', 404, 'not_found', { kind: 'not_found' }],
    ['409 genérico (não documentado para esta porta, fallback)', 409, 'algo_inesperado', { kind: 'conflict', reason: 'algo_inesperado' }],
    ['422 fora do prazo → campo receivedAt', 422, 'received_at_out_of_range', { kind: 'validation', fields: { receivedAt: 'msg do servidor' } }],
    ['400 cursor inválido → campo cursor', 400, 'invalid_cursor', { kind: 'validation', fields: { cursor: 'msg do servidor' } }],
    ['400 invalid_body (sem campo mapeado)', 400, 'invalid_body', { kind: 'unknown', message: 'msg do servidor' }],
    ['503', 503, 'unavailable', { kind: 'unavailable', retryable: true }],
  ];
  for (const [name, status, code, expected] of cases) {
    test(`${name} (queue)`, async () => {
      reply = err(status, code);
      const result = await createHttpPrivacyAdapter(BASE).queue();
      assert.deepEqual(result, { ok: false, error: expected });
    });
  }

  test('422 fora do prazo na CRIAÇÃO → mesmo campo receivedAt', async () => {
    reply = err(422, 'received_at_out_of_range');
    const result = await createHttpPrivacyAdapter(BASE).create({ type: 'access', requesterEmail: 'a@b.invalid', receivedAt: '2026-12-01' });
    assert.deepEqual(result, { ok: false, error: { kind: 'validation', fields: { receivedAt: 'msg do servidor' } } });
  });

  test('404 no detalhe', async () => {
    reply = err(404, 'not_found');
    const result = await createHttpPrivacyAdapter(BASE).request('inexistente');
    assert.deepEqual(result, { ok: false, error: { kind: 'not_found' } });
  });

  test('rede caída → network', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('failed to fetch');
    }) as typeof fetch;
    assert.deepEqual(await createHttpPrivacyAdapter(BASE).queue(), { ok: false, error: { kind: 'network', retryable: true } });
  });
});

describe('resposta malformada → contract_mismatch, falha fechada', () => {
  test('fila sem "items" (não é lista)', async () => {
    reply = ok({ nextCursor: null });
    const result = await createHttpPrivacyAdapter(BASE).queue();
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('item da fila com status fora do catálogo', async () => {
    reply = ok({
      items: [{
        id: 'p1', protocol: 'LGPD-2026-000001', type: 'access', channel: 'email', subjectKind: 'unidentified',
        status: 'estado_inventado', receivedAt: 'a', dueAt: 'b', deadlineDaysApplied: 15, dueStatus: 'on_time', riskCaseId: null, createdAt: 'c',
      }],
      nextCursor: null,
    });
    const result = await createHttpPrivacyAdapter(BASE).queue();
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('detalhe sem "events" (não é lista)', async () => {
    reply = ok({
      id: 'p1', protocol: 'LGPD-2026-000001', type: 'access', channel: 'email', subjectKind: 'unidentified',
      status: 'received', receivedAt: 'a', dueAt: 'b', deadlineDaysApplied: 15, dueStatus: 'on_time', riskCaseId: null, createdAt: 'c',
      requesterEmail: 'a@b.invalid', description: null,
    });
    const result = await createHttpPrivacyAdapter(BASE).request('p1');
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('corpo que não é objeto nenhum', async () => {
    reply = ok('isto não é um objeto');
    const result = await createHttpPrivacyAdapter(BASE).queue();
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });

  test('fila aceita nextCursor null como "não há mais"', async () => {
    reply = ok({ items: [], nextCursor: null });
    assert.deepEqual(await createHttpPrivacyAdapter(BASE).queue(), { ok: true, data: { items: [], nextCursor: null }, origin: 'real' });
  });
});

describe('ligar ao caso do antifraude (linkRiskCase, fase L7)', () => {
  const CASE_ID = '3f0c1d2e-0000-4000-8000-00000000000a';
  const DETAIL = {
    id: 'r1', protocol: 'LGPD-2026-000001', type: 'automated_review', channel: 'email', subjectKind: 'account', identityStatus: 'pending', identityMethod: null,
    status: 'received', receivedAt: '2026-12-01T00:00:00.000Z', dueAt: '2026-12-16T00:00:00.000Z', deadlineDaysApplied: 15, dueStatus: 'on_time',
    riskCaseId: CASE_ID, version: 3, createdAt: '2026-12-04T12:00:00.000Z', requesterEmail: 'titular@example.com', description: null, events: [],
  };

  test('POST com CSRF, caminho e corpo exatos; espaços colados junto do código são aparados', async () => {
    reply = ok(DETAIL);
    const result = await createHttpPrivacyAdapter(BASE).linkRiskCase('r1', { riskCaseId: `  ${CASE_ID} `, expectedVersion: 2 });
    assert.equal(result.ok, true);
    assert.equal(calls[0]?.url, `${BASE}/v1/admin/privacy/requests/r1/risk-case`);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.headers['X-CSRF-Token'], 'csrf-de-teste');
    assert.deepEqual(calls[0]?.body, { riskCaseId: CASE_ID, expectedVersion: 2 });
  });

  test('código curto (o da lista) nem sai do painel: vira erro no campo', async () => {
    const result = await createHttpPrivacyAdapter(BASE).linkRiskCase('r1', { riskCaseId: '3f0c1d2e', expectedVersion: 2 });
    assert.equal(calls.length, 0);
    assert.equal(!result.ok && result.error.kind, 'validation');
  });

  test('404 do CASO não se confunde com 404 do pedido; 409 leva o motivo', async () => {
    const port = createHttpPrivacyAdapter(BASE);
    const input = { riskCaseId: CASE_ID, expectedVersion: 2 };
    reply = err(404, 'risk_case_not_found');
    assert.deepEqual(await port.linkRiskCase('r1', input), { ok: false, error: { kind: 'privacy_risk_case_not_found' } });
    reply = err(404, 'not_found');
    assert.deepEqual(await port.linkRiskCase('r1', input), { ok: false, error: { kind: 'not_found' } });
    reply = err(409, 'subject_mismatch');
    assert.deepEqual(await port.linkRiskCase('r1', input), { ok: false, error: { kind: 'conflict', reason: 'subject_mismatch' } });
  });

  test('resposta sem riskCaseId falha fechada (contract_mismatch)', async () => {
    const { riskCaseId: _omitted, ...withoutCase } = DETAIL;
    reply = ok(withoutCase);
    const result = await createHttpPrivacyAdapter(BASE).linkRiskCase('r1', { riskCaseId: CASE_ID, expectedVersion: 2 });
    assert.equal(!result.ok && result.error.kind, 'contract_mismatch');
  });
});
