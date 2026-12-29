/**
 * `createMockAdminPrivacy().port.linkRiskCase` (L7, `docs/arquitetura-antifraude-e-fila-lgpd.md` §A3,
 * art. 20). Mesma ordem de checagem do serviço real (`apps/api/src/services/privacy-request-service.ts
 * #linkRiskCase`): not_found → request_closed → request_conflict → request_type_not_applicable →
 * risk_case_already_linked → risk_case_not_found → subject_mismatch. Religar ao MESMO caso é no-op
 * (idempotente); a OUTRO caso é recusa. A prioridade do caso sobe para `'high'` sempre, nunca desce.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockAdminPrivacy } from '../src/admin/privacy-mock-adapter';
import type { CreatePrivacyRequestInput, PrivacyRequestDetail, PrivacySubjectAccountMatch } from '../src/admin/types';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const AUTOMATED_REVIEW_INPUT: CreatePrivacyRequestInput = { type: 'automated_review', requesterEmail: 'titular@example.com', receivedAt: '2026-12-01' };
const OTHER_TYPE_INPUT: CreatePrivacyRequestInput = { type: 'access', requesterEmail: 'titular@example.com', receivedAt: '2026-12-01' };

const ACCOUNT: PrivacySubjectAccountMatch = { id: 'acc-1', accountType: 'passenger', email: 'titular@example.com', fullName: 'Titular', status: 'active', createdAt: '2026-01-01T00:00:00Z' };
const OTHER_ACCOUNT: PrivacySubjectAccountMatch = { id: 'acc-2', accountType: 'passenger', email: 'outra@example.com', fullName: 'Outra Pessoa', status: 'active', createdAt: '2026-01-01T00:00:00Z' };
/** `linkSubject` só aceita sujeito que existe — sem semear, todo caminho para em `subject_not_found` antes de chegar ao caso. */
const SUBJECTS = { accounts: [ACCOUNT, OTHER_ACCOUNT] };

function expectError(result: { ok: boolean; error?: { code?: string } }, code: string): void {
  assert.equal(result.ok, false, `esperava ${code}`);
  assert.equal(result.error?.code, code);
}

/** Cria um pedido `automated_review` já vinculado à conta dada (fase L1) — identidade NÃO precisa estar verificada (`linkRiskCase` não exige). */
async function createAutomatedReviewLinkedToAccount(port: ReturnType<typeof createMockAdminPrivacy>['port'], accountId: string) {
  const created = await port.create(AUTOMATED_REVIEW_INPUT);
  assert.ok(created.ok);
  const linked = await port.linkSubject(created.data.id, { subjectKind: 'account', subjectId: accountId, expectedVersion: created.data.version });
  assert.ok(linked.ok, JSON.stringify(linked));
  return linked.data as PrivacyRequestDetail;
}

describe('linkRiskCase: papel', () => {
  for (const role of ['revisor_documentos', 'operacao', 'financeiro'] as const) {
    test(`${role}: 403 forbidden`, async () => {
      const { port } = createMockAdminPrivacy({ role, clock: () => NOW });
      expectError(await port.linkRiskCase('inventado', { riskCaseId: 'case-1', expectedVersion: 1 }), 'forbidden');
    });
  }
});

describe('linkRiskCase: corpo inválido', () => {
  test('riskCaseId vazio: 400 invalid_body', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create(AUTOMATED_REVIEW_INPUT);
    assert.ok(created.ok);
    expectError(await port.linkRiskCase(created.data.id, { riskCaseId: '', expectedVersion: created.data.version }), 'invalid_body');
  });

  test('expectedVersion não inteiro: 400 invalid_body', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create(AUTOMATED_REVIEW_INPUT);
    assert.ok(created.ok);
    expectError(await port.linkRiskCase(created.data.id, { riskCaseId: 'case-1', expectedVersion: 0.5 }), 'invalid_body');
  });
});

describe('linkRiskCase: refusals na ordem do serviço real', () => {
  test('404 not_found', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    expectError(await port.linkRiskCase('inventado', { riskCaseId: 'case-1', expectedVersion: 1 }), 'not_found');
  });

  test('pedido já encerrado (semeado fulfilled): 409 request_closed', async () => {
    const closed: PrivacyRequestDetail = {
      id: 'req-closed-1', protocol: 'LGPD-2026-000001', type: 'automated_review', channel: 'email', subjectKind: 'account',
      identityStatus: 'verified', identityMethod: 'manual', status: 'fulfilled', receivedAt: '2026-11-01T00:00:00.000Z',
      dueAt: '2026-11-16T00:00:00.000Z', deadlineDaysApplied: 15, dueStatus: 'on_time', riskCaseId: null, version: 2, createdAt: '2026-11-01T00:00:00Z',
      requesterEmail: 'titular@example.com', description: null, events: [],
    };
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, requests: [closed] });
    expectError(await port.linkRiskCase(closed.id, { riskCaseId: 'case-1', expectedVersion: closed.version }), 'request_closed');
  });

  test('expectedVersion desatualizado: 409 request_conflict', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: SUBJECTS, riskCases: [{ id: 'case-1', subjectAccountId: ACCOUNT.id }] });
    const linked = await createAutomatedReviewLinkedToAccount(port, ACCOUNT.id);
    expectError(await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: linked.version + 1 }), 'request_conflict');
  });

  test('pedido não é automated_review: 409 request_type_not_applicable', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] }, riskCases: [{ id: 'case-1', subjectAccountId: ACCOUNT.id }] });
    const created = await port.create(OTHER_TYPE_INPUT);
    assert.ok(created.ok);
    const linked = await port.linkSubject(created.data.id, { subjectKind: 'account', subjectId: ACCOUNT.id, expectedVersion: created.data.version });
    assert.ok(linked.ok);
    expectError(await port.linkRiskCase(created.data.id, { riskCaseId: 'case-1', expectedVersion: linked.data.version }), 'request_type_not_applicable');
  });

  test('já vinculado a OUTRO caso: 409 risk_case_already_linked', async () => {
    const { port } = createMockAdminPrivacy({
      role: 'dono', clock: () => NOW, subjects: SUBJECTS,
      riskCases: [{ id: 'case-1', subjectAccountId: ACCOUNT.id }, { id: 'case-2', subjectAccountId: ACCOUNT.id }],
    });
    const linked = await createAutomatedReviewLinkedToAccount(port, ACCOUNT.id);
    const first = await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: linked.version });
    assert.ok(first.ok, JSON.stringify(first));
    expectError(await port.linkRiskCase(linked.id, { riskCaseId: 'case-2', expectedVersion: first.data.version }), 'risk_case_already_linked');
  });

  test('caso de risco inexistente: 404 risk_case_not_found', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: SUBJECTS });
    const linked = await createAutomatedReviewLinkedToAccount(port, ACCOUNT.id);
    expectError(await port.linkRiskCase(linked.id, { riskCaseId: 'nao-existe', expectedVersion: linked.version }), 'risk_case_not_found');
  });

  test('pedido vinculado a conta DIFERENTE da do caso: 409 subject_mismatch', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: SUBJECTS, riskCases: [{ id: 'case-1', subjectAccountId: OTHER_ACCOUNT.id }] });
    const linked = await createAutomatedReviewLinkedToAccount(port, ACCOUNT.id);
    expectError(await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: linked.version }), 'subject_mismatch');
  });

  test('pedido ainda sem sujeito vinculado (unidentified): 409 subject_mismatch', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: SUBJECTS, riskCases: [{ id: 'case-1', subjectAccountId: ACCOUNT.id }] });
    const created = await port.create(AUTOMATED_REVIEW_INPUT);
    assert.ok(created.ok);
    expectError(await port.linkRiskCase(created.data.id, { riskCaseId: 'case-1', expectedVersion: created.data.version }), 'subject_mismatch');
  });
});

describe('linkRiskCase: caminho feliz e prioridade (§A3)', () => {
  test('vincula, sobe versão, grava evento e eleva prioridade para high', async () => {
    const { port, control } = createMockAdminPrivacy({
      role: 'dono', clock: () => NOW, subjects: SUBJECTS, riskCases: [{ id: 'case-1', subjectAccountId: ACCOUNT.id, priority: 'normal' }],
    });
    const linked = await createAutomatedReviewLinkedToAccount(port, ACCOUNT.id);
    assert.equal(control.riskCasePriorityOf('case-1'), 'normal');

    const result = await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: linked.version });
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.data.riskCaseId, 'case-1');
    assert.equal(result.data.version, linked.version + 1);
    assert.equal(control.riskCasePriorityOf('case-1'), 'high');

    const detail = await port.request(linked.id);
    assert.ok(detail.ok);
    assert.ok(detail.data.events.some((event) => event.kind === 'risk_case_linked'));
  });

  test('suporte também pode vincular (PRIVACY_QUEUE_ROLES, não é fulfil/*)', async () => {
    const { port } = createMockAdminPrivacy({ role: 'suporte', clock: () => NOW, subjects: SUBJECTS, riskCases: [{ id: 'case-1', subjectAccountId: ACCOUNT.id }] });
    const linked = await createAutomatedReviewLinkedToAccount(port, ACCOUNT.id);
    const result = await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: linked.version });
    assert.ok(result.ok, JSON.stringify(result));
  });
});

describe('linkRiskCase: religar ao MESMO caso é idempotente (no-op)', () => {
  test('mesma riskCaseId repete o MESMO resultado, sem novo evento nem subir versão de novo', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: SUBJECTS, riskCases: [{ id: 'case-1', subjectAccountId: ACCOUNT.id }] });
    const linked = await createAutomatedReviewLinkedToAccount(port, ACCOUNT.id);
    const first = await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: linked.version });
    assert.ok(first.ok);

    const replay = await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: first.data.version });
    assert.ok(replay.ok, JSON.stringify(replay));
    assert.deepEqual(replay.data, first.data);

    const detail = await port.request(linked.id);
    assert.ok(detail.ok);
    assert.equal(detail.data.events.filter((event) => event.kind === 'risk_case_linked').length, 1);
  });

  test('prioridade permanece high mesmo depois do replay', async () => {
    const { port, control } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: SUBJECTS, riskCases: [{ id: 'case-1', subjectAccountId: ACCOUNT.id, priority: 'high' }] });
    const linked = await createAutomatedReviewLinkedToAccount(port, ACCOUNT.id);
    const first = await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: linked.version });
    assert.ok(first.ok);
    await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: first.data.version });
    assert.equal(control.riskCasePriorityOf('case-1'), 'high');
  });
});

describe('trocar o sujeito derruba o vínculo com o caso', () => {
  test('outra conta: riskCaseId volta a null; a mesma conta preserva', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: SUBJECTS, riskCases: [{ id: 'case-1', subjectAccountId: ACCOUNT.id }] });
    const linked = await createAutomatedReviewLinkedToAccount(port, ACCOUNT.id);
    const withCase = await port.linkRiskCase(linked.id, { riskCaseId: 'case-1', expectedVersion: linked.version });
    assert.ok(withCase.ok);
    const same = await port.linkSubject(linked.id, { subjectKind: 'account', subjectId: ACCOUNT.id, expectedVersion: withCase.data.version });
    assert.ok(same.ok);
    assert.equal(same.data.riskCaseId, 'case-1');
    const moved = await port.linkSubject(linked.id, { subjectKind: 'account', subjectId: OTHER_ACCOUNT.id, expectedVersion: same.data.version });
    assert.ok(moved.ok);
    assert.equal(moved.data.riskCaseId, null);
  });
});
