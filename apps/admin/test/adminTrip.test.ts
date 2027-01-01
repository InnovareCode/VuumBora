/**
 * Operação ao vivo (C15): o mock do painel (`createMockAdminTripAdapter`) e os validadores de resposta
 * (`adminTripResponses.ts`). Regras: 403 por papel antes de tudo, a lista nunca traz corrida terminal,
 * `admin` cancela de qualquer fase não terminal (N18, não só `in_progress`), motivo 1-300, idempotência
 * e falha fechada no formato da resposta.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockAdminTripAdapter } from '../src/api/adminTripMock';
import { parseAdminCancelTripResponse, parseAdminTripDetailResponse, parseAdminTripListResponse } from '../src/api/adminTripResponses';
import type { AdminRole } from '../src/api/types';

const NOW = Date.parse('2026-12-03T12:00:00Z');

function mock(initialRole: AdminRole | null = 'operacao') {
  let role = initialRole;
  const port = createMockAdminTripAdapter({ role: () => role, now: () => NOW });
  return { port, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('papéis', () => {
  for (const role of ['suporte', 'financeiro', 'revisor_documentos', null] as const) {
    test(`${role ?? 'sem sessão'}: 403 em TODAS as rotas`, async () => {
      const { port } = mock(role);
      const results = await Promise.all([port.activeTrips(), port.trip('11111111-1111-4111-8111-111111111111'), port.cancel('x', { reason: 'motivo' }, 'k1')]);
      for (const result of results) assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
    });
  }

  test('dono e operacao têm acesso', async () => {
    for (const role of ['dono', 'operacao'] as const) {
      const { port } = mock(role);
      assert.equal((await port.activeTrips()).ok, true);
    }
  });
});

describe('lista de corridas ativas', () => {
  test('semente: só não-terminais, mais recente primeiro', async () => {
    const { port } = mock();
    const items = ok(await port.activeTrips());
    assert.ok(items.length > 0);
    for (const item of items) assert.ok(!['completed', 'cancelled', 'failed'].includes(item.status));
    const requested = items.map((item) => Date.parse(item.requestedAt));
    assert.deepEqual(requested, [...requested].sort((a, b) => b - a));
  });

  test('a saída do mock passa pelo validador de resposta', async () => {
    const { port } = mock();
    const items = ok(await port.activeTrips());
    const parsed = parseAdminTripListResponse(items);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);
    if (parsed.ok) assert.deepEqual(parsed.value, items);
  });
});

describe('detalhe da corrida', () => {
  test('404 para corrida inexistente', async () => {
    const { port } = mock();
    assert.deepEqual(await port.trip('nao-existe'), { ok: false, error: { kind: 'not_found' } });
  });

  test('traz origem, destino e linha do tempo (mais antiga primeiro), e passa pelo validador', async () => {
    const { port } = mock();
    const [summary] = ok(await port.activeTrips());
    const detail = ok(await port.trip(summary!.tripId));
    assert.ok(detail.origin.label.length > 0);
    assert.ok(detail.destination.label.length > 0);
    assert.ok(detail.events.length > 0);
    const createdAtMs = detail.events.map((e) => Date.parse(e.createdAt));
    assert.deepEqual(createdAtMs, [...createdAtMs].sort((a, b) => a - b));
    const parsed = parseAdminTripDetailResponse(detail);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);
    if (parsed.ok) assert.deepEqual(parsed.value, detail);

    // Avaliação: com comentário, sem comentário, e ausente (servidor anterior à 1.11.0).
    const ratingOf = (rating: unknown) => {
      const result = parseAdminTripDetailResponse({ ...detail, rating });
      return result.ok ? result.value.rating : 'recusado';
    };
    assert.deepEqual(ratingOf({ stars: 4, comment: 'Carro limpo' }), { stars: 4, comment: 'Carro limpo' });
    assert.deepEqual(ratingOf({ stars: 5, comment: null }), { stars: 5, comment: null });
    assert.equal(ratingOf(undefined), null);
    assert.equal(ratingOf({ comment: 'sem nota' }), 'recusado');
  });
});

describe('cancelar', () => {
  test('motivo vazio → campo reason; motivo longo demais → campo reason', async () => {
    const { port } = mock();
    const [summary] = ok(await port.activeTrips());
    const tooLong = 'x'.repeat(301);
    for (const reason of ['', '   ', tooLong]) {
      const result = await port.cancel(summary!.tripId, { reason }, `k-${reason.length}`);
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error.kind, 'validation');
    }
  });

  test('404 para corrida inexistente', async () => {
    const { port } = mock();
    assert.deepEqual(await port.cancel('nao-existe', { reason: 'motivo válido' }, 'k1'), { ok: false, error: { kind: 'not_found' } });
  });

  test('corrida terminal (já cancelada) → 409 invalid_transition', async () => {
    const { port } = mock();
    const [summary] = ok(await port.activeTrips());
    await port.cancel(summary!.tripId, { reason: 'primeiro cancelamento' }, 'k1');
    const second = await port.cancel(summary!.tripId, { reason: 'segunda tentativa' }, 'k2');
    assert.deepEqual(second, { ok: false, error: { kind: 'conflict', reason: 'invalid_transition' } });
  });

  test('idempotência: mesma chave repete a MESMA resposta', async () => {
    const { port } = mock();
    const [summary] = ok(await port.activeTrips());
    const first = ok(await port.cancel(summary!.tripId, { reason: 'motivo do cancelamento' }, 'k-repetida'));
    const again = ok(await port.cancel(summary!.tripId, { reason: 'corpo diferente desta vez' }, 'k-repetida'));
    assert.deepEqual(again, first);
  });

  test('caminho feliz: status vira cancelled e a linha do tempo ganha o evento do admin', async () => {
    const { port } = mock();
    const [summary] = ok(await port.activeTrips());
    const result = ok(await port.cancel(summary!.tripId, { reason: 'pane relatada pelo motorista' }, 'k-ok'));
    assert.equal(result.status, 'cancelled');
    const detail = ok(await port.trip(summary!.tripId));
    assert.equal(detail.status, 'cancelled');
    const last = detail.events[detail.events.length - 1];
    assert.equal(last?.toStatus, 'cancelled');
    assert.equal(last?.actorType, 'admin');
    assert.equal(last?.reason, 'pane relatada pelo motorista');
    const parsed = parseAdminCancelTripResponse(result);
    assert.equal(parsed.ok, true);
  });
});

describe('validadores: falha fechada', () => {
  test('lista: item sem tripId é rejeitado', () => {
    const parsed = parseAdminTripListResponse([{ status: 'requested', passengerId: 'a', driverId: null, categoryId: 'vuumbora', requestedAt: NOW.toString() }]);
    assert.equal(parsed.ok, false);
  });

  test('lista: status desconhecido é rejeitado', () => {
    const parsed = parseAdminTripListResponse([
      { tripId: 't1', status: 'quebrado', passengerId: 'a', driverId: null, categoryId: 'vuumbora', requestedAt: new Date(NOW).toISOString() },
    ]);
    assert.equal(parsed.ok, false);
  });

  test('cancelamento: resposta não objeto é rejeitada', () => {
    assert.equal(parseAdminCancelTripResponse('cancelled').ok, false);
    assert.equal(parseAdminCancelTripResponse({ status: 'nao-e-status' }).ok, false);
  });
});
