/**
 * `createMockAdminPrivacy` (L0, `docs/arquitetura-antifraude-e-fila-lgpd.md` §B): só `dono` e `suporte`
 * passam; `channel` sempre `'email'`, `subjectKind` sempre `'unidentified'` (vínculo é fase L1); prazo
 * (15 dias corridos, §B3) calculado na criação e nunca recalculado por mudança futura.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockAdminPrivacy } from '../src/admin/privacy-mock-adapter';
import type { CreatePrivacyRequestInput } from '../src/admin/types';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const INPUT: CreatePrivacyRequestInput = { type: 'access', requesterEmail: 'titular@example.com', receivedAt: '2026-12-01' };

function expectError(result: { ok: boolean; error?: { kind: string; code?: string } }, kind: string, code: string): void {
  assert.equal(result.ok, false, `esperava ${code}`);
  assert.equal(result.error?.kind, kind);
  assert.equal(result.error?.code, code);
}

describe('papel', () => {
  for (const role of ['revisor_documentos', 'operacao', 'financeiro'] as const) {
    test(`${role}: 403 forbidden em todas as rotas da fila`, async () => {
      const { port } = createMockAdminPrivacy({ role });
      const calls = [port.queue(), port.create(INPUT), port.request('x')];
      for (const result of await Promise.all(calls)) expectError(result, 'forbidden', 'forbidden');
    });
  }

  test('dono e suporte passam', async () => {
    for (const role of ['dono', 'suporte'] as const) {
      const { port } = createMockAdminPrivacy({ role, clock: () => NOW });
      const created = await port.create(INPUT);
      assert.ok(created.ok, role);
    }
  });
});

describe('registrar (create)', () => {
  test('channel sempre email, subjectKind sempre unidentified (fase L0)', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    assert.equal(created.data.channel, 'email');
    assert.equal(created.data.subjectKind, 'unidentified');
    assert.equal(created.data.status, 'received');
    assert.match(created.data.protocol, /^LGPD-2026-\d{6}$/);
  });

  test('prazo: dueAt = receivedAt + 15 dias, deadlineDaysApplied = 15', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    assert.equal(created.data.deadlineDaysApplied, 15);
    assert.equal(created.data.dueAt, new Date(Date.parse('2026-12-01T00:00:00Z') + 15 * 86_400_000).toISOString());
  });

  test('receivedAt no futuro: 422 received_at_out_of_range', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    expectError(await port.create({ ...INPUT, receivedAt: '2026-12-05' }), 'validation', 'received_at_out_of_range');
  });

  test('receivedAt mais de 30 dias atrás: 422 received_at_out_of_range', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    expectError(await port.create({ ...INPUT, receivedAt: '2026-10-01' }), 'validation', 'received_at_out_of_range');
  });

  test('e-mail inválido, tipo desconhecido ou descrição longa demais: 400 invalid_body', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    expectError(await port.create({ ...INPUT, requesterEmail: 'sem-arroba' }), 'validation', 'invalid_body');
    expectError(await port.create({ ...INPUT, type: 'inventado' as CreatePrivacyRequestInput['type'] }), 'validation', 'invalid_body');
    expectError(await port.create({ ...INPUT, description: 'x'.repeat(2001) }), 'validation', 'invalid_body');
  });

  test('descrição e e-mail do titular NÃO aparecem no item devolvido pela criação (mesmo formato da fila)', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create({ ...INPUT, description: 'nota qualquer' });
    assert.ok(created.ok);
    assert.ok(!('requesterEmail' in created.data));
    assert.ok(!('description' in created.data));
  });
});

describe('fila (queue)', () => {
  test('nasce vazia; filtra por status, tipo e due', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const before = await port.queue();
    assert.ok(before.ok);
    assert.equal(before.data.items.length, 0);

    await port.create({ ...INPUT, type: 'access', receivedAt: '2026-12-01' });
    await port.create({ ...INPUT, type: 'deletion', receivedAt: '2026-11-10' });

    const byType = await port.queue({ type: 'deletion' });
    assert.ok(byType.ok);
    assert.equal(byType.data.items.length, 1);
    assert.equal(byType.data.items[0]?.type, 'deletion');

    const overdue = await port.queue({ due: 'overdue' });
    assert.ok(overdue.ok);
    assert.equal(overdue.data.items.length, 1, 'o de 10/11 + 15 dias (25/11) já venceu em 04/12');
    assert.equal(overdue.data.items[0]?.dueStatus, 'overdue');
  });

  test('mais recente primeiro', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const first = await port.create({ ...INPUT, receivedAt: '2026-12-01' });
    const second = await port.create({ ...INPUT, receivedAt: '2026-12-02' });
    assert.ok(first.ok && second.ok);
    const page = await port.queue();
    assert.ok(page.ok);
    assert.deepEqual(page.data.items.map((item) => item.id), [second.data.id, first.data.id]);
  });

  test('cursor e 400 invalid_cursor', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    await port.create(INPUT);
    await port.create({ ...INPUT, receivedAt: '2026-12-02' });
    const first = await port.queue({ limit: 1 });
    assert.ok(first.ok);
    assert.ok(first.data.nextCursor !== undefined);
    expectError(await port.queue({ cursor: 'inventado' }), 'validation', 'invalid_cursor');
  });
});

describe('detalhe (request)', () => {
  test('tem e-mail do titular e a trilha com o evento de criação; 404 para id desconhecido', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const created = await port.create(INPUT);
    assert.ok(created.ok);
    const detail = await port.request(created.data.id);
    assert.ok(detail.ok);
    assert.equal(detail.data.requesterEmail, 'titular@example.com');
    assert.equal(detail.data.events.length, 1);
    assert.equal(detail.data.events[0]?.toStatus, 'received');
    expectError(await port.request('inventado'), 'not_found', 'not_found');
  });
});

describe('controle', () => {
  test('failNext força o próximo erro e depois volta ao normal', async () => {
    const { port, control } = createMockAdminPrivacy({ role: 'dono' });
    control.failNext('network');
    const forced = await port.queue();
    assert.equal(forced.ok, false);
    assert.equal(forced.error?.kind, 'network');
    const after = await port.queue();
    assert.ok(after.ok);
  });

  test('setRole troca o papel em voo', async () => {
    const { port, control } = createMockAdminPrivacy({ role: 'suporte' });
    control.setRole('financeiro');
    expectError(await port.queue(), 'forbidden', 'forbidden');
    control.setRole('dono');
    const after = await port.queue();
    assert.ok(after.ok);
  });
});
