/**
 * Categorias (G6): o mock do painel (`createMockCategoryAdapter`) e o validador de resposta
 * (`parseCategoryListResponse`/`parseCategoryResponse`). Regras: leitura `dono`/`operacao`; escrita de
 * `isEnabled`/`grantLegalClearance` só `dono`; liga recusa sem liberação jurídica (D-08/D-09); liberação
 * já concedida é imutável; concorrência otimista.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockCategoryAdapter } from '../src/api/category';
import { parseCategoryListResponse, parseCategoryResponse } from '../src/api/categoryResponses';
import type { AdminRole } from '../src/api/types';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const STEP_UP = { password: 'qualquer-coisa', code: '123456' };

function mock(initialRole: AdminRole | null = 'operacao') {
  let role = initialRole;
  const port = createMockCategoryAdapter({ role: () => role, now: () => NOW });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('leitura', () => {
  for (const role of ['suporte', 'financeiro', 'revisor_documentos', null] as const) {
    test(`${role ?? 'sem sessão'}: 403`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.list(), { ok: false, error: { kind: 'forbidden' } });
    });
  }

  test('dono e operacao leem as cinco categorias seedadas, em ordem de sortOrder', async () => {
    for (const role of ['dono', 'operacao'] as const) {
      const { port } = mock(role);
      const items = ok(await port.list());
      assert.deepEqual(items.map((i) => i.slug), ['vuumbora', 'conforto', 'motorista_mulher', 'pet', 'entrega']);
    }
  });
});

describe('escrita de texto/ordem: dono e operacao', () => {
  for (const role of ['dono', 'operacao'] as const) {
    test(`${role} pode trocar nome/descrição/ordem`, async () => {
      const { port } = mock(role);
      const [vuumbora] = ok(await port.list());
      const saved = ok(await port.save('vuumbora', { name: 'VuumBora Standard', expectedConfigVersion: vuumbora!.configVersion }));
      assert.equal(saved.name, 'VuumBora Standard');
    });
  }
});

describe('ligar/desligar e liberação jurídica: só dono', () => {
  test('operacao não pode desligar (403), mesmo sendo o mesmo papel que lê', async () => {
    const { port } = mock('operacao');
    const [vuumbora] = ok(await port.list());
    const result = await port.save('vuumbora', { isEnabled: false, expectedConfigVersion: vuumbora!.configVersion });
    assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
  });

  test('dono desliga sem precisar de stepUp', async () => {
    const { port } = mock('dono');
    const [vuumbora] = ok(await port.list());
    const saved = ok(await port.save('vuumbora', { isEnabled: false, expectedConfigVersion: vuumbora!.configVersion }));
    assert.equal(saved.isEnabled, false);
  });

  test('ligar categoria sujeita a D-08/D-09 sem liberação: 409 legal_clearance_pending', async () => {
    const { port } = mock('dono');
    const items = ok(await port.list());
    const pet = items.find((i) => i.slug === 'pet')!;
    assert.equal(pet.legalClearanceRequired, true);
    assert.equal(pet.legalClearedAt, null);
    const result = await port.save('pet', { isEnabled: true, expectedConfigVersion: pet.configVersion, stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'legal_clearance_pending' } });
  });

  test('conceder liberação e então ligar funciona; conceder de novo é imutável', async () => {
    const { port } = mock('dono');
    const items = ok(await port.list());
    const pet = items.find((i) => i.slug === 'pet')!;
    const granted = ok(await port.save('pet', { grantLegalClearance: true, expectedConfigVersion: pet.configVersion, stepUp: STEP_UP }));
    assert.ok(granted.legalClearedAt);

    const enabled = ok(await port.save('pet', { isEnabled: true, expectedConfigVersion: granted.configVersion, stepUp: STEP_UP }));
    assert.equal(enabled.isEnabled, true);

    const regrant = await port.save('pet', { grantLegalClearance: true, expectedConfigVersion: enabled.configVersion, stepUp: STEP_UP });
    assert.deepEqual(regrant, { ok: false, error: { kind: 'conflict', reason: 'legal_clearance_immutable' } });
  });
});

describe('concorrência otimista', () => {
  test('expectedConfigVersion desatualizado: 409 config_conflict', async () => {
    const { port } = mock('dono');
    const result = await port.save('vuumbora', { sortOrder: 5, expectedConfigVersion: '999999' });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
  });
});

describe('categoria inexistente', () => {
  test('not_found', async () => {
    const { port } = mock('dono');
    const result = await port.save('voadora', { sortOrder: 1 });
    assert.deepEqual(result, { ok: false, error: { kind: 'not_found' } });
  });
});

describe('validador: falha fechada', () => {
  test('a lista do mock passa pelo validador', async () => {
    const { port } = mock('dono');
    const items = ok(await port.list());
    const parsed = parseCategoryListResponse(items);
    assert.equal(parsed.ok, true);
  });

  test('resposta não-lista é rejeitada', () => {
    assert.equal(parseCategoryListResponse({ items: [] }).ok, false);
  });

  test('kind desconhecido é rejeitado', () => {
    const parsed = parseCategoryResponse({
      slug: 'x', name: 'X', description: 'Y', seats: 4, kind: 'turbo', carriesPassenger: true, isEnabled: true,
      sortOrder: 1, legalClearanceRequired: false, legalClearedAt: null, legalClearedBy: null, updatedAt: '2026-01-01T00:00:00Z', configVersion: '1',
    });
    assert.equal(parsed.ok, false);
  });
});
