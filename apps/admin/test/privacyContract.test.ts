/**
 * O espelho do painel contra o contrato REAL do pacote (`@vuumbora/api-client/admin`), em runtime: a
 * saída do mock do pacote passa pelos validadores fail-closed do painel. Se o pacote mudar um campo, um
 * estado ou um papel, isto (ou `contract/privacy.contract.ts`) quebra antes da tela. Mesmo molde de
 * `documentReviewContract.test.ts`. Só roda no `npm test` do admin — nunca entra no bundle.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockAdminPrivacy, PRIVACY_QUEUE_ROLES as PKG_ROLES } from '@vuumbora/api-client/admin';
import { PRIVACY_QUEUE_ROLES } from '../src/api/privacyTypes';
import { parseFulfilPrivacyDeletionResult, parsePrivacyRequestDetail, parsePrivacyRequestQueueItem, parsePrivacyRequestQueueResponse } from '../src/api/privacyResponses';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const NOW_ISO = new Date(NOW).toISOString();

function data<T>(result: { readonly ok: boolean; readonly data?: T }): T {
  assert.equal(result.ok, true, 'o mock do pacote devia responder ok');
  return result.data as T;
}

describe('espelho de valores (o typecheck cobre os tipos; isto cobre as constantes)', () => {
  test('mesmos papéis da fila LGPD', () => {
    assert.deepEqual([...PRIVACY_QUEUE_ROLES].sort(), [...PKG_ROLES].sort());
  });
});

describe('a saída do mock do pacote passa pelos validadores do painel', () => {
  test('fila vazia', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    const page = data(await port.queue());
    const parsed = parsePrivacyRequestQueueResponse(page);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);
    if (parsed.ok) assert.deepEqual(parsed.value, { items: [], nextCursor: null });
  });

  test('registrar e ler o item da fila (sem requesterEmail/description)', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, nextId: () => 'privacy-request-1' });
    const created = data(await port.create({ type: 'access', requesterEmail: 'titular@example.com', receivedAt: '2026-12-01' }));
    const parsedItem = parsePrivacyRequestQueueItem(created);
    assert.equal(parsedItem.ok, true, parsedItem.ok ? '' : parsedItem.reason);
    if (parsedItem.ok) assert.deepEqual(parsedItem.value, created);

    const page = data(await port.queue());
    assert.equal(page.items.length, 1);
    const parsedQueue = parsePrivacyRequestQueueResponse(page);
    assert.equal(parsedQueue.ok, true, parsedQueue.ok ? '' : parsedQueue.reason);
    if (parsedQueue.ok) assert.deepEqual(parsedQueue.value.items, page.items);
  });

  test('detalhe traz requesterEmail, description e a trilha', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW, nextId: () => 'privacy-request-2' });
    const created = data(await port.create({ type: 'deletion', requesterEmail: 'titular2@example.com', description: 'pedido de exclusão', receivedAt: '2026-12-01' }));
    const detail = data(await port.request(created.id));
    const parsed = parsePrivacyRequestDetail(detail);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);
    if (parsed.ok) assert.deepEqual(parsed.value, detail);
    assert.equal(detail.requesterEmail, 'titular2@example.com');
    assert.equal(detail.events.length, 1);
  });

  test('paginação: nextCursor AUSENTE do pacote (não `null`) ainda assim normaliza para null no painel', async () => {
    const { port } = createMockAdminPrivacy({ role: 'dono', clock: () => NOW });
    for (let i = 0; i < 3; i++) {
      await port.create({ type: 'access', requesterEmail: `titular${i}@example.com`, receivedAt: '2026-12-01' });
    }
    const page = data(await port.queue({ limit: 2 }));
    assert.ok(page.nextCursor, 'a página tem mais itens além do limite');
    assert.equal('nextCursor' in page, true);
    const parsed = parsePrivacyRequestQueueResponse(page);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);

    const lastPage = data(await port.queue({ limit: 2, cursor: page.nextCursor }));
    assert.equal('nextCursor' in lastPage, false, 'pacote OMITE o campo quando não há mais (não manda null)');
    const parsedLast = parsePrivacyRequestQueueResponse(lastPage);
    assert.equal(parsedLast.ok, true, parsedLast.ok ? '' : parsedLast.reason);
    if (parsedLast.ok) assert.equal(parsedLast.value.nextCursor, null);
  });

  test('eliminar sujeito (fulfilDeletion, fase L4): outcome do pacote passa pelo validador do painel', async () => {
    const { port } = createMockAdminPrivacy({
      role: 'dono',
      clock: () => NOW,
      nextId: () => 'privacy-request-3',
      subjects: { accounts: [{ id: 'conta-com-corrida', accountType: 'passenger', email: 'a@example.com', fullName: 'Fulano', status: 'active', createdAt: NOW_ISO }] },
      accountsWithActiveTrip: ['conta-com-corrida'],
    });
    const created = data(await port.create({ type: 'deletion', requesterEmail: 'titular3@example.com', receivedAt: '2026-12-01' }));
    const linked = data(await port.linkSubject(created.id, { subjectKind: 'account', subjectId: 'conta-com-corrida', expectedVersion: created.version }));
    const verified = data(await port.confirmIdentity(linked.id, { method: 'manual', note: 'conferido', expectedVersion: linked.version }));

    // Semeada com corrida em andamento: a execução real recusa antes de eliminar — confere o conflito ANTES do caminho feliz.
    // `blocked.error` é o `ApiError` do PRÓPRIO pacote (com `code`, que o admin não usa) — só a forma
    // `kind`/`reason` importa aqui, o resto é convertido pelo adaptador http/mock do painel, não testado nesta ponta.
    const blocked = await port.fulfilDeletion(verified.id, { stepUp: { password: 'x', code: '123456' } }, 'idem-pkg-1');
    assert.equal(blocked.ok, false);
    assert.equal(!blocked.ok && blocked.error.kind, 'conflict');
    assert.equal(!blocked.ok && blocked.error.kind === 'conflict' && blocked.error.reason, 'active_trip');

    const { port: port2 } = createMockAdminPrivacy({
      role: 'dono',
      clock: () => NOW,
      nextId: () => 'privacy-request-4',
      subjects: { waitlistSignups: [{ id: 'inscricao-qualquer', email: 'b@example.com', createdAt: NOW_ISO }] },
    });
    const created2 = data(await port2.create({ type: 'deletion', requesterEmail: 'titular4@example.com', receivedAt: '2026-12-01' }));
    const linked2 = data(await port2.linkSubject(created2.id, { subjectKind: 'waitlist', subjectId: 'inscricao-qualquer', expectedVersion: created2.version }));
    const verified2 = data(await port2.confirmIdentity(linked2.id, { method: 'manual', note: 'conferido', expectedVersion: linked2.version }));
    const result = data(await port2.fulfilDeletion(verified2.id, { stepUp: { password: 'x', code: '123456' } }, 'idem-pkg-2'));
    const parsed = parseFulfilPrivacyDeletionResult(result);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);
    if (parsed.ok) assert.deepEqual(parsed.value, result);
  });
});
