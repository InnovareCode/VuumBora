/**
 * Casos do antifraude no painel (A2): o mock (`createMockRiskAdapter`) — papel (`dono`/`operacao`),
 * filtro por status/prioridade/sujeito, resolução (validação, conflito de versão, caso já resolvido,
 * resolução que não serve ao sujeito, suspensão que só `dono` consegue) e idempotência do `resolve`.
 *
 * Regras do antifraude no painel (A3, a partir de "papel: só dono (rules)" abaixo): catálogo semeado
 * igual à migração 0051 (nenhuma regra nasce configurada), concorrência otimista, step-up CONDICIONAL
 * (só quando a mudança liga `hold`) e os dois CHECKs do banco traduzidos em `conflict`.
 *
 * Abrir caso à mão, assumir e liberar contenção isolada (A3, §A6, a partir de "abrir caso à mão
 * (openCase)" abaixo): os três sujeitos conhecidos de `seedCases` (`b1b1b1b1…`/`d3d3d3d3…`/`b4b4b4b4…`)
 * e os dois sujeitos FRESCOS sem caso nenhum (`e5e5e5e5…` passageiro, `f6f6f6f6…` motorista) — ver
 * `MOCK_FRESH_SUBJECTS` em `src/api/risk.ts`.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockRiskAdapter } from '../src/api/risk';
import type { AdminRole } from '../src/api/types';
import type { ResolveRiskCaseInput, RiskRule } from '../src/api/riskTypes';

const STEP_UP = { password: 'senha-do-dono', code: '123456' };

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
      assert.deepEqual(await port.openCase({ subjectAccountId: 'e5e5e5e5-0000-4000-8000-000000000005', note: 'nota válida com dez ou mais caracteres' }, 'idem-1'), {
        ok: false,
        error: { kind: 'forbidden' },
      });
      assert.deepEqual(await port.assignCase('risk-case-1', 'idem-1'), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.releaseHold('risk-hold-1', { note: 'nota válida com dez ou mais caracteres' }, 'idem-1'), { ok: false, error: { kind: 'forbidden' } });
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

describe('abrir caso à mão (openCase)', () => {
  const NOTE = 'passageiro relatou cobrança fora do app, por mensagem direta.';

  test('subjectAccountId fora de formato ou nota curta/longa → validation_failed', async () => {
    const { port } = mock();
    const badId = await port.openCase({ subjectAccountId: 'não-é-uuid', note: NOTE }, 'idem-1');
    assert.equal(badId.ok, false);
    assert.ok(!badId.ok && badId.error.kind === 'validation' && 'note' in badId.error.fields);

    const shortNote = await port.openCase({ subjectAccountId: 'e5e5e5e5-0000-4000-8000-000000000005', note: 'curta' }, 'idem-2');
    assert.equal(shortNote.ok, false);

    const longNote = await port.openCase({ subjectAccountId: 'e5e5e5e5-0000-4000-8000-000000000005', note: 'x'.repeat(501) }, 'idem-3');
    assert.equal(longNote.ok, false);
  });

  test('id desconhecido → 404 not_found', async () => {
    const { port } = mock();
    const result = await port.openCase({ subjectAccountId: '99999999-9999-4999-8999-999999999999', note: NOTE }, 'idem-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'not_found' } });
  });

  test('sujeito já com caso NÃO resolvido → 409 case_already_open (sem caseId — ver risk.ts)', async () => {
    const { port } = mock();
    // b1b1b1b1… é o sujeito de risk-case-1, que está "open".
    const result = await port.openCase({ subjectAccountId: 'B1B1B1B1-0000-4000-8000-000000000001', note: NOTE }, 'idem-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'case_already_open' } });
  });

  test('sujeito com caso já RESOLVIDO permite abrir outro caso', async () => {
    const { port } = mock();
    // b4b4b4b4… é o sujeito de risk-case-3, que está "resolved" — a trava é só "status <> resolved".
    const opened = ok(await port.openCase({ subjectAccountId: 'b4b4b4b4-0000-4000-8000-000000000004', note: NOTE }, 'idem-1'));
    assert.equal(opened.subjectAccountId, 'b4b4b4b4-0000-4000-8000-000000000004');
    assert.equal(opened.status, 'open');
    assert.notEqual(opened.id, 'risk-case-3');
  });

  test('abre caso novo para sujeito fresco: status open, prioridade normal, version 1, openedBy preenchido', async () => {
    const { port } = mock();
    const opened = ok(await port.openCase({ subjectAccountId: 'e5e5e5e5-0000-4000-8000-000000000005', note: NOTE }, 'idem-1'));
    assert.equal(opened.subjectKind, 'passenger');
    assert.equal(opened.status, 'open');
    assert.equal(opened.priority, 'normal');
    assert.equal(opened.version, 1);
    assert.ok(opened.openedBy);

    const detail = ok(await port.caseDetail(opened.id));
    assert.equal(detail.subject?.fullName, 'Passageiro Sem Caso Ainda');
    assert.equal(detail.signals.length, 0);
    assert.equal(detail.holds.length, 0);
  });

  test('idempotência: mesma chave e mesmo corpo repete o caso (não duplica); corpo diferente conflita', async () => {
    const { port } = mock();
    const first = ok(await port.openCase({ subjectAccountId: 'f6f6f6f6-0000-4000-8000-000000000006', note: NOTE }, 'idem-repeat'));
    const second = ok(await port.openCase({ subjectAccountId: 'f6f6f6f6-0000-4000-8000-000000000006', note: NOTE }, 'idem-repeat'));
    assert.deepEqual(first, second);

    const reused = await port.openCase({ subjectAccountId: 'f6f6f6f6-0000-4000-8000-000000000006', note: 'nota completamente diferente da primeira' }, 'idem-repeat');
    assert.deepEqual(reused, { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } });
  });
});

describe('assumir (assignCase)', () => {
  test('id desconhecido → 404 not_found', async () => {
    const { port } = mock();
    assert.deepEqual(await port.assignCase('inventado', 'idem-1'), { ok: false, error: { kind: 'not_found' } });
  });

  test('caso já resolvido → 409 case_already_resolved', async () => {
    const { port } = mock();
    assert.deepEqual(await port.assignCase('risk-case-3', 'idem-1'), { ok: false, error: { kind: 'conflict', reason: 'case_already_resolved' } });
  });

  test('assume caso aberto: muda para in_review, preenche assignedTo, incrementa version', async () => {
    const { port } = mock();
    const before = ok(await port.caseDetail('risk-case-1'));
    assert.equal(before.assignedTo, null);

    const assigned = ok(await port.assignCase('risk-case-1', 'idem-1'));
    assert.equal(assigned.version, before.version + 1);
    assert.ok(assigned.assignedTo);

    const after = ok(await port.caseDetail('risk-case-1'));
    assert.equal(after.status, 'in_review');
    assert.equal(after.assignedTo, assigned.assignedTo);
  });

  test('reassumir com chave NOVA sobrescreve e incrementa a version de novo (claim, não exclusividade)', async () => {
    const { port } = mock();
    const first = ok(await port.assignCase('risk-case-1', 'idem-1'));
    const second = ok(await port.assignCase('risk-case-1', 'idem-2'));
    assert.equal(second.version, first.version + 1);
  });

  test('idempotência: mesma chave repete o MESMO estado, sem incrementar version de novo', async () => {
    const { port } = mock();
    const first = ok(await port.assignCase('risk-case-1', 'idem-repeat'));
    const second = ok(await port.assignCase('risk-case-1', 'idem-repeat'));
    assert.deepEqual(first, second);
  });

  test('403 forbidden fora de dono/operacao', async () => {
    const { port } = mock('suporte');
    assert.deepEqual(await port.assignCase('risk-case-1', 'idem-1'), { ok: false, error: { kind: 'forbidden' } });
  });
});

describe('liberar contenção isolada (releaseHold)', () => {
  const NOTE = 'cliente confirmou por telefone que o atraso foi culpa de um bug do app.';

  test('nota curta/longa → validation_failed', async () => {
    const { port } = mock();
    assert.equal((await port.releaseHold('risk-hold-1', { note: 'curta' }, 'idem-1')).ok, false);
    assert.equal((await port.releaseHold('risk-hold-1', { note: 'x'.repeat(501) }, 'idem-2')).ok, false);
  });

  test('hold id desconhecido → 404 not_found', async () => {
    const { port } = mock();
    assert.deepEqual(await port.releaseHold('inventado', { note: NOTE }, 'idem-1'), { ok: false, error: { kind: 'not_found' } });
  });

  test('libera contenção vigente: releasedAt preenchido, releaseReason cleared', async () => {
    const { port } = mock();
    const before = ok(await port.caseDetail('risk-case-1'));
    const vigente = before.holds.find((hold) => hold.releasedAt === null);
    assert.ok(vigente);

    const released = ok(await port.releaseHold(vigente.id, { note: NOTE }, 'idem-1'));
    assert.equal(released.id, vigente.id);
    assert.equal(released.caseId, 'risk-case-1');
    assert.equal(released.releaseReason, 'cleared');
    assert.ok(released.releasedAt);

    const after = ok(await port.caseDetail('risk-case-1'));
    const updated = after.holds.find((hold) => hold.id === vigente.id);
    assert.equal(updated?.releasedAt, released.releasedAt);
    assert.equal(updated?.releaseReason, 'cleared');
  });

  test('contenção já liberada (fora desta rota) → 409 hold_already_released', async () => {
    const { port } = mock();
    // risk-hold-2 (do risk-case-3, resolvido) já nasce liberada na semente, nunca por esta rota.
    const result = await port.releaseHold('risk-hold-2', { note: NOTE }, 'idem-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'hold_already_released' } });
  });

  test('idempotência: mesma chave e mesma nota repete; mesma chave com nota diferente conflita; chave nova depois de liberada → hold_already_released', async () => {
    const { port } = mock();
    const before = ok(await port.caseDetail('risk-case-1'));
    const vigente = before.holds.find((hold) => hold.releasedAt === null)!;

    const first = ok(await port.releaseHold(vigente.id, { note: NOTE }, 'idem-repeat'));
    const second = ok(await port.releaseHold(vigente.id, { note: NOTE }, 'idem-repeat'));
    assert.deepEqual(first, second);

    const reused = await port.releaseHold(vigente.id, { note: 'nota completamente diferente da primeira' }, 'idem-repeat');
    assert.deepEqual(reused, { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } });

    const staleKey = await port.releaseHold(vigente.id, { note: NOTE }, 'idem-outra-chave');
    assert.deepEqual(staleKey, { ok: false, error: { kind: 'conflict', reason: 'hold_already_released' } });
  });

  test('403 forbidden fora de dono/operacao', async () => {
    const { port } = mock('financeiro');
    assert.deepEqual(await port.releaseHold('risk-hold-1', { note: NOTE }, 'idem-1'), { ok: false, error: { kind: 'forbidden' } });
  });
});

describe('papel: só dono (rules)', () => {
  for (const role of ['operacao', 'suporte', 'financeiro', 'revisor_documentos', null] as const) {
    test(`${role ?? 'sem sessão'}: 403 forbidden em rules/updateRule`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.rules(), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { threshold: 5, expectedConfigVersion: '1' }), { ok: false, error: { kind: 'forbidden' } });
    });
  }
});

describe('rules: catálogo semeado como a migração 0051', () => {
  test('14 códigos, nenhum configurado, nenhum ligado, nenhum em hold', async () => {
    const { port } = mock('dono');
    const rules = ok(await port.rules());
    assert.equal(rules.length, 14);
    for (const rule of rules) {
      assert.equal(rule.enabled, false);
      assert.equal(rule.threshold, null);
      assert.equal(rule.windowHours, null);
      assert.equal(rule.holdHours, null);
      assert.notEqual(rule.action, 'hold');
      assert.equal(rule.configVersion, '1');
    }
  });
});

describe('updateRule: validação, concorrência e os dois CHECKs do banco', () => {
  test('código inexistente → 404 not_found', async () => {
    const { port } = mock('dono');
    assert.deepEqual(await port.updateRule('NAO_EXISTE' as RiskRule['code'], { threshold: 5, expectedConfigVersion: '1' }), { ok: false, error: { kind: 'not_found' } });
  });

  test('versão divergente → 409 config_conflict', async () => {
    const { port } = mock('dono');
    const result = await port.updateRule('VEH_PLATE_REUSED', { threshold: 5, expectedConfigVersion: '99' });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } });
  });

  test('ligar sem threshold/windowHours configurado → 409 enabled_requires_config (motivo, não erro genérico)', async () => {
    const { port } = mock('dono');
    const result = await port.updateRule('VEH_PLATE_REUSED', { enabled: true, expectedConfigVersion: '1' });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'enabled_requires_config' } });
  });

  test('action=hold sem holdHours → 409 hold_requires_duration', async () => {
    const { port } = mock('dono');
    const result = await port.updateRule('VEH_PLATE_REUSED', { action: 'hold', threshold: 3, windowHours: 1, expectedConfigVersion: '1', stepUp: STEP_UP });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'hold_requires_duration' } });
  });

  test('editar threshold/windowHours sem tocar enabled/action: sem step-up, mesmo se a regra já estiver ligada em hold', async () => {
    const { port } = mock('dono');
    const activated = ok(await port.updateRule('VEH_PLATE_REUSED', { action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: '1', stepUp: STEP_UP }));
    assert.equal(activated.action, 'hold');
    assert.equal(activated.enabled, true);

    const adjusted = ok(await port.updateRule('VEH_PLATE_REUSED', { threshold: 9, expectedConfigVersion: activated.configVersion }));
    assert.equal(adjusted.threshold, 9);
    assert.equal(adjusted.enabled, true);
  });
});

describe('updateRule: step-up condicional (liga a contenção automática)', () => {
  test('liga hold sem stepUp → 409 step_up_required (não 400, não erro cru)', async () => {
    const { port } = mock('dono');
    const result = await port.updateRule('VEH_PLATE_REUSED', { action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: '1' });
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'step_up_required' } });
  });

  test('reenviar o MESMO corpo com stepUp completa a operação', async () => {
    const { port } = mock('dono');
    const refused = await port.updateRule('VEH_PLATE_REUSED', { action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: '1' });
    assert.equal(refused.ok, false);

    const retried = ok(await port.updateRule('VEH_PLATE_REUSED', { action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: '1', stepUp: STEP_UP }));
    assert.equal(retried.action, 'hold');
    assert.equal(retried.enabled, true);
    assert.equal(retried.holdHours, 2);
  });

  test('senha em branco → password_invalid; código fora do formato → invalid_second_factor', async () => {
    const { port } = mock('dono');
    const base = { action: 'hold' as const, enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: '1' };
    assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { ...base, stepUp: { password: '', code: '123456' } }), { ok: false, error: { kind: 'password_invalid' } });
    assert.deepEqual(await port.updateRule('VEH_PLATE_REUSED', { ...base, stepUp: { password: 'x', code: '12' } }), { ok: false, error: { kind: 'invalid_second_factor' } });
  });

  test('desligar uma regra já em hold NÃO pede step-up de novo (só liga pede)', async () => {
    const { port } = mock('dono');
    const activated = ok(await port.updateRule('VEH_PLATE_REUSED', { action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: '1', stepUp: STEP_UP }));
    const disabled = ok(await port.updateRule('VEH_PLATE_REUSED', { enabled: false, expectedConfigVersion: activated.configVersion }));
    assert.equal(disabled.enabled, false);
  });
});
