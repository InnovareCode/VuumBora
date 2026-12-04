/**
 * Bloqueio/desbloqueio de passageiro (A-BLOQ): o mock do painel (`createMockAdminPassengerAdapter`),
 * o gancho que o liga à mesma lista de corridas mockada (`createMockAdminTripHandle`), o validador de
 * resposta (`parsePassengerBlockResponse`/`parsePassengerUnblockResponse`) e o adaptador http contra um
 * `fetch` falso — cobre papel (`dono`/`operacao`), os limites exatos do motivo (10 a 500), idempotência
 * (já bloqueado/já desbloqueado devolve o original), o `409 passenger_not_blocked` e o `403
 * own_registration`, e a prova de que bloquear CANCELA de verdade a corrida ativa no mock, não só
 * devolve 200 fictício.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createHttpAdminPassengerAdapter, type AdminPassengerPort } from '../src/api/adminPassenger';
import { createMockAdminPassengerAdapter } from '../src/api/adminPassengerMock';
import { createMockAdminTripHandle } from '../src/api/adminTripMock';
import { parsePassengerBlockResponse, parsePassengerUnblockResponse } from '../src/api/adminPassengerResponses';
import { BLOCK_REASON_MAX_LENGTH, BLOCK_REASON_MIN_LENGTH } from '../src/api/adminPassengerTypes';
import type { AdminRole } from '../src/api/types';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const PASSENGER_WITH_ACTIVE_TRIP = 'a1a1a1a1-0000-4000-8000-000000000001'; // seedTrips: in_progress
const PASSENGER_WITHOUT_TRIP = 'zzzzzzzz-0000-4000-8000-000000000099';

function mock(initialRole: AdminRole | null = 'dono') {
  let role = initialRole;
  let cancelCalls = 0;
  const tripHandle = createMockAdminTripHandle({ role: () => role, now: () => NOW });
  const port = createMockAdminPassengerAdapter({
    role: () => role,
    now: () => NOW,
    cancelActiveTripForPassenger: (passengerId, reason) => {
      cancelCalls += 1;
      return tripHandle.cancelActiveTripForPassenger(passengerId, reason);
    },
  });
  return { port, tripPort: tripHandle.port, setRole: (next: AdminRole | null) => (role = next), cancelCalls: () => cancelCalls };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

const REASON = 'Comportamento abusivo relatado por um motorista.';

describe('block: papel dono/operacao, 403 para os demais', () => {
  for (const role of ['suporte', 'revisor_documentos', 'financeiro', null] as const) {
    test(`${role ?? 'sem sessão'}: 403`, async () => {
      const { port } = mock(role);
      const result = await port.block(PASSENGER_WITH_ACTIVE_TRIP, { reason: REASON }, 'key-1');
      assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
    });
  }

  test('operacao: mesmo acesso de dono (mesma matriz de AdminTripPort)', async () => {
    const { port } = mock('operacao');
    const result = await port.block(PASSENGER_WITHOUT_TRIP, { reason: REASON }, 'key-1');
    assert.equal(result.ok, true);
  });
});

describe('block: limites exatos do motivo (10 a 500)', () => {
  test('9 caracteres: validation_failed', async () => {
    const { port } = mock();
    const result = await port.block(PASSENGER_WITHOUT_TRIP, { reason: 'x'.repeat(BLOCK_REASON_MIN_LENGTH - 1) }, 'key-1');
    assert.equal(result.ok, false);
    assert.deepEqual((result as { error: unknown }).error, { kind: 'validation', fields: { reason: `Informe o motivo (${BLOCK_REASON_MIN_LENGTH} a ${BLOCK_REASON_MAX_LENGTH} caracteres).` } });
  });

  test('10 caracteres (borda mínima): aceito', async () => {
    const { port } = mock();
    const result = await port.block(PASSENGER_WITHOUT_TRIP, { reason: 'x'.repeat(BLOCK_REASON_MIN_LENGTH) }, 'key-1');
    assert.equal(result.ok, true);
  });

  test('500 caracteres (borda máxima): aceito', async () => {
    const { port } = mock();
    const result = await port.block(PASSENGER_WITHOUT_TRIP, { reason: 'x'.repeat(BLOCK_REASON_MAX_LENGTH) }, 'key-1');
    assert.equal(result.ok, true);
  });

  test('501 caracteres: validation_failed', async () => {
    const { port } = mock();
    const result = await port.block(PASSENGER_WITHOUT_TRIP, { reason: 'x'.repeat(BLOCK_REASON_MAX_LENGTH + 1) }, 'key-1');
    assert.equal(result.ok, false);
  });
});

describe('block: já bloqueado devolve o bloqueio ORIGINAL, sem cancelar corrida de novo', () => {
  test('segunda chamada (chave nova) não grava de novo nem tenta cancelar outra vez', async () => {
    const { port, cancelCalls } = mock();
    const first = ok(await port.block(PASSENGER_WITH_ACTIVE_TRIP, { reason: REASON }, 'key-1'));
    assert.equal(cancelCalls(), 1, 'a primeira chamada tenta cancelar a corrida ativa');
    assert.ok(first.cancelledTripId, 'a primeira chamada deveria ter cancelado a corrida ativa');

    const second = ok(await port.block(PASSENGER_WITH_ACTIVE_TRIP, { reason: 'outro motivo qualquer, ignorado' }, 'key-2'));
    // Mesmo contrato do serviço real (`passenger-moderation-service.ts#blockPassenger`): o bloqueio ORIGINAL
    // devolvido no caminho "já bloqueado" NÃO repete `cancelledTripId` (o cancelamento foi efeito de ÚNICA
    // vez, não um fato permanente do bloqueio) — só a primeira chamada, que de fato cancelou, o traz.
    assert.deepEqual(second, { passengerId: first.passengerId, status: 'blocked', blockedAt: first.blockedAt });
    assert.equal(cancelCalls(), 1, 'não tenta cancelar de novo (já não há corrida não terminal)');
  });

  test('mesma Idempotency-Key + mesmo corpo: devolve a MESMA resposta, sem chamar o gancho de novo', async () => {
    const { port, cancelCalls } = mock();
    const first = await port.block(PASSENGER_WITH_ACTIVE_TRIP, { reason: REASON }, 'key-repetida');
    const second = await port.block(PASSENGER_WITH_ACTIVE_TRIP, { reason: REASON }, 'key-repetida');
    assert.deepEqual(first, second);
    assert.equal(cancelCalls(), 1);
  });
});

describe('cancelActiveTripForPassenger: bloquear CANCELA de verdade a corrida ativa no mock', () => {
  test('passageiro com corrida não terminal: cancelledTripId presente e a corrida vira cancelled', async () => {
    const { port, tripPort } = mock();
    const result = ok(await port.block(PASSENGER_WITH_ACTIVE_TRIP, { reason: REASON }, 'key-1'));
    assert.ok(result.cancelledTripId, 'a resposta deveria trazer o id da corrida cancelada');

    const trip = ok(await tripPort.trip(result.cancelledTripId!));
    assert.equal(trip.status, 'cancelled', 'a MESMA lista de corridas do adminTrip precisa refletir o cancelamento');
    const lastEvent = trip.events[trip.events.length - 1]!;
    assert.equal(lastEvent.toStatus, 'cancelled');
    assert.equal(lastEvent.actorType, 'admin');
  });

  test('passageiro SEM corrida ativa: bloqueia sem cancelledTripId, sem explodir', async () => {
    const { port } = mock();
    const result = ok(await port.block(PASSENGER_WITHOUT_TRIP, { reason: REASON }, 'key-1'));
    assert.equal(result.cancelledTripId, undefined);
  });
});

describe('unblock: papel, 409 passenger_not_blocked, já desbloqueado devolve o original', () => {
  for (const role of ['suporte', 'revisor_documentos', 'financeiro', null] as const) {
    test(`${role ?? 'sem sessão'}: 403`, async () => {
      const { port } = mock(role);
      const result = await port.unblock(PASSENGER_WITHOUT_TRIP, 'key-1');
      assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
    });
  }

  test('nunca bloqueado: 409 passenger_not_blocked', async () => {
    const { port } = mock();
    const result = await port.unblock(PASSENGER_WITHOUT_TRIP, 'key-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'passenger_not_blocked' } });
  });

  test('bloqueia e desbloqueia: sucesso; desbloquear de novo (chave nova) devolve a reversão ORIGINAL', async () => {
    const { port } = mock();
    await port.block(PASSENGER_WITHOUT_TRIP, { reason: REASON }, 'key-block');
    const first = ok(await port.unblock(PASSENGER_WITHOUT_TRIP, 'key-unblock-1'));
    assert.equal(first.status, 'active');
    const second = ok(await port.unblock(PASSENGER_WITHOUT_TRIP, 'key-unblock-2'));
    assert.deepEqual(second, first, 'já desbloqueado: devolve a MESMA reversão, não uma nova');
  });
});

describe('validador: falha fechada', () => {
  test('parsePassengerBlockResponse: resposta não objeto é rejeitada', () => {
    assert.equal(parsePassengerBlockResponse('nada').ok, false);
    assert.equal(parsePassengerBlockResponse(null).ok, false);
  });

  test('parsePassengerBlockResponse: status diferente de "blocked" é rejeitado', () => {
    const parsed = parsePassengerBlockResponse({ passengerId: 'p1', status: 'active', blockedAt: new Date(NOW).toISOString() });
    assert.equal(parsed.ok, false);
  });

  test('parsePassengerBlockResponse: sem blockedAt é rejeitado', () => {
    const parsed = parsePassengerBlockResponse({ passengerId: 'p1', status: 'blocked' });
    assert.equal(parsed.ok, false);
  });

  test('parsePassengerBlockResponse: cancelledTripId de tipo errado é rejeitado (não vira dado bom)', () => {
    const parsed = parsePassengerBlockResponse({ passengerId: 'p1', status: 'blocked', blockedAt: new Date(NOW).toISOString(), cancelledTripId: 42 });
    assert.equal(parsed.ok, false);
  });

  test('parsePassengerBlockResponse: mínimo válido, sem cancelledTripId (campo opcional ausente)', () => {
    const parsed = parsePassengerBlockResponse({ passengerId: 'p1', status: 'blocked', blockedAt: new Date(NOW).toISOString() });
    assert.equal(parsed.ok, true);
    if (parsed.ok) assert.equal('cancelledTripId' in parsed.value, false);
  });

  test('parsePassengerUnblockResponse: status diferente de "active" é rejeitado', () => {
    const parsed = parsePassengerUnblockResponse({ passengerId: 'p1', status: 'blocked', unblockedAt: new Date(NOW).toISOString() });
    assert.equal(parsed.ok, false);
  });

  test('parsePassengerUnblockResponse: sem unblockedAt é rejeitado', () => {
    const parsed = parsePassengerUnblockResponse({ passengerId: 'p1', status: 'active' });
    assert.equal(parsed.ok, false);
  });

  test('parsePassengerUnblockResponse: válido', () => {
    const parsed = parsePassengerUnblockResponse({ passengerId: 'p1', status: 'active', unblockedAt: new Date(NOW).toISOString() });
    assert.equal(parsed.ok, true);
  });
});

// =======================================================================================================
// Adaptador http contra um `fetch` falso — prova a tradução de status/código em `client.ts`.
// =======================================================================================================

const BASE = 'https://api.exemplo.invalid';

let reply: () => { readonly status: number; readonly body: unknown } = () => ({ status: 200, body: { ok: true, data: {} } });
const realFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = (async () => {
    const { status, body } = reply();
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('http: traduções específicas desta área', () => {
  let port: AdminPassengerPort;
  beforeEach(() => {
    port = createHttpAdminPassengerAdapter(BASE);
  });

  test('POST .../block → 403 own_registration: NÃO é o forbidden genérico de papel', async () => {
    reply = () => ({ status: 403, body: { ok: false, error: { code: 'own_registration', message: 'Ninguém decide sobre o próprio cadastro.' } } });
    const result = await port.block('p1', { reason: REASON }, 'key-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'own_registration' } });
  });

  test('POST .../unblock → 409 passenger_not_blocked: a rota não manda "reason", só "code" — cai no fallback', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'passenger_not_blocked', message: 'não bloqueado' } } });
    const result = await port.unblock('p1', 'key-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'passenger_not_blocked' } });
  });

  test('POST .../block → 400 validation_failed: vira o campo "reason" (sem "fields" no corpo)', async () => {
    reply = () => ({ status: 400, body: { ok: false, error: { code: 'validation_failed', message: 'Informe o motivo (10 a 500 caracteres).' } } });
    const result = await port.block('p1', { reason: 'curto' }, 'key-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'validation', fields: { reason: 'Informe o motivo (10 a 500 caracteres).' } } });
  });

  test('POST .../block → 404 not_found', async () => {
    reply = () => ({ status: 404, body: { ok: false, error: { code: 'not_found', message: 'não encontrado' } } });
    const result = await port.block('p1', { reason: REASON }, 'key-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'not_found' } });
  });

  test('POST .../block → 200: parseia passengerId/status/blockedAt/cancelledTripId', async () => {
    reply = () => ({ status: 200, body: { ok: true, data: { passengerId: 'p1', status: 'blocked', blockedAt: '2026-12-04T12:00:00.000Z', cancelledTripId: 'trip-9' } } });
    const result = ok(await port.block('p1', { reason: REASON }, 'key-1'));
    assert.deepEqual(result, { passengerId: 'p1', status: 'blocked', blockedAt: '2026-12-04T12:00:00.000Z', cancelledTripId: 'trip-9' });
  });

  test('POST .../block → 200 fora do contrato (sem blockedAt): contract_mismatch, nunca dado "quase bom"', async () => {
    reply = () => ({ status: 200, body: { ok: true, data: { passengerId: 'p1', status: 'blocked' } } });
    const result = await port.block('p1', { reason: REASON }, 'key-1');
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });
});
