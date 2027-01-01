import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TripId } from '@vuumbora/domain';
import { createSafetyHttpAdapter, raiseAlertWithRetry } from '../src/trip/safety-http';

const TRIP = 'trip-1' as TripId;
const session = { run: <T>(call: (token: string) => Promise<T>) => call('token-de-teste') } as never;

function setup(role: 'passenger' | 'driver', replies: readonly { status: number; body?: unknown }[]) {
  const calls: { url: string; method: string | undefined; key: string | undefined; body: unknown }[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const reply = replies[Math.min(calls.length, replies.length - 1)]!;
    calls.push({ url: String(input), method: init?.method, key: (init?.headers as Record<string, string>)['Idempotency-Key'], body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
  }) as typeof fetch;
  return { calls, port: createSafetyHttpAdapter({ baseUrl: 'https://api.teste.vuumbora.dev', appVersion: '1.2.3', session, fetch: impl, role }) };
}
const OK = { status: 200, body: { ok: true, data: { alertId: 'a1' } } };
const DOWN = { status: 503, body: { ok: false, error: { code: 'unavailable', message: 'x' } } };
const MISSING = { status: 404, body: { ok: false, error: { code: 'not_found', message: 'x' } } };

test('passageiro: POST /v1/trips/:id/sos com chave e posição', async () => {
  const { port, calls } = setup('passenger', [OK]);
  const result = await port.raiseAlert(TRIP, { point: { latitude: -5.8, longitude: -35.2 } }, 'k1');
  assert.ok(result.ok && result.data.alertId === 'a1' && result.origin === 'real');
  assert.deepEqual(calls, [{ url: 'https://api.teste.vuumbora.dev/v1/trips/trip-1/sos', method: 'POST', key: 'k1', body: { point: { latitude: -5.8, longitude: -35.2 } } }]);
});

test('motorista: caminho próprio, e sem posição o corpo vai vazio', async () => {
  const { port, calls } = setup('driver', [OK]);
  assert.ok((await port.raiseAlert(TRIP, {}, 'k1')).ok);
  assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/driver/trips/trip-1/sos');
  assert.deepEqual(calls[0]!.body, {});
});

test('resposta 200 sem alertId nunca vira sucesso', async () => {
  const { port } = setup('passenger', [{ status: 200, body: { ok: true, data: {} } }]);
  assert.equal((await port.raiseAlert(TRIP, {}, 'k1')).ok, false);
});

test('insiste em falha passageira com a mesma chave e o mesmo corpo', async () => {
  const { port, calls } = setup('passenger', [DOWN, DOWN, OK]);
  const waits: number[] = [];
  const result = await raiseAlertWithRetry(port, TRIP, {}, 'k1', async (ms) => void waits.push(ms));
  assert.ok(result.ok);
  assert.deepEqual(waits, [2_000, 5_000]);
  assert.deepEqual(calls.map((call) => call.key), ['k1', 'k1', 'k1']);
});

test('desiste depois de cinco tentativas, e não insiste em recusa definitiva', async () => {
  const down = setup('passenger', [DOWN]);
  assert.equal((await raiseAlertWithRetry(down.port, TRIP, {}, 'k1', async () => undefined)).ok, false);
  assert.equal(down.calls.length, 5);
  const missing = setup('passenger', [MISSING]);
  assert.equal((await raiseAlertWithRetry(missing.port, TRIP, {}, 'k1', async () => undefined)).ok, false);
  assert.equal(missing.calls.length, 1);
});
