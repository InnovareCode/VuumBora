/**
 * `services/push-notification-service.ts` (M5, fatia C13) — `sendToTokens` (envio, dado o conjunto de
 * tokens já lido do banco) com FCM e OAuth FALSOS (`deps.fetchImpl`): sem Postgres, sem rede de verdade.
 * Mesmo padrão de "sem `./helpers/setup.js`" de `geo-budget.test.ts` (regra pura o bastante para não
 * precisar do banco) — a parte que LÊ o banco (`sendPushToAccount`, `findPushTokensForAccount`) fica para
 * um teste de integração à parte (fora desta rodada: ver o handoff do C13).
 */
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, test } from 'node:test';
import type { PushConfig } from '../src/lib/push-config.js';
import { resetPushAccessTokenCacheForTest, sendToTokens, type PushPayload } from '../src/services/push-notification-service.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SERVICE_ACCOUNT: PushConfig = {
  projectId: 'vuumbora-push-test',
  clientEmail: 'push@vuumbora-push-test.iam.gserviceaccount.com',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
};

const PAYLOAD: PushPayload = {
  channelId: 'corrida-nova',
  tag: 'corrida-nova',
  title: 'Nova corrida disponível',
  body: 'Toque para ver os detalhes.',
  data: { type: 'ride_new_offer', offerId: 'offer-1' },
  priority: 'high',
  ttlSeconds: 15,
};

interface FakeCall { readonly url: string; readonly init: RequestInit }

/** Servidor FCM/OAuth falso: devolve um token de acesso fixo e, para cada envio, a resposta roteirizada por token. */
function fakeFetch(sendOutcomeByToken: Record<string, { status: number; body: unknown }>, calls: FakeCall[]): typeof fetch {
  return (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    if (url.includes('oauth2.googleapis.com')) {
      return new Response(JSON.stringify({ access_token: 'fake-access-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('fcm.googleapis.com')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { message: { token: string } };
      const outcome = sendOutcomeByToken[body.message.token] ?? { status: 200, body: { name: 'projects/x/messages/1' } };
      return new Response(JSON.stringify(outcome.body), { status: outcome.status });
    }
    throw new Error(`fakeFetch: URL inesperada ${url}`);
  }) as unknown as typeof fetch;
}

describe('sendToTokens', () => {
  test('sucesso: chama o OAuth uma vez e o FCM uma vez por token, com Bearer e sem vazar o token no corpo do log', async () => {
    resetPushAccessTokenCacheForTest();
    const calls: FakeCall[] = [];
    const warnings: unknown[] = [];
    await sendToTokens(
      SERVICE_ACCOUNT,
      [{ platform: 'android', pushToken: 'tok-1' }, { platform: 'android', pushToken: 'tok-2' }],
      { ...PAYLOAD, imageUrl: 'https://api.teste/foto.jpg' },
      { warn: (obj) => warnings.push(obj) },
      { fetchImpl: fakeFetch({}, calls) },
    );
    assert.deepEqual(warnings, []);
    const oauthCalls = calls.filter((c) => c.url.includes('oauth2'));
    const fcmCalls = calls.filter((c) => c.url.includes('fcm.googleapis.com'));
    assert.equal(oauthCalls.length, 1, 'o token de acesso é CACHEADO entre envios do mesmo lote');
    assert.equal(fcmCalls.length, 2);
    for (const call of fcmCalls) {
      assert.equal((call.init.headers as Record<string, string>)['authorization'], 'Bearer fake-access-token');
      const sent = JSON.parse(String(call.init.body)) as { message: { android: { priority: string; ttl: string; notification: { channel_id: string; tag: string; image?: string } } } };
      assert.equal(sent.message.android.notification.image, 'https://api.teste/foto.jpg');
      assert.equal(sent.message.android.priority, 'high');
      assert.equal(sent.message.android.ttl, '15s');
      assert.equal(sent.message.android.notification.channel_id, 'corrida-nova');
      assert.equal(sent.message.android.notification.tag, 'corrida-nova');
    }
  });

  test('token UNREGISTERED: apaga (terceiro gatilho do aceite) e NÃO loga warning', async () => {
    resetPushAccessTokenCacheForTest();
    const calls: FakeCall[] = [];
    const warnings: Record<string, unknown>[] = [];
    const deleted: string[] = [];
    await sendToTokens(
      SERVICE_ACCOUNT,
      [{ platform: 'ios', pushToken: 'tok-morto' }],
      PAYLOAD,
      { warn: (obj) => warnings.push(obj) },
      {
        fetchImpl: fakeFetch({ 'tok-morto': { status: 404, body: { error: { status: 'UNREGISTERED' } } } }, calls),
        deleteInvalidToken: async (token) => { deleted.push(token); },
      },
    );
    // `invalid_token` não gera warning (é o caminho esperado de limpeza) — só `error` gera.
    assert.deepEqual(warnings, []);
    assert.deepEqual(deleted, ['tok-morto']);
  });

  test('FCM fora do ar (500): loga `push_send_failed`, sem o token no log', async () => {
    resetPushAccessTokenCacheForTest();
    const calls: FakeCall[] = [];
    const warnings: Record<string, unknown>[] = [];
    await sendToTokens(
      SERVICE_ACCOUNT,
      [{ platform: 'android', pushToken: 'tok-3' }],
      PAYLOAD,
      { warn: (obj) => warnings.push(obj) },
      { fetchImpl: fakeFetch({ 'tok-3': { status: 500, body: { error: 'internal' } } }, calls) },
    );
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0]!['event'], 'push_send_failed');
    assert.ok(!JSON.stringify(warnings).includes('tok-3'), 'o token nunca aparece no log');
  });

  test('falha de rede: nunca lança (best-effort) — a corrida nunca trava por causa do push', async () => {
    resetPushAccessTokenCacheForTest();
    const warnings: unknown[] = [];
    const throwingFetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    await assert.doesNotReject(
      sendToTokens(SERVICE_ACCOUNT, [{ platform: 'android', pushToken: 'tok-4' }], PAYLOAD, { warn: (obj) => warnings.push(obj) }, { fetchImpl: throwingFetch }),
    );
    assert.equal(warnings.length, 1);
  });
});
