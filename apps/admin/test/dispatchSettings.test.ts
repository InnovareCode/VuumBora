/**
 * Despacho por cidade (G5): o mock do painel (`createMockDispatchSettingsAdapter`) e o validador de
 * resposta (`parseDispatchSettingsResponse`). Regras: 403 por papel, cidade inexistente, concorrência
 * otimista (`expectedConfigVersion`/`configVersion`), patch vazio.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockDispatchSettingsAdapter } from '../src/api/dispatchSettings';
import { parseDispatchSettingsResponse } from '../src/api/dispatchSettingsResponses';
import type { AdminRole } from '../src/api/types';

const NOW = Date.parse('2026-12-03T12:00:00Z');

function mock(initialRole: AdminRole | null = 'operacao') {
  let role = initialRole;
  const port = createMockDispatchSettingsAdapter({ role: () => role, now: () => NOW });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('papéis', () => {
  for (const role of ['suporte', 'financeiro', 'revisor_documentos', null] as const) {
    test(`${role ?? 'sem sessão'}: 403 na leitura e na escrita`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.get('natal'), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.save('natal', { offerTtlSeconds: 20 }), { ok: false, error: { kind: 'forbidden' } });
    });
  }

  test('dono e operacao leem e escrevem', async () => {
    for (const role of ['dono', 'operacao'] as const) {
      const { port } = mock(role);
      const current = ok(await port.get('natal'));
      const saved = ok(await port.save('natal', { offerTtlSeconds: 22, expectedConfigVersion: current.configVersion }));
      assert.equal(saved.offerTtlSeconds, 22);
    }
  });
});

describe('cidade', () => {
  test('cidade sem configuração: not_found', async () => {
    const { port } = mock('dono');
    assert.deepEqual(await port.get('fortaleza'), { ok: false, error: { kind: 'not_found' } });
    assert.deepEqual(await port.save('fortaleza', { offerTtlSeconds: 20 }), { ok: false, error: { kind: 'not_found' } });
  });
});

describe('concorrência otimista', () => {
  test('expectedConfigVersion desatualizado: 409 config_conflict, nada é gravado', async () => {
    const { port } = mock('dono');
    const current = ok(await port.get('natal'));
    const result = await port.save('natal', { offerTtlSeconds: 99, expectedConfigVersion: '999' });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
    const after = ok(await port.get('natal'));
    assert.equal(after.offerTtlSeconds, current.offerTtlSeconds, 'não deveria ter gravado com a versão errada');
  });

  test('salvar com a versão certa avança o configVersion', async () => {
    const { port } = mock('dono');
    const before = ok(await port.get('natal'));
    const saved = ok(await port.save('natal', { candidateLimit: 12, expectedConfigVersion: before.configVersion }));
    assert.notEqual(saved.configVersion, before.configVersion);
    assert.equal(saved.candidateLimit, 12);
  });
});

describe('patch vazio', () => {
  test('nenhum campo além de expectedConfigVersion: validation', async () => {
    const { port } = mock('dono');
    const current = ok(await port.get('natal'));
    const result = await port.save('natal', { expectedConfigVersion: current.configVersion });
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.error.kind, 'validation');
  });
});

describe('validador: falha fechada', () => {
  test('a saída do mock passa pelo validador', async () => {
    const { port } = mock('dono');
    const row = ok(await port.get('natal'));
    const parsed = parseDispatchSettingsResponse(row);
    assert.equal(parsed.ok, true);
  });

  test('campo numérico ausente é rejeitado', () => {
    const parsed = parseDispatchSettingsResponse({ cityCode: 'natal', updatedAt: '2026-01-01T00:00:00Z', updatedBy: null, configVersion: '1' });
    assert.equal(parsed.ok, false);
  });

  test('configVersion não-texto é rejeitado', () => {
    const base = { cityCode: 'natal', offerTtlSeconds: 1, searchTimeoutSeconds: 1, initialRadiusKm: 1, maxRadiusKm: 1, supplyRadiusKm: 1, supplyHighMinDrivers: 1, supplyEtaRangeWidthS: 1, favoriteMaxEtaS: 1, favoriteMaxMultiple: 1, missedOffersThreshold: 1, candidateLimit: 1, quoteTtlSeconds: 1, updatedAt: '2026-01-01T00:00:00Z', updatedBy: null };
    const parsed = parseDispatchSettingsResponse({ ...base, configVersion: 1 });
    assert.equal(parsed.ok, false);
  });
});
