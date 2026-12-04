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
import { parsePrivacyRequestDetail, parsePrivacyRequestQueueItem, parsePrivacyRequestQueueResponse } from '../src/api/privacyResponses';

const NOW = Date.parse('2026-12-04T12:00:00Z');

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
});
