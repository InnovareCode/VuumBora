/**
 * Tarifa (G5): o mock do painel (`createMockFareAdapter`) — papel (só `dono`), publicar sempre com
 * step-up, versão nunca editada (publicar fecha a vigente), idempotência por fingerprint, validação do
 * rascunho (slug desconhecido, repetido, mínima zerada, sem categoria) e o simulador.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockFareAdapter } from '../src/api/fare';
import type { AdminRole } from '../src/api/types';
import type { CategoryFareRates, FareTableDraft } from '../src/api/fareTypes';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const STEP_UP = { password: 'senha-do-dono', code: '123456' };

const VUUMBORA: CategoryFareRates = { categorySlug: 'vuumbora', baseCents: 500, perKmCents: 200, perMinuteCents: 40, minimumFareCents: 800 };
const CONFORTO: CategoryFareRates = { categorySlug: 'conforto', baseCents: 500, perKmCents: 200, perMinuteCents: 40, minimumFareCents: 800 };
const DRAFT: FareTableDraft = { isTest: false, categories: [VUUMBORA, CONFORTO] };

function mock(initialRole: AdminRole | null = 'dono') {
  let role = initialRole;
  const port = createMockFareAdapter({ role: () => role, now: () => NOW });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('papel: só dono', () => {
  for (const role of ['operacao', 'revisor_documentos', 'financeiro', 'suporte', null] as const) {
    test(`${role ?? 'sem sessão'}: 403 forbidden em toda rota de tarifa`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.fareTables(), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.publish({ draft: DRAFT, stepUp: STEP_UP }, 'k1'), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.simulate({ versionDraft: DRAFT, routes: [{ distanceM: 1000, durationS: 60 }] }), { ok: false, error: { kind: 'forbidden' } });
    });
  }
});

describe('fareTables: semente de teste, cursor', () => {
  test('nasce com a tarifa de teste semeada (migração 0026), sem validTo (vigente)', async () => {
    const { port } = mock();
    const data = ok(await port.fareTables());
    assert.equal(data.items.length, 1);
    assert.equal(data.items[0]!.isTest, true);
    assert.equal(data.items[0]!.validTo, undefined);
  });

  test('400 em cursor inventado', async () => {
    const { port } = mock();
    const result = await port.fareTables({ cursor: 'inventado' });
    assert.equal(result.ok, false);
  });
});

describe('publish: step-up, imutabilidade, idempotência, validação', () => {
  test('sem stepUp: validação, nunca publica', async () => {
    const { port } = mock();
    const result = await port.publish({ draft: DRAFT, stepUp: { password: '', code: '' } }, 'k1');
    assert.equal(result.ok, false);
    const after = ok(await port.fareTables());
    assert.equal(after.items.length, 1, 'ainda só a semente — nada foi publicado');
  });

  test('publica, fecha a vigente (semente) e a nova aparece no topo, sem isTest', async () => {
    const { port } = mock();
    const created = ok(await port.publish({ draft: DRAFT, stepUp: STEP_UP }, 'k1'));
    assert.equal(created.isTest, false);
    assert.equal(created.validFrom, new Date(NOW).toISOString());
    assert.deepEqual(created.categories, [VUUMBORA, CONFORTO]);

    const after = ok(await port.fareTables());
    assert.equal(after.items.length, 2);
    assert.equal(after.items[0]!.fareVersionId, created.fareVersionId, 'mais recente primeiro');
    assert.equal(after.items[0]!.validTo, undefined, 'a nova é a vigente');
    assert.equal(after.items[1]!.isTest, true);
    assert.equal(after.items[1]!.validTo, new Date(NOW).toISOString(), 'a semente foi fechada no instante da publicação');
  });

  test('a versão fechada nunca muda: publicar de novo não altera a anterior (N8)', async () => {
    const { port } = mock();
    await port.publish({ draft: DRAFT, stepUp: STEP_UP }, 'k1');
    const other: FareTableDraft = { isTest: false, categories: [{ ...VUUMBORA, baseCents: 999 }, CONFORTO] };
    await port.publish({ draft: other, stepUp: STEP_UP }, 'k2');
    const after = ok(await port.fareTables());
    assert.equal(after.items.length, 3);
    assert.equal(after.items[1]!.categories[0]!.baseCents, 500, 'a versão do meio ficou intacta');
  });

  test('idempotência: mesma chave e corpo = mesma versão; corpo diferente = 409', async () => {
    const { port } = mock();
    const first = ok(await port.publish({ draft: DRAFT, stepUp: STEP_UP }, 'k1'));
    const again = ok(await port.publish({ draft: DRAFT, stepUp: STEP_UP }, 'k1'));
    assert.equal(again.fareVersionId, first.fareVersionId);
    const other: FareTableDraft = { isTest: false, categories: [{ ...VUUMBORA, baseCents: 1 }, CONFORTO] };
    const conflict = await port.publish({ draft: other, stepUp: STEP_UP }, 'k1');
    assert.deepEqual(conflict, { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } });
  });

  test('400 invalid_body: categoria repetida, slug desconhecido, mínima zerada, sem categoria, isTest true', async () => {
    const bad: FareTableDraft[] = [
      { isTest: false, categories: [VUUMBORA, VUUMBORA] },
      { isTest: false, categories: [{ ...VUUMBORA, categorySlug: 'pet' }] },
      { isTest: false, categories: [{ ...VUUMBORA, minimumFareCents: 0 }] },
      { isTest: false, categories: [] },
      { isTest: true, categories: [VUUMBORA] } as unknown as FareTableDraft,
    ];
    for (const [i, draft] of bad.entries()) {
      const { port } = mock();
      const result = await port.publish({ draft, stepUp: STEP_UP }, `k-${i}`);
      assert.equal(result.ok, false, `caso ${i} deveria falhar`);
    }
  });
});

describe('simulate', () => {
  test('preço bate com a conta simples (sem dinâmica) e o repasse soma o total', async () => {
    const { port } = mock();
    const result = ok(await port.simulate({ versionDraft: DRAFT, routes: [{ distanceM: 5000, durationS: 900 }] }));
    assert.equal(result.rows.length, 2, 'uma linha por categoria');
    const row = result.rows.find((r) => r.categorySlug === 'vuumbora');
    assert.ok(row);
    // 5 km em 15 min: R$5 + R$10 + R$6 = R$21,00 (exemplo da própria decisão 7).
    assert.equal(row.passengerPriceCents, 2100);
    assert.equal(row.driverEarningsCents.fee20 + (row.passengerPriceCents - row.driverEarningsCents.fee20), row.passengerPriceCents);
    assert.equal(row.driverEarningsCents.fee20, 2100 - Math.round(2100 * 0.2));
    assert.equal(row.driverEarningsCents.fee25, 2100 - Math.round(2100 * 0.25));
  });

  test('corrida curta cai no mínimo', async () => {
    const { port } = mock();
    const result = ok(await port.simulate({ versionDraft: DRAFT, routes: [{ distanceM: 1000, durationS: 120 }] }));
    // 1 km em 2 min: R$5 + R$2 + R$0,80 = R$7,80 -> vira o mínimo de R$8,00 (exemplo da decisão 7).
    assert.equal(result.rows[0]!.passengerPriceCents, 800);
  });

  test('400 sem rotas ou mais de 50', async () => {
    const { port } = mock();
    assert.equal((await port.simulate({ versionDraft: DRAFT, routes: [] })).ok, false);
    const route = { distanceM: 1000, durationS: 60 };
    assert.equal((await port.simulate({ versionDraft: DRAFT, routes: Array.from({ length: 51 }, () => route) })).ok, false);
  });
});
