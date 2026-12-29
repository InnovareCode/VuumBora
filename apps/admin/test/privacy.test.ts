/**
 * Fila LGPD no painel (L0): o mock (`createMockPrivacyAdapter`) — papel (`dono`/`suporte`), `channel`
 * sempre `'email'`, `subjectKind` sempre `'unidentified'` (vínculo é fase L1), prazo (15 dias corridos,
 * §B3) calculado na criação, e e-mail/anotação nunca aparecem no item devolvido pela criação/fila.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockPrivacyAdapter } from '../src/api/privacy';
import type { AdminRole } from '../src/api/types';
import type { CreatePrivacyRequestInput } from '../src/api/privacyTypes';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const INPUT: CreatePrivacyRequestInput = { type: 'access', requesterEmail: 'titular@example.com', receivedAt: '2026-12-01' };

function mock(
  initialRole: AdminRole | null = 'dono',
  extra: { readonly accountsWithActiveTrip?: readonly string[]; readonly driverApplicationsLinkedToDriver?: readonly string[] } = {},
) {
  let role = initialRole;
  const port = createMockPrivacyAdapter({ role: () => role, now: () => NOW, ...extra });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('papel: dono e suporte', () => {
  for (const role of ['operacao', 'revisor_documentos', 'financeiro', null] as const) {
    test(`${role ?? 'sem sessão'}: 403 forbidden em toda rota da fila`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.queue(), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.create(INPUT), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.request('x'), { ok: false, error: { kind: 'forbidden' } });
    });
  }

  for (const role of ['dono', 'suporte'] as const) {
    test(`${role}: passa`, async () => {
      const { port } = mock(role);
      const created = ok(await port.create(INPUT));
      assert.equal(created.channel, 'email');
    });
  }
});

describe('registrar (create)', () => {
  test('channel sempre email, subjectKind sempre unidentified, protocolo LGPD-<ano>-NNNNNN', async () => {
    const { port } = mock();
    const created = ok(await port.create(INPUT));
    assert.equal(created.channel, 'email');
    assert.equal(created.subjectKind, 'unidentified');
    assert.equal(created.status, 'received');
    assert.match(created.protocol, /^LGPD-2026-\d{6}$/);
  });

  test('prazo: dueAt = receivedAt + 15 dias, deadlineDaysApplied = 15', async () => {
    const { port } = mock();
    const created = ok(await port.create(INPUT));
    assert.equal(created.deadlineDaysApplied, 15);
    assert.equal(created.dueAt, new Date(Date.parse('2026-12-01T00:00:00Z') + 15 * 86_400_000).toISOString());
  });

  test('e-mail/anotação não aparecem no item devolvido (mesmo formato da fila)', async () => {
    const { port } = mock();
    const created = ok(await port.create({ ...INPUT, description: 'nota qualquer' }));
    assert.ok(!('requesterEmail' in created));
    assert.ok(!('description' in created));
  });

  test('receivedAt no futuro ou mais de 30 dias atrás: validação', async () => {
    const { port } = mock();
    assert.equal((await port.create({ ...INPUT, receivedAt: '2026-12-05' })).ok, false);
    assert.equal((await port.create({ ...INPUT, receivedAt: '2026-10-01' })).ok, false);
  });

  test('e-mail inválido, tipo desconhecido ou descrição longa demais: validação', async () => {
    const { port } = mock();
    assert.equal((await port.create({ ...INPUT, requesterEmail: 'sem-arroba' })).ok, false);
    assert.equal((await port.create({ ...INPUT, type: 'inventado' as CreatePrivacyRequestInput['type'] })).ok, false);
    assert.equal((await port.create({ ...INPUT, description: 'x'.repeat(2001) })).ok, false);
  });
});

describe('fila (queue)', () => {
  test('nasce vazia; filtra por status, tipo e due; mais recente primeiro', async () => {
    const { port } = mock();
    const before = ok(await port.queue());
    assert.equal(before.items.length, 0);

    const first = ok(await port.create({ ...INPUT, type: 'access', receivedAt: '2026-12-01' }));
    const second = ok(await port.create({ ...INPUT, type: 'deletion', receivedAt: '2026-11-10' }));

    const all = ok(await port.queue());
    assert.deepEqual(all.items.map((item) => item.id), [second.id, first.id]);

    const byType = ok(await port.queue({ type: 'deletion' }));
    assert.deepEqual(byType.items.map((item) => item.id), [second.id]);

    const overdue = ok(await port.queue({ due: 'overdue' }));
    assert.deepEqual(overdue.items.map((item) => item.id), [second.id], 'receivedAt 10/11 + 15 dias (25/11) já venceu em 04/12');
  });

  test('cursor e erro de validação em cursor inventado', async () => {
    const { port } = mock();
    await port.create(INPUT);
    await port.create({ ...INPUT, receivedAt: '2026-12-02' });
    const first = ok(await port.queue({ limit: 1 }));
    assert.ok(first.nextCursor !== null);
    assert.equal((await port.queue({ cursor: 'inventado' })).ok, false);
  });
});

describe('corrigir nome/telefone (correctSubject, fase L3)', () => {
  async function linkedVerifiedAccount(port: ReturnType<typeof mock>['port']) {
    const created = ok(await port.create(INPUT));
    const linked = ok(await port.linkSubject(created.id, { subjectKind: 'account', subjectId: 'privacy-mock-account-1', expectedVersion: created.version }));
    return ok(await port.confirmIdentity(linked.id, { method: 'manual', note: 'conferido por teste', expectedVersion: linked.version }));
  }

  test('só dono executa — suporte e os demais papéis recebem forbidden mesmo com tudo pronto', async () => {
    const { port, setRole } = mock('dono');
    const detail = await linkedVerifiedAccount(port);
    for (const role of ['suporte', 'operacao', null] as const) {
      setRole(role);
      assert.deepEqual(await port.correctSubject(detail.id, { fullName: 'Novo Nome' }, 'idem-1'), { ok: false, error: { kind: 'forbidden' } });
    }
  });

  test('sem Idempotency-Key: erro, nunca passa batido', async () => {
    const { port } = mock('dono');
    const detail = await linkedVerifiedAccount(port);
    assert.equal((await port.correctSubject(detail.id, { fullName: 'Novo Nome' }, '')).ok, false);
  });

  test('corpo sem fullName nem phone, ou nome vazio/maior que 120 caracteres: validação', async () => {
    const { port } = mock('dono');
    const detail = await linkedVerifiedAccount(port);
    assert.equal((await port.correctSubject(detail.id, {}, 'idem-1')).ok, false);
    assert.equal((await port.correctSubject(detail.id, { fullName: '   ' }, 'idem-1')).ok, false);
    assert.equal((await port.correctSubject(detail.id, { fullName: 'x'.repeat(121) }, 'idem-1')).ok, false);
  });

  test('sem vínculo: conflict subject_not_linked', async () => {
    const { port } = mock('dono');
    const created = ok(await port.create(INPUT));
    assert.deepEqual(await port.correctSubject(created.id, { fullName: 'Nome' }, 'idem-1'), { ok: false, error: { kind: 'conflict', reason: 'subject_not_linked' } });
  });

  test('identidade ainda não verificada: conflict identity_not_verified', async () => {
    const { port } = mock('dono');
    const created = ok(await port.create(INPUT));
    const linked = ok(await port.linkSubject(created.id, { subjectKind: 'account', subjectId: 'privacy-mock-account-1', expectedVersion: created.version }));
    assert.deepEqual(await port.correctSubject(linked.id, { fullName: 'Nome' }, 'idem-1'), { ok: false, error: { kind: 'conflict', reason: 'identity_not_verified' } });
  });

  test('sujeito candidatura/lista de espera (não account): conflict type_not_applicable', async () => {
    const { port } = mock('dono');
    const created = ok(await port.create(INPUT));
    const linked = ok(await port.linkSubject(created.id, { subjectKind: 'driver_application', subjectId: 'privacy-mock-application-1', expectedVersion: created.version }));
    const verified = ok(await port.confirmIdentity(linked.id, { method: 'manual', note: 'conferido', expectedVersion: linked.version }));
    assert.deepEqual(await port.correctSubject(verified.id, { fullName: 'Nome' }, 'idem-1'), { ok: false, error: { kind: 'conflict', reason: 'type_not_applicable' } });
  });

  test('sucesso: fields reflete os campos enviados, telefone null limpa, e a trilha ganha o evento "corrected"', async () => {
    const { port } = mock('dono');
    const detail = await linkedVerifiedAccount(port);
    const result = ok(await port.correctSubject(detail.id, { fullName: 'Novo Nome', phone: null }, 'idem-1'));
    assert.deepEqual([...result.fields].sort(), ['fullName', 'phone']);
    const after = ok(await port.request(detail.id));
    assert.equal(after.events.at(-1)?.kind, 'corrected');
  });
});

describe('eliminar dado do titular (fulfilDeletion, fase L4)', () => {
  const STEP_UP = { password: 'senha-correta', code: '123456' };

  async function linkedVerified(port: ReturnType<typeof mock>['port'], subjectKind: 'account' | 'driver_application' | 'waitlist', subjectId: string) {
    const created = ok(await port.create(INPUT));
    const linked = ok(await port.linkSubject(created.id, { subjectKind, subjectId, expectedVersion: created.version }));
    return ok(await port.confirmIdentity(linked.id, { method: 'manual', note: 'conferido por teste', expectedVersion: linked.version }));
  }

  test('só dono executa — suporte e os demais papéis recebem forbidden mesmo com tudo pronto', async () => {
    const { port, setRole } = mock('dono');
    const detail = await linkedVerified(port, 'account', 'privacy-mock-account-1');
    for (const role of ['suporte', 'operacao', null] as const) {
      setRole(role);
      assert.deepEqual(await port.fulfilDeletion(detail.id, { stepUp: STEP_UP }, 'idem-1'), { ok: false, error: { kind: 'forbidden' } });
    }
  });

  test('sem Idempotency-Key: erro, nunca passa batido', async () => {
    const { port } = mock('dono');
    const detail = await linkedVerified(port, 'account', 'privacy-mock-account-1');
    assert.equal((await port.fulfilDeletion(detail.id, { stepUp: STEP_UP }, '')).ok, false);
  });

  test('sem senha ou código: validação, antes de olhar o pedido', async () => {
    const { port } = mock('dono');
    const detail = await linkedVerified(port, 'account', 'privacy-mock-account-1');
    assert.equal((await port.fulfilDeletion(detail.id, { stepUp: { password: '', code: '123456' } }, 'idem-1')).ok, false);
    assert.equal((await port.fulfilDeletion(detail.id, { stepUp: { password: 'senha', code: '' } }, 'idem-1')).ok, false);
  });

  test('sem vínculo: conflict subject_not_linked', async () => {
    const { port } = mock('dono');
    const created = ok(await port.create(INPUT));
    assert.deepEqual(await port.fulfilDeletion(created.id, { stepUp: STEP_UP }, 'idem-1'), { ok: false, error: { kind: 'conflict', reason: 'subject_not_linked' } });
  });

  test('identidade ainda não verificada: conflict identity_not_verified', async () => {
    const { port } = mock('dono');
    const created = ok(await port.create(INPUT));
    const linked = ok(await port.linkSubject(created.id, { subjectKind: 'account', subjectId: 'privacy-mock-account-1', expectedVersion: created.version }));
    assert.deepEqual(await port.fulfilDeletion(linked.id, { stepUp: STEP_UP }, 'idem-1'), { ok: false, error: { kind: 'conflict', reason: 'identity_not_verified' } });
  });

  test('conta com corrida em andamento: conflict active_trip (LG2)', async () => {
    const { port } = mock('dono', { accountsWithActiveTrip: ['privacy-mock-account-1'] });
    const detail = await linkedVerified(port, 'account', 'privacy-mock-account-1');
    assert.deepEqual(await port.fulfilDeletion(detail.id, { stepUp: STEP_UP }, 'idem-1'), { ok: false, error: { kind: 'conflict', reason: 'active_trip' } });
  });

  test('candidatura já vinculada a um motorista: conflict driver_already_linked', async () => {
    const { port } = mock('dono', { driverApplicationsLinkedToDriver: ['privacy-mock-application-1'] });
    const detail = await linkedVerified(port, 'driver_application', 'privacy-mock-application-1');
    assert.deepEqual(await port.fulfilDeletion(detail.id, { stepUp: STEP_UP }, 'idem-1'), { ok: false, error: { kind: 'conflict', reason: 'driver_already_linked' } });
  });

  test('sucesso: outcome vem do vínculo (account/driver_application/waitlist), e a trilha ganha "deletion_executed"', async () => {
    const { port } = mock('dono');
    const account = await linkedVerified(port, 'account', 'privacy-mock-account-1');
    assert.deepEqual(await port.fulfilDeletion(account.id, { stepUp: STEP_UP }, 'idem-1'), { ok: true, data: { outcome: 'account_deleted' }, origin: 'mock' });
    const afterAccount = ok(await port.request(account.id));
    assert.equal(afterAccount.events.at(-1)?.kind, 'deletion_executed');

    const application = await linkedVerified(port, 'driver_application', 'privacy-mock-application-1');
    assert.deepEqual(await port.fulfilDeletion(application.id, { stepUp: STEP_UP }, 'idem-2'), { ok: true, data: { outcome: 'application_deleted' }, origin: 'mock' });

    const waitlist = await linkedVerified(port, 'waitlist', 'privacy-mock-waitlist-1');
    assert.deepEqual(await port.fulfilDeletion(waitlist.id, { stepUp: STEP_UP }, 'idem-3'), { ok: true, data: { outcome: 'waitlist_deleted' }, origin: 'mock' });
  });

  test('via de mão única (LG3): mesma chave repete o resultado; outra chave depois disso é idempotency_key_reused', async () => {
    const { port } = mock('dono');
    const detail = await linkedVerified(port, 'account', 'privacy-mock-account-1');
    const first = await port.fulfilDeletion(detail.id, { stepUp: STEP_UP }, 'idem-1');
    const replay = await port.fulfilDeletion(detail.id, { stepUp: STEP_UP }, 'idem-1');
    assert.deepEqual(replay, first);
    assert.deepEqual(await port.fulfilDeletion(detail.id, { stepUp: STEP_UP }, 'idem-outra'), { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } });
  });
});

describe('detalhe (request)', () => {
  test('tem e-mail do titular e a trilha com o evento de criação; not_found para id desconhecido', async () => {
    const { port } = mock();
    const created = ok(await port.create(INPUT));
    const detail = ok(await port.request(created.id));
    assert.equal(detail.requesterEmail, 'titular@example.com');
    assert.equal(detail.events.length, 1);
    assert.equal(detail.events[0]?.toStatus, 'received');
    assert.deepEqual(await port.request('inventado'), { ok: false, error: { kind: 'not_found' } });
  });
});

describe('ligar ao caso do antifraude no mock (linkRiskCase, fase L7)', () => {
  const CASE_ACCOUNT = 'b1b1b1b1-0000-4000-8000-000000000001';

  async function reviewFor(port: ReturnType<typeof mock>['port'], subjectId: string) {
    const created = ok(await port.create({ ...INPUT, type: 'automated_review' }));
    return ok(await port.linkSubject(created.id, { subjectKind: 'account', subjectId, expectedVersion: created.version }));
  }

  test('liga (suporte também), grava a trilha e o religar ao mesmo caso não duplica', async () => {
    const { port } = mock('suporte');
    const review = await reviewFor(port, CASE_ACCOUNT);
    const linked = ok(await port.linkRiskCase(review.id, { riskCaseId: 'risk-case-1', expectedVersion: review.version }));
    assert.equal(linked.riskCaseId, 'risk-case-1');
    const again = ok(await port.linkRiskCase(review.id, { riskCaseId: 'risk-case-1', expectedVersion: linked.version }));
    assert.equal(again.version, linked.version);
    assert.equal(again.events.filter((event) => event.kind === 'risk_case_linked').length, 1);
  });

  test('recusas: outra conta, caso inexistente, já ligado a outro, tipo errado, papel sem acesso', async () => {
    const { port, setRole } = mock();
    const other = await reviewFor(port, 'privacy-mock-account-1');
    assert.deepEqual(await port.linkRiskCase(other.id, { riskCaseId: 'risk-case-1', expectedVersion: other.version }), { ok: false, error: { kind: 'conflict', reason: 'subject_mismatch' } });
    assert.deepEqual(await port.linkRiskCase(other.id, { riskCaseId: 'inventado', expectedVersion: other.version }), { ok: false, error: { kind: 'privacy_risk_case_not_found' } });
    const review = await reviewFor(port, CASE_ACCOUNT);
    const linked = ok(await port.linkRiskCase(review.id, { riskCaseId: 'risk-case-1', expectedVersion: review.version }));
    assert.deepEqual(await port.linkRiskCase(review.id, { riskCaseId: 'risk-case-2', expectedVersion: linked.version }), { ok: false, error: { kind: 'conflict', reason: 'risk_case_already_linked' } });
    const access = ok(await port.create(INPUT));
    assert.deepEqual(await port.linkRiskCase(access.id, { riskCaseId: 'risk-case-1', expectedVersion: access.version }), { ok: false, error: { kind: 'conflict', reason: 'request_type_not_applicable' } });
    setRole('operacao');
    assert.deepEqual(await port.linkRiskCase(review.id, { riskCaseId: 'risk-case-1', expectedVersion: linked.version }), { ok: false, error: { kind: 'forbidden' } });
  });

  test('trocar o titular derruba o vínculo com o caso', async () => {
    const { port } = mock();
    const review = await reviewFor(port, CASE_ACCOUNT);
    const linked = ok(await port.linkRiskCase(review.id, { riskCaseId: 'risk-case-1', expectedVersion: review.version }));
    const moved = ok(await port.linkSubject(review.id, { subjectKind: 'account', subjectId: 'privacy-mock-account-1', expectedVersion: linked.version }));
    assert.equal(moved.riskCaseId, null);
  });
});
