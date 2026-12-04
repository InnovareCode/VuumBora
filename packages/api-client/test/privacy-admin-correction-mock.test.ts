/**
 * `createMockAdminPrivacy().port.correctSubject` (L3, `docs/arquitetura-antifraude-e-fila-lgpd.md` §B2/§B7).
 * Só `dono`; exige `Idempotency-Key`; pedido precisa estar com identidade verificada e vinculado a `account`.
 * O mock não modela uma "conta" de verdade (ver cabeçalho de `privacy-mock-adapter.ts`) — por isso este teste
 * confere só a FORMA do contrato (papel, pré-condições, campos devolvidos), não o valor antigo/novo (isso é
 * provado contra o servidor real em `apps/api/test/admin-privacy-correction-route.test.ts`).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockAdminPrivacy } from '../src/admin/privacy-mock-adapter';
import type { CreatePrivacyRequestInput, PrivacySubjectAccountMatch } from '../src/admin/types';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const INPUT: CreatePrivacyRequestInput = { type: 'correction', requesterEmail: 'titular@example.com', receivedAt: '2026-12-01' };
const ACCOUNT: PrivacySubjectAccountMatch = { id: 'acc-1', accountType: 'passenger', email: 'titular@example.com', fullName: 'Nome Antigo', status: 'active', createdAt: '2026-01-01T00:00:00Z' };

function expectError(result: { ok: boolean; error?: { kind: string; code?: string } }, code: string): void {
  assert.equal(result.ok, false, `esperava ${code}`);
  assert.equal(result.error?.code, code);
}

describe('correctSubject', () => {
  test('suporte: 403 forbidden mesmo com tudo certo (só dono corrige, LG-D2)', async () => {
    const { port } = createMockAdminPrivacy({ role: 'suporte', clock: () => NOW });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    expectError(await port.correctSubject(created.data.id, { fullName: 'Nome Novo' }, 'key-1'), 'forbidden');
  });

  test('sem Idempotency-Key: 400 idempotency_key_required', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    expectError(await port.correctSubject(created.data.id, { fullName: 'Nome Novo' }, ''), 'idempotency_key_required');
  });

  test('404 not_found', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    expectError(await port.correctSubject('inventado', { fullName: 'Nome Novo' }, 'key-1'), 'not_found');
  });

  test('sem fullName nem phone: 400 invalid_body', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    expectError(await port.correctSubject(created.data.id, {}, 'key-1'), 'invalid_body');
  });

  test('pedido unidentified: 409 subject_not_linked', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    expectError(await port.correctSubject(created.data.id, { fullName: 'Nome Novo' }, 'key-1'), 'subject_not_linked');
  });

  test('vinculado, mas identidade ainda pending: 409 identity_not_verified', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] } });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    const linked = await port.linkSubject(created.data.id, { subjectKind: 'account', subjectId: ACCOUNT.id, expectedVersion: created.data.version });
    assert.ok(linked.ok);
    expectError(await port.correctSubject(created.data.id, { fullName: 'Nome Novo' }, 'key-1'), 'identity_not_verified');
  });

  test('identidade verificada e vinculado a account: ok, devolve os campos corrigidos', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, subjects: { accounts: [ACCOUNT] } });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    const linked = await port.linkSubject(created.data.id, { subjectKind: 'account', subjectId: ACCOUNT.id, expectedVersion: created.data.version });
    assert.ok(linked.ok);
    const verified = await port.confirmIdentity(created.data.id, { method: 'manual', note: 'Conferido.', expectedVersion: linked.data.version });
    assert.ok(verified.ok);

    const corrected = await port.correctSubject(created.data.id, { fullName: 'Nome Novo', phone: '+5584999998888' }, 'key-1');
    assert.ok(corrected.ok, JSON.stringify(corrected));
    assert.deepEqual([...corrected.data.fields].sort(), ['fullName', 'phone']);

    const detail = await port.request(created.data.id);
    assert.ok(detail.ok);
    assert.ok(detail.data.events.some((event) => event.kind === 'corrected'));
  });

  test('vinculado a driver_application: 409 type_not_applicable (correção só serve a account nesta fatia)', async () => {
    const { port } = createMockAdminPrivacy({
      role: 'dono', clock: () => NOW,
      subjects: { driverApplications: [{ id: 'app-1', email: 'candidato@example.com', name: 'Candidato', status: 'pending', createdAt: '2026-01-01T00:00:00Z' }] },
    });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    const linked = await port.linkSubject(created.data.id, { subjectKind: 'driver_application', subjectId: 'app-1', expectedVersion: created.data.version });
    assert.ok(linked.ok);
    const verified = await port.confirmIdentity(created.data.id, { method: 'manual', note: 'Conferido.', expectedVersion: linked.data.version });
    assert.ok(verified.ok);
    expectError(await port.correctSubject(created.data.id, { fullName: 'Nome Novo' }, 'key-1'), 'type_not_applicable');
  });
});
