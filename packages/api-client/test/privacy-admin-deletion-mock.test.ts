/**
 * `createMockAdminPrivacy().port.fulfilDeletion` (L4, `docs/arquitetura-antifraude-e-fila-lgpd.md` §B7/§B9).
 * Só `dono`; exige `Idempotency-Key` e `stepUp`; pedido precisa estar com identidade verificada e vinculado
 * a um sujeito concreto. `outcome` vem do `subjectKind` do pedido, nunca de escolha de quem chama. Mesma
 * lacuna documentada no topo de `privacy-mock-adapter.ts`: este mock não modela conta/candidatura de
 * verdade — `active_trip`/`driver_already_linked` são semeados por `subjectId`, não observados de um banco.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockAdminPrivacy } from '../src/admin/privacy-mock-adapter';
import type {
  CreatePrivacyRequestInput,
  FulfilPrivacyDeletionInput,
  PrivacyRequestDetail,
  PrivacySubjectAccountMatch,
  PrivacySubjectDriverApplicationMatch,
  PrivacySubjectWaitlistMatch,
} from '../src/admin/types';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const INPUT: CreatePrivacyRequestInput = { type: 'deletion', requesterEmail: 'titular@example.com', receivedAt: '2026-12-01' };
const STEP_UP: FulfilPrivacyDeletionInput['stepUp'] = { password: 'senha-atual', code: '123456' };

const ACCOUNT: PrivacySubjectAccountMatch = { id: 'acc-1', accountType: 'passenger', email: 'titular@example.com', fullName: 'Titular', status: 'active', createdAt: '2026-01-01T00:00:00Z' };
const APPLICATION: PrivacySubjectDriverApplicationMatch = { id: 'app-1', email: 'candidato@example.com', name: 'Candidato', status: 'pending', createdAt: '2026-01-01T00:00:00Z' };
const WAITLIST: PrivacySubjectWaitlistMatch = { id: 'wl-1', email: 'interessado@example.com', createdAt: '2026-01-01T00:00:00Z' };

function expectError(result: { ok: boolean; error?: { code?: string } }, code: string): void {
  assert.equal(result.ok, false, `esperava ${code}`);
  assert.equal(result.error?.code, code);
}

/** Cria, vincula a `subjectKind`/`subjectId` e verifica a identidade manualmente (mesmo caminho de `correctSubject`). */
async function createLinkedAndVerified(
  port: ReturnType<typeof createMockAdminPrivacy>['port'],
  subjectKind: 'account' | 'driver_application' | 'waitlist',
  subjectId: string,
) {
  const created = await port.create(INPUT);
  assert.ok(created.ok);
  const linked = await port.linkSubject(created.data.id, { subjectKind, subjectId, expectedVersion: created.data.version });
  assert.ok(linked.ok, JSON.stringify(linked));
  const verified = await port.confirmIdentity(created.data.id, { method: 'manual', note: 'Conferido.', expectedVersion: linked.data.version });
  assert.ok(verified.ok, JSON.stringify(verified));
  return created.data.id;
}

describe('fulfilDeletion: guardas', () => {
  test('suporte: 403 forbidden (só dono executa, LG-D2 — checado ANTES de qualquer outra coisa)', async () => {
    const { port } = createMockAdminPrivacy({ role: 'suporte', clock: () => NOW });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    expectError(await port.fulfilDeletion(created.data.id, { stepUp: STEP_UP }, 'key-1'), 'forbidden');
  });

  test('sem Idempotency-Key: 400 idempotency_key_required', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] } });
    const requestId = await createLinkedAndVerified(port, 'account', ACCOUNT.id);
    expectError(await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, ''), 'idempotency_key_required');
  });

  test('stepUp sem senha ou código: 400 invalid_body', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] } });
    const requestId = await createLinkedAndVerified(port, 'account', ACCOUNT.id);
    expectError(await port.fulfilDeletion(requestId, { stepUp: { password: '', code: '' } }, 'key-1'), 'invalid_body');
  });

  test('404 not_found', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    expectError(await port.fulfilDeletion('inventado', { stepUp: STEP_UP }, 'key-1'), 'not_found');
  });

  test('pedido unidentified: 409 subject_not_linked', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    expectError(await port.fulfilDeletion(created.data.id, { stepUp: STEP_UP }, 'key-1'), 'subject_not_linked');
  });

  test('vinculado, mas identidade ainda pending: 409 identity_not_verified', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] } });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    const linked = await port.linkSubject(created.data.id, { subjectKind: 'account', subjectId: ACCOUNT.id, expectedVersion: created.data.version });
    assert.ok(linked.ok);
    expectError(await port.fulfilDeletion(created.data.id, { stepUp: STEP_UP }, 'key-1'), 'identity_not_verified');
  });

  test('pedido já encerrado (semeado fulfilled): 409 request_closed', async () => {
    const closed: PrivacyRequestDetail = {
      id: 'req-closed-1', protocol: 'LGPD-2026-000001', type: 'deletion', channel: 'email', subjectKind: 'account',
      identityStatus: 'verified', identityMethod: 'manual', status: 'fulfilled', receivedAt: '2026-11-01T00:00:00.000Z',
      dueAt: '2026-11-16T00:00:00.000Z', deadlineDaysApplied: 15, dueStatus: 'on_time', riskCaseId: null, version: 2, createdAt: '2026-11-01T00:00:00Z',
      requesterEmail: 'titular@example.com', description: null, events: [],
    };
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, requests: [closed] });
    expectError(await port.fulfilDeletion(closed.id, { stepUp: STEP_UP }, 'key-1'), 'request_closed');
  });
});

describe('fulfilDeletion: caminho feliz por tipo de sujeito', () => {
  test('account: outcome account_deleted, evento registrado', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] } });
    const requestId = await createLinkedAndVerified(port, 'account', ACCOUNT.id);
    const result = await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, 'key-1');
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.data.outcome, 'account_deleted');
    const detail = await port.request(requestId);
    assert.ok(detail.ok);
    assert.ok(detail.data.events.some((event) => event.kind === 'deletion_executed'));
  });

  test('driver_application: outcome application_deleted', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { driverApplications: [APPLICATION] } });
    const requestId = await createLinkedAndVerified(port, 'driver_application', APPLICATION.id);
    const result = await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, 'key-1');
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.data.outcome, 'application_deleted');
  });

  test('waitlist: outcome waitlist_deleted', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { waitlistSignups: [WAITLIST] } });
    const requestId = await createLinkedAndVerified(port, 'waitlist', WAITLIST.id);
    const result = await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, 'key-1');
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.data.outcome, 'waitlist_deleted');
  });
});

describe('fulfilDeletion: conflitos de LG2/driver vinculado', () => {
  test('conta com corrida em andamento: 409 active_trip (LG2)', async () => {
    const { port } = createMockAdminPrivacy({
      role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] }, accountsWithActiveTrip: [ACCOUNT.id],
    });
    const requestId = await createLinkedAndVerified(port, 'account', ACCOUNT.id);
    expectError(await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, 'key-1'), 'active_trip');
  });

  test('candidatura já vinculada a motorista: 409 driver_already_linked', async () => {
    const { port } = createMockAdminPrivacy({
      role: 'dono', clock: () => NOW, subjects: { driverApplications: [APPLICATION] }, driverApplicationsLinkedToDriver: [APPLICATION.id],
    });
    const requestId = await createLinkedAndVerified(port, 'driver_application', APPLICATION.id);
    expectError(await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, 'key-1'), 'driver_already_linked');
  });
});

describe('fulfilDeletion: idempotência (LG3, via de mão única)', () => {
  test('mesma Idempotency-Key repete o MESMO resultado, sem executar de novo', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] } });
    const requestId = await createLinkedAndVerified(port, 'account', ACCOUNT.id);
    const first = await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, 'key-1');
    assert.ok(first.ok);
    const replay = await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, 'key-1');
    assert.ok(replay.ok);
    assert.deepEqual(replay.data, first.data);
  });

  test('outra Idempotency-Key depois de já ter executado: 409 idempotency_key_reused', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] } });
    const requestId = await createLinkedAndVerified(port, 'account', ACCOUNT.id);
    const first = await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, 'key-1');
    assert.ok(first.ok);
    expectError(await port.fulfilDeletion(requestId, { stepUp: STEP_UP }, 'key-2'), 'idempotency_key_reused');
  });
});
