/**
 * `createMockPlatformFee` (F4): só o `dono`, versão nunca editada (a nova fecha a anterior), e
 * `createFeeTable` sempre exige `stepUp` — mesma régua da tarifa (G5, decisão 7), PG-50/PG-51 do Órion
 * e a paridade pedida pelo Atlas em 04/12 (o mock não pode aceitar publicação sem step-up).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockPlatformFee } from '../src/admin/platform-fee-mock-adapter';
import type { PlatformFeeDraft } from '../src/admin/types';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const STEP_UP = { password: 'senha-correta', code: '123456' };
const DRAFT: PlatformFeeDraft = {
  note: 'proposta',
  rates: [{ categorySlug: 'vuumbora', commissionBp: 2000, cancellationFeeCents: 500 }],
  stepUp: STEP_UP,
};

function expectError(result: { ok: boolean; error?: { kind: string; code?: string } }, kind: string, code: string): void {
  assert.equal(result.ok, false, `esperava ${code}`);
  assert.equal(result.error?.kind, kind);
  assert.equal(result.error?.code, code);
}

describe('papel', () => {
  for (const role of ['revisor_documentos', 'operacao', 'financeiro', 'suporte'] as const) {
    test(`${role}: 403 forbidden em todas as rotas de comissão`, async () => {
      const { port } = createMockPlatformFee({ role });
      const calls = [port.feeTables(), port.createFeeTable(DRAFT, 'k')];
      for (const result of await Promise.all(calls)) expectError(result, 'forbidden', 'forbidden');
    });
  }
});

describe('step-up', () => {
  test('sem stepUp: 400 invalid_body, nada é criado', async () => {
    const { port } = createMockPlatformFee({ role: 'dono' });
    const noStepUp: PlatformFeeDraft = { rates: DRAFT.rates };
    expectError(await port.createFeeTable(noStepUp, 'k1'), 'validation', 'invalid_body');
    const after = await port.feeTables();
    assert.ok(after.ok);
    assert.equal(after.data.items.length, 0, 'mock nasce vazio e continua vazio sem step-up');
  });

  test('senha ou código vazios: 400 invalid_body', async () => {
    const { port } = createMockPlatformFee({ role: 'dono' });
    expectError(await port.createFeeTable({ ...DRAFT, stepUp: { password: '', code: '123456' } }, 'k1'), 'validation', 'invalid_body');
    expectError(await port.createFeeTable({ ...DRAFT, stepUp: { password: 'senha-correta', code: '' } }, 'k2'), 'validation', 'invalid_body');
  });

  test('com stepUp: publica normalmente', async () => {
    const { port } = createMockPlatformFee({ role: 'dono', clock: () => NOW });
    const created = await port.createFeeTable(DRAFT, 'k1');
    assert.ok(created.ok);
    assert.equal(created.data.validFrom, new Date(NOW).toISOString());
  });
});

describe('versões', () => {
  test('criar fecha a vigente e nunca edita as anteriores; lista mais recente primeiro; nasce vazio', async () => {
    const { port } = createMockPlatformFee({ role: 'dono', clock: () => NOW });
    const before = await port.feeTables();
    assert.ok(before.ok);
    assert.equal(before.data.items.length, 0, 'sem semente: faixa e taxa ainda não decididas pelo dono');

    const created = await port.createFeeTable(DRAFT, 'k1');
    assert.ok(created.ok);
    const createdAgain = await port.createFeeTable({ ...DRAFT, rates: [{ categorySlug: 'vuumbora', commissionBp: 2500, cancellationFeeCents: 800 }] }, 'k2');
    assert.ok(createdAgain.ok);

    const after = await port.feeTables();
    assert.ok(after.ok);
    assert.deepEqual(after.data.items.map((version) => version.feeVersionId), [createdAgain.data.feeVersionId, created.data.feeVersionId]);
    assert.equal(after.data.items[1]?.validTo, new Date(NOW).toISOString());
    assert.deepEqual(after.data.items[1]?.rates, created.data.rates, 'taxas da versão antiga intactas');
  });

  test('idempotência: mesma chave e corpo = mesma versão; corpo diferente = 409', async () => {
    const { port } = createMockPlatformFee({ role: 'dono' });
    const first = await port.createFeeTable(DRAFT, 'k1');
    const again = await port.createFeeTable(DRAFT, 'k1');
    assert.ok(first.ok && again.ok);
    assert.equal(again.data.feeVersionId, first.data.feeVersionId);
    expectError(await port.createFeeTable({ ...DRAFT, note: 'outro' }, 'k1'), 'conflict', 'idempotency_key_reused');
  });

  test('400 invalid_body: categoria repetida, valor negativo ou fracionado, sem categorias', async () => {
    const { port } = createMockPlatformFee({ role: 'dono' });
    const rates = DRAFT.rates[0];
    assert.ok(rates);
    const bad: PlatformFeeDraft[] = [
      { ...DRAFT, rates: [rates, rates] },
      { ...DRAFT, rates: [{ ...rates, commissionBp: -1 }] },
      { ...DRAFT, rates: [{ ...rates, cancellationFeeCents: 1.5 }] },
      { ...DRAFT, rates: [] },
    ];
    for (const draft of bad) expectError(await port.createFeeTable(draft, `k-${JSON.stringify(draft)}`), 'validation', 'invalid_body');
  });

  test('cursor e 400 invalid_cursor', async () => {
    const { port } = createMockPlatformFee({ role: 'dono' });
    await port.createFeeTable(DRAFT, 'k1');
    const first = await port.feeTables({ limit: 1 });
    assert.ok(first.ok);
    assert.equal(first.data.nextCursor, undefined);
    expectError(await port.feeTables({ cursor: 'inventado' }), 'validation', 'invalid_cursor');
  });
});

describe('controle', () => {
  test('failNext força o próximo erro e depois volta ao normal', async () => {
    const { port, control } = createMockPlatformFee({ role: 'dono' });
    control.failNext('network');
    const forced = await port.feeTables();
    assert.equal(forced.ok, false);
    assert.equal(forced.error?.kind, 'network');
    const after = await port.feeTables();
    assert.ok(after.ok);
  });

  test('setRole troca o papel em voo', async () => {
    const { port, control } = createMockPlatformFee({ role: 'suporte' });
    expectError(await port.createFeeTable(DRAFT, 'k1'), 'forbidden', 'forbidden');
    control.setRole('dono');
    const created = await port.createFeeTable(DRAFT, 'k2');
    assert.ok(created.ok);
  });
});
