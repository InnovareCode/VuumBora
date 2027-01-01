/**
 * Quadro `ops.sos` (§8/C15): o mock do painel (`createMockSafetyAlertAdapter`) e o validador de
 * resposta (`parseSafetyAlertListResponse`). Regras: 403 por papel antes de tudo, mais recente
 * primeiro, cursor opaco (inválido → erro, nunca página vazia disfarçada de "não há mais"), falha
 * fechada no formato da resposta.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockSafetyAlertAdapter } from '../src/api/safetyAlertMock';
import { parseSafetyAlertListResponse } from '../src/api/safetyAlertResponses';
import type { AdminRole } from '../src/api/types';

const NOW = Date.parse('2026-12-03T12:00:00Z');

function mock(initialRole: AdminRole | null = 'operacao') {
  let role = initialRole;
  const port = createMockSafetyAlertAdapter({ role: () => role, now: () => NOW });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('papéis', () => {
  for (const role of ['suporte', 'financeiro', 'revisor_documentos', null] as const) {
    test(`${role ?? 'sem sessão'}: 403`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.list(), { ok: false, error: { kind: 'forbidden' } });
    });
  }

  test('dono e operacao têm acesso', async () => {
    for (const role of ['dono', 'operacao'] as const) {
      const { port } = mock(role);
      assert.equal((await port.list()).ok, true);
    }
  });
});

describe('lista', () => {
  test('semente: mais recente primeiro', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    assert.ok(page.items.length > 0);
    const createdAtMs = page.items.map((item) => Date.parse(item.createdAt));
    assert.deepEqual(createdAtMs, [...createdAtMs].sort((a, b) => b - a));
  });

  test('item sem ponto vem sem o campo "point" (não null, não objeto vazio)', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const withoutPoint = page.items.find((item) => !('point' in item));
    assert.ok(withoutPoint, 'a semente devia ter pelo menos um alerta sem localização');
  });

  test('semente: tem SOS e driver_mismatch', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    assert.ok(page.items.some((item) => item.kind === 'sos'));
    assert.ok(page.items.some((item) => item.kind === 'driver_mismatch'));
  });

  test('a saída do mock passa pelo validador de resposta', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const parsed = parseSafetyAlertListResponse(page);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);
    if (parsed.ok) assert.deepEqual(parsed.value, page);
  });

  test('cursor inválido → erro, nunca página vazia', async () => {
    const { port } = mock();
    const result = await port.list({ cursor: 'nao-existe' });
    assert.equal(result.ok, false);
  });

  test('paginação por cursor: limit=1 cobre a semente inteira sem repetir nem pular', async () => {
    const { port } = mock();
    const all = ok(await port.list());
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 20; guard += 1) {
      // `exactOptionalPropertyTypes`: `cursor?: string` NÃO aceita `undefined` explícito, então a
      // primeira página vai sem a chave em vez de ir com a chave valendo undefined.
      const page = ok(await port.list(cursor === undefined ? { limit: 1 } : { limit: 1, cursor }));
      seen.push(...page.items.map((item) => item.alertId));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    assert.deepEqual(seen, all.items.map((item) => item.alertId));
  });

  test('última página não traz nextCursor', async () => {
    const { port } = mock();
    const all = ok(await port.list());
    const page = ok(await port.list({ limit: all.items.length }));
    assert.equal(page.nextCursor, undefined);
  });
});

describe('validador: falha fechada', () => {
  test('resposta não objeto é rejeitada', () => {
    assert.equal(parseSafetyAlertListResponse('nada').ok, false);
    assert.equal(parseSafetyAlertListResponse(null).ok, false);
  });

  test('"items" ausente ou não lista é rejeitado', () => {
    assert.equal(parseSafetyAlertListResponse({}).ok, false);
    assert.equal(parseSafetyAlertListResponse({ items: 'nao-e-lista' }).ok, false);
  });

  test('item sem alertId é rejeitado', () => {
    const parsed = parseSafetyAlertListResponse({
      items: [{ tripId: 't1', raisedByRole: 'passenger', raisedById: 'a1', createdAt: new Date(NOW).toISOString() }],
    });
    assert.equal(parsed.ok, false);
  });

  test('raisedByRole desconhecido é rejeitado', () => {
    const parsed = parseSafetyAlertListResponse({
      items: [{ alertId: 's1', tripId: 't1', kind: 'sos', raisedByRole: 'robot', raisedById: 'a1', createdAt: new Date(NOW).toISOString() }],
    });
    assert.equal(parsed.ok, false);
  });

  test('kind desconhecido (nem "sos" nem "driver_mismatch") é rejeitado', () => {
    const parsed = parseSafetyAlertListResponse({
      items: [{ alertId: 's1', tripId: 't1', kind: 'outro', raisedByRole: 'passenger', raisedById: 'a1', createdAt: new Date(NOW).toISOString() }],
    });
    assert.equal(parsed.ok, false);
  });

  test('"point" com latitude não numérica é rejeitado', () => {
    const parsed = parseSafetyAlertListResponse({
      items: [
        {
          alertId: 's1',
          tripId: 't1',
          raisedByRole: 'driver',
          raisedById: 'a1',
          point: { latitude: 'nao-e-numero', longitude: -35 },
          createdAt: new Date(NOW).toISOString(),
        },
      ],
    });
    assert.equal(parsed.ok, false);
  });

  test('nextCursor inválido (número) é rejeitado', () => {
    const parsed = parseSafetyAlertListResponse({ items: [], nextCursor: 123 });
    assert.equal(parsed.ok, false);
  });
});
