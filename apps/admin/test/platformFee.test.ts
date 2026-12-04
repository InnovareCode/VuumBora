/**
 * Comissão (F4): o mock do painel (`createMockPlatformFeeAdapter`) — papel (só `dono`), publicar
 * sempre com step-up, versão nunca editada (publicar fecha a vigente), idempotência por fingerprint,
 * validação do rascunho (slug desconhecido, repetido, fora do teto, sem categoria) e a lista NASCE
 * VAZIA (diferente da tarifa, que semeia uma versão de teste — aqui não há número decidido para semear).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockPlatformFeeAdapter } from '../src/api/platformFee';
import type { AdminRole } from '../src/api/types';
import type { PlatformFeeDraft, PlatformFeeRates } from '../src/api/platformFeeTypes';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const STEP_UP = { password: 'senha-do-dono', code: '123456' };

const VUUMBORA: PlatformFeeRates = { categorySlug: 'vuumbora', commissionBp: 2000, cancellationFeeCents: 500 };
const CONFORTO: PlatformFeeRates = { categorySlug: 'conforto', commissionBp: 2500, cancellationFeeCents: 500 };
const DRAFT: Omit<PlatformFeeDraft, 'stepUp'> = { rates: [VUUMBORA, CONFORTO] };

function mock(initialRole: AdminRole | null = 'dono') {
  let role = initialRole;
  const port = createMockPlatformFeeAdapter({ role: () => role, now: () => NOW });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('papel: só dono', () => {
  for (const role of ['operacao', 'revisor_documentos', 'financeiro', 'suporte', null] as const) {
    test(`${role ?? 'sem sessão'}: 403 forbidden em toda rota de comissão`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.platformFees(), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.publish({ ...DRAFT, stepUp: STEP_UP }, 'k1'), { ok: false, error: { kind: 'forbidden' } });
    });
  }
});

describe('platformFees: nasce vazio, cursor', () => {
  test('nasce SEM nenhuma versão — a faixa 20-25% e a taxa de cancelamento ainda não foram decididas', async () => {
    const { port } = mock();
    const data = ok(await port.platformFees());
    assert.equal(data.items.length, 0);
    assert.equal(data.nextCursor, null);
  });

  test('400 em cursor inventado', async () => {
    const { port } = mock();
    const result = await port.platformFees({ cursor: 'inventado' });
    assert.equal(result.ok, false);
  });
});

describe('publish: step-up, imutabilidade, idempotência, validação', () => {
  test('sem stepUp: validação, nunca publica', async () => {
    const { port } = mock();
    const result = await port.publish({ ...DRAFT, stepUp: { password: '', code: '' } }, 'k1');
    assert.equal(result.ok, false);
    const after = ok(await port.platformFees());
    assert.equal(after.items.length, 0, 'nada foi publicado');
  });

  test('publica e a nova versão aparece como vigente, sem fechar nada (primeira publicação)', async () => {
    const { port } = mock();
    const created = ok(await port.publish({ ...DRAFT, stepUp: STEP_UP }, 'k1'));
    assert.equal(created.validFrom, new Date(NOW).toISOString());
    assert.equal(created.validTo, undefined);
    assert.deepEqual(created.rates, [VUUMBORA, CONFORTO]);

    const after = ok(await port.platformFees());
    assert.equal(after.items.length, 1);
    assert.equal(after.items[0]!.feeVersionId, created.feeVersionId);
  });

  test('segunda publicação fecha a vigente e a nova aparece no topo', async () => {
    const { port } = mock();
    const first = ok(await port.publish({ ...DRAFT, stepUp: STEP_UP }, 'k1'));
    const other: Omit<PlatformFeeDraft, 'stepUp'> = { rates: [{ ...VUUMBORA, commissionBp: 2200 }, CONFORTO] };
    const second = ok(await port.publish({ ...other, stepUp: STEP_UP }, 'k2'));

    const after = ok(await port.platformFees());
    assert.equal(after.items.length, 2);
    assert.equal(after.items[0]!.feeVersionId, second.feeVersionId, 'mais recente primeiro');
    assert.equal(after.items[0]!.validTo, undefined, 'a nova é a vigente');
    assert.equal(after.items[1]!.feeVersionId, first.feeVersionId);
    assert.equal(after.items[1]!.validTo, new Date(NOW).toISOString(), 'a primeira foi fechada no instante da segunda publicação');
  });

  test('a versão fechada nunca muda: publicar de novo não altera a anterior', async () => {
    const { port } = mock();
    await port.publish({ ...DRAFT, stepUp: STEP_UP }, 'k1');
    const other: Omit<PlatformFeeDraft, 'stepUp'> = { rates: [{ ...VUUMBORA, commissionBp: 1 }, CONFORTO] };
    await port.publish({ ...other, stepUp: STEP_UP }, 'k2');
    const after = ok(await port.platformFees());
    assert.equal(after.items.length, 2);
    assert.equal(after.items[1]!.rates[0]!.commissionBp, 2000, 'a versão do meio ficou intacta');
  });

  test('idempotência: mesma chave e corpo = mesma versão; corpo diferente = 409', async () => {
    const { port } = mock();
    const first = ok(await port.publish({ ...DRAFT, stepUp: STEP_UP }, 'k1'));
    const again = ok(await port.publish({ ...DRAFT, stepUp: STEP_UP }, 'k1'));
    assert.equal(again.feeVersionId, first.feeVersionId);
    const other: Omit<PlatformFeeDraft, 'stepUp'> = { rates: [{ ...VUUMBORA, commissionBp: 1 }, CONFORTO] };
    const conflict = await port.publish({ ...other, stepUp: STEP_UP }, 'k1');
    assert.deepEqual(conflict, { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } });
  });

  test('400 invalid_body: categoria repetida, slug inválido, comissão acima do teto, cancelamento acima do teto, sem categoria', async () => {
    const bad: Array<Omit<PlatformFeeDraft, 'stepUp'>> = [
      { rates: [VUUMBORA, VUUMBORA] },
      { rates: [{ ...VUUMBORA, categorySlug: 'Vuumbora' }] },
      { rates: [{ ...VUUMBORA, commissionBp: 5001 }] },
      { rates: [{ ...VUUMBORA, cancellationFeeCents: 10_001 }] },
      { rates: [] },
    ];
    for (const [i, draft] of bad.entries()) {
      const { port } = mock();
      const result = await port.publish({ ...draft, stepUp: STEP_UP }, `k-${i}`);
      assert.equal(result.ok, false, `caso ${i} deveria falhar`);
    }
  });

  test('aceita os limites exatos: comissão 5000 e cancelamento 10000', async () => {
    const { port } = mock();
    const edge: Omit<PlatformFeeDraft, 'stepUp'> = { rates: [{ categorySlug: 'vuumbora', commissionBp: 5000, cancellationFeeCents: 10_000 }] };
    const created = ok(await port.publish({ ...edge, stepUp: STEP_UP }, 'k1'));
    assert.equal(created.rates[0]!.commissionBp, 5000);
    assert.equal(created.rates[0]!.cancellationFeeCents, 10_000);
  });
});
