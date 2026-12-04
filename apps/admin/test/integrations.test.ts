/**
 * Mapa (Mapbox, G3) e armazenamento de documentos (G4): o mock do painel (`createMockIntegrationsAdapter`)
 * e o adaptador http contra um `fetch` falso — cobre papel (só `dono`), concorrência otimista, step-up
 * ausente, o 422 `geo_cache_locked` (licença do Mapbox) e a tradução do resultado do teste de conexão
 * (`settings_not_configured`/`settings_test_failed`).
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createHttpIntegrationsAdapter, createMockIntegrationsAdapter } from '../src/api/integrations';
import type { AdminRole } from '../src/api/types';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const STEP_UP = { password: 'qualquer-coisa', code: '123456' };

function mock(initialRole: AdminRole | null = 'dono') {
  let role = initialRole;
  const port = createMockIntegrationsAdapter({ role: () => role, now: () => NOW });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('getAll: seção ausente é "sem permissão", nunca erro', () => {
  for (const role of ['suporte', 'financeiro', 'revisor_documentos', 'operacao', null] as const) {
    test(`${role ?? 'sem sessão'}: geo e documentStorage ausentes, sem erro`, async () => {
      const { port } = mock(role);
      const result = await port.getAll();
      assert.deepEqual(result, { ok: true, data: {}, origin: 'mock' });
    });
  }

  test('dono: as duas seções vêm preenchidas', async () => {
    const { port } = mock('dono');
    const data = ok(await port.getAll());
    assert.ok(data.geo);
    assert.ok(data.documentStorage);
    assert.equal(data.geo!.serverToken, 'missing');
    assert.equal(data.geo!.cacheTtlSeconds, 0);
    assert.equal(data.documentStorage!.secretAccessKey, 'missing');
  });
});

describe('saveGeo: papel, step-up, concorrência', () => {
  test('operacao: 403, mesmo sem tocar em campo sensível', async () => {
    const { port } = mock('operacao');
    const result = await port.saveGeo({ timeoutMs: 5000, expectedConfigVersion: '1' });
    assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
  });

  test('trocar o token sem stepUp: recusado', async () => {
    const { port } = mock('dono');
    const result = await port.saveGeo({ serverToken: 'pk.abc.def', expectedConfigVersion: '1' });
    assert.equal(result.ok, false);
  });

  test('trocar o token com stepUp: salva e o selo passa a "set"', async () => {
    const { port } = mock('dono');
    const saved = ok(await port.saveGeo({ serverToken: 'pk.abc.def', expectedConfigVersion: '1', stepUp: STEP_UP }));
    assert.equal(saved.serverToken, 'set');
    assert.equal(saved.configVersion, '2');
  });

  test('campo sem segredo (timeoutMs): salva sem stepUp', async () => {
    const { port } = mock('dono');
    const saved = ok(await port.saveGeo({ timeoutMs: 6000, expectedConfigVersion: '1' }));
    assert.equal(saved.timeoutMs, 6000);
  });

  test('expectedConfigVersion desatualizado: 409 config_conflict', async () => {
    const { port } = mock('dono');
    const result = await port.saveGeo({ timeoutMs: 6000, expectedConfigVersion: '999' });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
  });
});

describe('saveDocumentStorage: papel, step-up sempre', () => {
  test('operacao: 403', async () => {
    const { port } = mock('operacao');
    const result = await port.saveDocumentStorage({ region: 'br-se1', expectedConfigVersion: '1', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
  });

  test('dono sem stepUp: recusado mesmo trocando só a região', async () => {
    const { port } = mock('dono');
    // @ts-expect-error — propositalmente sem stepUp (o tipo exige, mas o mock defende também em runtime).
    const result = await port.saveDocumentStorage({ region: 'br-se1', expectedConfigVersion: '1' });
    assert.equal(result.ok, false);
  });

  test('dono com stepUp: salva e a chave secreta passa a "set"', async () => {
    const { port } = mock('dono');
    const saved = ok(
      await port.saveDocumentStorage({ bucket: 'vuumbora-docs', secretAccessKey: 'segredo', expectedConfigVersion: '1', stepUp: STEP_UP }),
    );
    assert.equal(saved.bucket, 'vuumbora-docs');
    assert.equal(saved.secretAccessKey, 'set');
  });

  test('expectedConfigVersion desatualizado: 409 config_conflict', async () => {
    const { port } = mock('dono');
    const result = await port.saveDocumentStorage({ region: 'br-se1', expectedConfigVersion: '999', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
  });
});

describe('teste de conexão: honesto em modo mock (nunca finge "ok")', () => {
  test('testGeo: aviso claro, não um reachable fictício', async () => {
    const { port } = mock('dono');
    const result = await port.testGeo();
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.kind, 'unknown');
  });

  test('testDocumentStorage: operacao não pode nem tentar', async () => {
    const { port } = mock('operacao');
    assert.deepEqual(await port.testDocumentStorage(), { ok: false, error: { kind: 'forbidden' } });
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
  test('GET /settings com geo ausente: a visão agregada aceita a seção faltando', async () => {
    reply = () => ({ status: 200, body: { ok: true, data: { documentStorage: { endpoint: null, region: null, bucket: null, accessKeyId: null, secretAccessKey: 'missing', forcePathStyle: false, seededFromEnvAt: null, updatedAt: '2026-01-01T00:00:00Z', updatedBy: null, configVersion: '1' } } } });
    const port = createHttpIntegrationsAdapter(BASE);
    const data = ok(await port.getAll());
    assert.equal(data.geo, undefined);
    assert.ok(data.documentStorage);
  });

  test('POST /settings/geo → 422 geo_cache_locked: a licença do Mapbox, não um erro genérico', async () => {
    reply = () => ({ status: 422, body: { ok: false, error: { code: 'geo_cache_locked', message: 'travado' } } });
    const port = createHttpIntegrationsAdapter(BASE);
    const result = await port.saveGeo({ expectedConfigVersion: '1' });
    assert.deepEqual(result, { ok: false, error: { kind: 'geo_cache_locked' } });
  });

  test('POST /settings/geo/test → 409 geo_not_configured: nomeia o campo que falta, nunca o valor', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'geo_not_configured', message: 'Configure antes', missing: ['serverToken'] } } });
    const port = createHttpIntegrationsAdapter(BASE);
    const result = await port.testGeo();
    assert.deepEqual(result, { ok: false, error: { kind: 'settings_not_configured', scope: 'geo', missing: ['serverToken'] } });
  });

  test('POST /settings/geo/test → 422 geo_token_invalid: falha de CREDENCIAL', async () => {
    reply = () => ({ status: 422, body: { ok: false, error: { code: 'geo_token_invalid', message: 'recusado', details: { reason: 'invalid_token', status: 401 } } } });
    const port = createHttpIntegrationsAdapter(BASE);
    const result = await port.testGeo();
    assert.deepEqual(result, { ok: false, error: { kind: 'settings_test_failed', scope: 'geo', credential: true, reason: 'invalid_token' } });
  });

  test('POST /settings/geo/test → 502 geo_connection_failed: falha de REDE, não credencial', async () => {
    reply = () => ({ status: 502, body: { ok: false, error: { code: 'geo_connection_failed', message: 'falhou', details: { reason: 'timeout' } } } });
    const port = createHttpIntegrationsAdapter(BASE);
    const result = await port.testGeo();
    assert.deepEqual(result, { ok: false, error: { kind: 'settings_test_failed', scope: 'geo', credential: false, reason: 'timeout' } });
  });

  test('POST /settings/document-storage/test → 409 document_storage_not_configured', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'document_storage_not_configured', message: 'Configure antes', missing: ['bucket', 'secretAccessKey'] } } });
    const port = createHttpIntegrationsAdapter(BASE);
    const result = await port.testDocumentStorage();
    assert.deepEqual(result, { ok: false, error: { kind: 'settings_not_configured', scope: 'document_storage', missing: ['bucket', 'secretAccessKey'] } });
  });

  test('POST /settings/document-storage/test → 422 document_storage_access_denied', async () => {
    reply = () => ({ status: 422, body: { ok: false, error: { code: 'document_storage_access_denied', message: 'recusado', details: { reason: 'access_denied', status: 403 } } } });
    const port = createHttpIntegrationsAdapter(BASE);
    const result = await port.testDocumentStorage();
    assert.deepEqual(result, { ok: false, error: { kind: 'settings_test_failed', scope: 'document_storage', credential: true, reason: 'access_denied' } });
  });

  test('POST .../test → 429: limite por hora, com o tempo de espera', async () => {
    reply = () => ({ status: 429, body: { ok: false, error: { code: 'test_rate_limited', message: 'limite', retryAfterSeconds: 120 } } });
    const port = createHttpIntegrationsAdapter(BASE);
    const result = await port.testGeo();
    assert.deepEqual(result, { ok: false, error: { kind: 'rate_limited', retryAfterSeconds: 120 } });
  });

  test('POST /settings/document-storage → 409 config_conflict', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'config_conflict', message: 'conflito' } } });
    const port = createHttpIntegrationsAdapter(BASE);
    const result = await port.saveDocumentStorage({ region: 'br-se1', expectedConfigVersion: '1', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
  });
});
