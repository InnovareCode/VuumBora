/**
 * Casos do antifraude no painel (A2): o mock (`createMockRiskAdapter`) — papel (`dono`/`operacao`),
 * filtro por status/prioridade/sujeito, resolução (validação, conflito de versão, caso já resolvido,
 * resolução que não serve ao sujeito, suspensão que só `dono` consegue) e idempotência do `resolve`.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockRiskAdapter } from '../src/api/risk';
import type { AdminRole } from '../src/api/types';
import type { ResolveRiskCaseInput } from '../src/api/riskTypes';

const NOW = Date.parse('2026-12-04T12:00:00Z');

function mock(initialRole: AdminRole | null = 'dono') {
  let role = initialRole;
  const port = createMockRiskAdapter({ role: () => role, now: () => NOW });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

const DISMISS_INPUT: ResolveRiskCaseInput = { resolution: 'dismissed', note: 'Conferido e descartado após análise.', expectedVersion: 1 };

describe('papel: dono e operação', () => {
  for (const role of ['suporte', 'financeiro', 'revisor_documentos', null] as const) {
    test(`${role ?? 'sem sessão'}: 403 forbidden em toda rota`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.cases(), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.caseDetail('risk-case-1'), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.resolveCase('risk-case-1', DISMISS_INPUT, 'idem-1'), { ok: false, error: { kind: 'forbidden' } });
    });
  }

  for (const role of ['dono', 'operacao'] as const) {
    test(`${role}: enxerga a fila semeada`, async () => {
      const { port } = mock(role);
      const queue = ok(await port.cases());
      assert.ok(queue.items.length > 0);
    });
  }
});

describe('fila (cases): filtros e sujeito sem e-mail/nome', () => {
  test('filtra por status, prioridade e tipo de sujeito', async () => {
    const { port } = mock();
    const all = ok(await port.cases());
    assert.ok(all.items.length >= 3);

    const open = ok(await port.cases({ status: 'open' }));
    assert.ok(open.items.every((item) => item.status === 'open'));

    const high = ok(await port.cases({ priority: 'high' }));
    assert.ok(high.items.every((item) => item.priority === 'high'));
    assert.ok(high.items.length > 0, 'a semente precisa ter ao menos um caso de prioridade alta');

    const drivers = ok(await port.cases({ subjectKind: 'driver' }));
    assert.ok(drivers.items.every((item) => item.subjectKind === 'driver'));
  });

  test('item da fila não leva e-mail nem nome do sujeito', async () => {
    const { port } = mock();
    const queue = ok(await port.cases());
    for (const item of queue.items) {
      assert.ok(!('email' in item));
      assert.ok(!('fullName' in item));
      assert.ok(!('subject' in item));
    }
  });

  test('cursor e erro de validação em cursor inventado', async () => {
    const { port } = mock();
    const first = ok(await port.cases({ limit: 1 }));
    assert.ok(first.nextCursor !== null);
    assert.equal((await port.cases({ cursor: 'inventado' })).ok, false);
  });
});

describe('detalhe (caseDetail)', () => {
  test('traz sujeito, sinais e contenções; not_found para id desconhecido', async () => {
    const { port } = mock();
    const detail = ok(await port.caseDetail('risk-case-1'));
    assert.equal(detail.subject?.publicId, 'PAX-00231');
    assert.ok(detail.signals.length > 0);
    assert.ok(detail.holds.length > 0);
    assert.deepEqual(await port.caseDetail('inventado'), { ok: false, error: { kind: 'not_found' } });
  });
});

describe('resolver (resolveCase)', () => {
  test('nota curta/longa ou resolução inválida → validation_failed no campo note', async () => {
    const { port } = mock();
    const short = await port.resolveCase('risk-case-2', { resolution: 'dismissed', note: 'curta', expectedVersion: 1 }, 'idem-short');
    assert.equal(short.ok, false);
    assert.equal(!short.ok && short.error.kind, 'validation');
    assert.ok(!short.ok && short.error.kind === 'validation' && 'note' in short.error.fields);

    const long = await port.resolveCase('risk-case-2', { resolution: 'dismissed', note: 'x'.repeat(501), expectedVersion: 1 }, 'idem-long');
    assert.equal(long.ok, false);

    const badResolution = await port.resolveCase('risk-case-2', { resolution: 'inventada' as ResolveRiskCaseInput['resolution'], note: 'nota válida com dez ou mais caracteres', expectedVersion: 1 }, 'idem-bad');
    assert.equal(badResolution.ok, false);
  });

  test('resolução que não se aplica ao sujeito → 409 resolution_not_applicable', async () => {
    const { port } = mock();
    // risk-case-1 é PASSAGEIRO: "suspended" é só para motorista.
    const result = await port.resolveCase('risk-case-1', { resolution: 'suspended', note: 'nota válida com dez ou mais caracteres', expectedVersion: 1 }, 'idem-na');
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'resolution_not_applicable' } });
  });

  test('versão divergente → 409 case_conflict; caso já resolvido → 409 case_already_resolved', async () => {
    const { port } = mock();
    const stale = await port.resolveCase('risk-case-2', { resolution: 'dismissed', note: 'nota válida com dez ou mais caracteres', expectedVersion: 99 }, 'idem-stale');
    assert.deepEqual(stale, { ok: false, error: { kind: 'conflict', reason: 'case_conflict' } });

    const alreadyResolved = await port.resolveCase('risk-case-3', { resolution: 'dismissed', note: 'nota válida com dez ou mais caracteres', expectedVersion: 2 }, 'idem-already');
    assert.deepEqual(alreadyResolved, { ok: false, error: { kind: 'conflict', reason: 'case_already_resolved' } });
  });

  test('suspender motorista: operação recebe 403 driver_suspend_role_required; dono consegue', async () => {
    const { port, setRole } = mock('operacao');
    const deniedBySeat = await port.resolveCase('risk-case-2', { resolution: 'suspended', note: 'confirmado por áudio da corrida, suspenso', expectedVersion: 1 }, 'idem-op');
    assert.deepEqual(deniedBySeat, { ok: false, error: { kind: 'driver_suspend_role_required' } });

    setRole('dono');
    const asOwner = ok(await port.resolveCase('risk-case-2', { resolution: 'suspended', note: 'confirmado por áudio da corrida, suspenso', expectedVersion: 1 }, 'idem-dono'));
    assert.equal(asOwner.resolution, 'suspended');

    const detail = ok(await port.caseDetail('risk-case-2'));
    assert.equal(detail.status, 'resolved');
    assert.equal(detail.subject?.driverStatus, 'suspended');
    assert.ok(detail.subject?.suspendedAt);
  });

  test('resolver libera as contenções vigentes do caso (cleared)', async () => {
    const { port } = mock();
    const before = ok(await port.caseDetail('risk-case-1'));
    assert.ok(before.holds.some((hold) => hold.releasedAt === null));

    await port.resolveCase('risk-case-1', { resolution: 'dismissed', note: 'nota válida com dez ou mais caracteres', expectedVersion: 1 }, 'idem-clear');
    const after = ok(await port.caseDetail('risk-case-1'));
    assert.ok(after.holds.every((hold) => hold.releasedAt !== null));
    assert.ok(after.holds.some((hold) => hold.releaseReason === 'cleared'));
  });

  test('bloquear passageiro marca a conta do sujeito como bloqueada', async () => {
    const { port } = mock();
    await port.resolveCase('risk-case-1', { resolution: 'blocked', note: 'conduta confirmada, bloqueado por segurança', expectedVersion: 1 }, 'idem-block');
    const after = ok(await port.caseDetail('risk-case-1'));
    assert.equal(after.subject?.status, 'blocked');
    assert.ok(after.subject?.blockedAt);
    assert.ok(after.holds.every((hold) => hold.releasedAt !== null && hold.releaseReason === 'converted'), 'bloquear converte a contenção vigente, não só libera');
  });

  test('idempotência: mesma chave e mesmo corpo repete o resultado; mesma chave com corpo diferente conflita', async () => {
    const { port } = mock();
    const first = ok(await port.resolveCase('risk-case-2', DISMISS_INPUT, 'idem-repeat'));
    const second = ok(await port.resolveCase('risk-case-2', DISMISS_INPUT, 'idem-repeat'));
    assert.deepEqual(first, second);

    const reused = await port.resolveCase('risk-case-2', { ...DISMISS_INPUT, note: 'nota completamente diferente da primeira tentativa' }, 'idem-repeat');
    assert.deepEqual(reused, { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } });
  });
});
