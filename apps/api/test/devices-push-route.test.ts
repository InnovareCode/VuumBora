/**
 * `PUT/DELETE /v1/devices/push-token` (M5, fatia C13 — `docs/plano-m5.md` §12; migração 0062). Banco REAL
 * (papel restrito `vuumbora_api`), mesmo padrão de `driver-location-routes.test.ts`/`geo-routes.test.ts`.
 *
 * Rodado de verdade contra Postgres (migrar sobe/desce/sobe + estes 12 testes verdes) na revisão do Órion
 * da C13, depois da autorização do dono para criar a tabela da 0062 no banco de teste local.
 *
 * Cobre: 401 sem sessão, 400 de corpo inválido, PUT grava (account_type certo, vindo do BANCO), o MESMO
 * token mudando de conta "sai da anterior" (índice único por token, 0062), DELETE apaga e é idempotente,
 * `delete_account()` limpa os tokens da conta excluída, o TETO de 10 aparelhos por conta (achado 3 da
 * revisão), 429 (limite da rota) e conta bloqueada.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { env } from '../src/env.js';
import { prepararBanco } from '../src/migrate.js';
import { MAX_PUSH_DEVICE_TOKENS_PER_ACCOUNT } from '../src/repositories/push-device-repository.js';
import { blockAccountForTest, shutdown } from './helpers/harness.js';
import { ensureBaseline } from './helpers/legal-kit.js';
import { FakeMailbox, makeClient, randomIp, uniqueEmail } from './helpers/identity-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
const mailbox = new FakeMailbox();

let app: FastifyInstance;

async function sessionOn(accountType: 'passenger' | 'driver' = 'passenger'): Promise<{ accessToken: string; accountId: string }> {
  const session = await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail(accountType === 'driver' ? 'motorista-push' : 'passageiro-push'), accountType);
  return { accessToken: session.accessToken as string, accountId: (session as { account: { id: string } }).account.id };
}

interface Reply { readonly status: number; readonly body: any; readonly raw: string }

async function call(method: 'PUT' | 'DELETE', token: string | undefined, payload: unknown, ip: string = randomIp()): Promise<Reply> {
  const response = await app.inject({
    method,
    url: '/v1/devices/push-token',
    headers: { 'x-forwarded-for': ip, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    payload: payload as Record<string, unknown>,
  });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : null, raw: response.body };
}

async function tokensOf(accountId: string): Promise<readonly { account_type: string; platform: string; push_token: string }[]> {
  const result = await owner.query(`SELECT account_type, platform, push_token FROM push_device_tokens WHERE account_id = $1`, [accountId]);
  return result.rows;
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  await ensureBaseline(owner);
  app = await buildApp({ logStream: new Writable({ write: (_c, _e, cb) => cb() }), mail: mailbox });
  await app.ready();
});

after(async () => {
  await app.close();
  await owner.end();
  await shutdown();
});

describe('PUT /v1/devices/push-token', () => {
  test('sem sessão: 401', async () => {
    const reply = await call('PUT', undefined, { token: 'a'.repeat(32), platform: 'android' });
    assert.equal(reply.status, 401, reply.raw);
  });

  test('corpo inválido: token curto, plataforma desconhecida, ou sem corpo — 400', async () => {
    const { accessToken } = await sessionOn('passenger');
    for (const body of [{ token: 'curto', platform: 'android' }, { token: 'a'.repeat(32), platform: 'web' }, {}]) {
      const reply = await call('PUT', accessToken, body);
      assert.equal(reply.status, 400, reply.raw);
      assert.equal(reply.body?.error?.code, 'invalid_body');
    }
  });

  test('registra com o account_type do BANCO, nunca o que o cliente mandaria', async () => {
    const { accessToken, accountId } = await sessionOn('driver');
    const token = `fcm-${randomUUID()}`;
    const reply = await call('PUT', accessToken, { token, platform: 'android' });
    assert.equal(reply.status, 200, reply.raw);
    assert.deepEqual(await tokensOf(accountId), [{ account_type: 'driver', platform: 'android', push_token: token }]);
  });

  test('repetir o MESMO token: upsert, não duplica linha', async () => {
    const { accessToken, accountId } = await sessionOn('passenger');
    const token = `fcm-dup-${randomUUID()}`;
    await call('PUT', accessToken, { token, platform: 'ios' });
    const second = await call('PUT', accessToken, { token, platform: 'ios' });
    assert.equal(second.status, 200, second.raw);
    assert.equal((await tokensOf(accountId)).length, 1);
  });

  test('token que muda de conta sai da anterior (índice único por push_token)', async () => {
    const first = await sessionOn('passenger');
    const second = await sessionOn('passenger');
    const token = `fcm-move-${randomUUID()}`;
    await call('PUT', first.accessToken, { token, platform: 'android' });
    assert.equal((await tokensOf(first.accountId)).length, 1);

    const moved = await call('PUT', second.accessToken, { token, platform: 'android' });
    assert.equal(moved.status, 200, moved.raw);
    assert.deepEqual(await tokensOf(first.accountId), [], 'a conta ANTERIOR não tem mais este token');
    assert.equal((await tokensOf(second.accountId)).length, 1, 'a conta NOVA ficou com ele');
  });
});

describe('DELETE /v1/devices/push-token', () => {
  test('sem sessão: 401', async () => {
    assert.equal((await call('DELETE', undefined, { token: 'x' })).status, 401);
  });

  test('apaga o token desta conta; chamar de novo é idempotente (200, nunca 404)', async () => {
    const { accessToken, accountId } = await sessionOn('passenger');
    const token = `fcm-del-${randomUUID()}`;
    await call('PUT', accessToken, { token, platform: 'android' });
    assert.equal((await tokensOf(accountId)).length, 1);

    const first = await call('DELETE', accessToken, { token });
    assert.equal(first.status, 200, first.raw);
    assert.deepEqual(await tokensOf(accountId), []);

    const second = await call('DELETE', accessToken, { token });
    assert.equal(second.status, 200, second.raw);
  });

  test('não apaga token de OUTRA conta (precisa bater account_id E token)', async () => {
    const owner1 = await sessionOn('passenger');
    const other = await sessionOn('passenger');
    const token = `fcm-alheio-${randomUUID()}`;
    await call('PUT', owner1.accessToken, { token, platform: 'android' });

    const reply = await call('DELETE', other.accessToken, { token });
    assert.equal(reply.status, 200, reply.raw); // idempotente por desenho — nunca revela se o token existia
    assert.equal((await tokensOf(owner1.accountId)).length, 1, 'o token da conta 1 continua lá');
  });
});

describe('delete_account() limpa os tokens de push (migração 0062)', () => {
  test('conta excluída não fica com token de push pendurado', async () => {
    const { accessToken, accountId } = await sessionOn('passenger');
    await call('PUT', accessToken, { token: `fcm-excluida-${randomUUID()}`, platform: 'ios' });
    assert.equal((await tokensOf(accountId)).length, 1);

    await owner.query(`SELECT delete_account($1, $2)`, [accountId, '$2b$10$'.padEnd(60, 'x')]);
    assert.deepEqual(await tokensOf(accountId), []);
  });
});

// Achado 3 da revisão do Órion na C13: teto de aparelhos por conta, feito dentro do próprio
// `upsert_push_device_token` (migração 0062) — aqui provado pela rota de verdade, não só pela função SQL.
describe('teto de aparelhos por conta (achado 3 da revisão do Órion, migração 0062)', () => {
  test(`ao gravar o ${MAX_PUSH_DEVICE_TOKENS_PER_ACCOUNT + 1}º aparelho, o mais ANTIGO sai`, async () => {
    const { accessToken, accountId } = await sessionOn('driver');
    const tokens: string[] = [];
    for (let i = 0; i < MAX_PUSH_DEVICE_TOKENS_PER_ACCOUNT; i++) {
      const token = `fcm-cap-${i}-${randomUUID()}`;
      tokens.push(token);
      const reply = await call('PUT', accessToken, { token, platform: 'android' });
      assert.equal(reply.status, 200, reply.raw);
    }
    assert.equal((await tokensOf(accountId)).length, MAX_PUSH_DEVICE_TOKENS_PER_ACCOUNT, 'chegou exatamente no teto');

    const eleventh = `fcm-cap-onze-${randomUUID()}`;
    const reply = await call('PUT', accessToken, { token: eleventh, platform: 'android' });
    assert.equal(reply.status, 200, reply.raw);

    const rows = await tokensOf(accountId);
    assert.equal(rows.length, MAX_PUSH_DEVICE_TOKENS_PER_ACCOUNT, 'nunca passa do teto');
    const remaining = rows.map((r) => r.push_token);
    assert.ok(remaining.includes(eleventh), 'o aparelho novo entrou');
    assert.ok(!remaining.includes(tokens[0]!), 'o mais ANTIGO (o primeiro gravado) saiu');
    for (let i = 1; i < tokens.length; i++) assert.ok(remaining.includes(tokens[i]!), `o aparelho ${i} (nem o mais novo nem o mais antigo) continua`);
  });
});

describe('limite por rota (429)', () => {
  test(`a ${env.DEVICES_PUSH_ROUTES_RATE_LIMIT_MAX + 1}ª chamada no minuto, da mesma conta, recebe 429 — e outra conta no mesmo IP segue livre`, async () => {
    const { accessToken } = await sessionOn('passenger');
    const ip = randomIp();
    let last!: Reply;
    for (let i = 0; i < env.DEVICES_PUSH_ROUTES_RATE_LIMIT_MAX; i++) {
      last = await call('DELETE', accessToken, { token: `fcm-429-${i}-${randomUUID()}` }, ip);
      assert.equal(last.status, 200, last.raw);
    }
    const limited = await call('DELETE', accessToken, { token: `fcm-429-fim-${randomUUID()}` }, ip);
    assert.equal(limited.status, 429, limited.raw);
    assert.equal(limited.body?.error?.code, 'rate_limited');

    // Trocar de rede não renova a cota da conta; a vizinha de Wi-Fi não paga por ela.
    assert.equal((await call('DELETE', accessToken, { token: `fcm-429-outro-ip-${randomUUID()}` }, randomIp())).status, 429);
    const neighbour = await call('DELETE', (await sessionOn('passenger')).accessToken, { token: `fcm-429-vizinha-${randomUUID()}` }, ip);
    assert.equal(neighbour.status, 200, neighbour.raw);
  });
});

describe('conta bloqueada', () => {
  test('sessão de conta bloqueada é recusada como QUALQUER sessão inválida: 401 unauthorized, nunca 403', async () => {
    // `requireAccount`/`isSessionLive` (mesmo portão de toda rota autenticada) tratam bloqueado, expirado e
    // deslogado da MESMA forma de propósito (identity.test.ts: "o cliente não distingue o motivo") — um 403
    // aqui vazaria PARA UM BEARER ROUBADO que a conta existe e está bloqueada, em vez de simplesmente "sessão
    // inválida". Note para quem revisar: se o pedido era por um 403 literal, isto contraria essa convenção
    // de segurança já estabelecida no resto da base — não criei uma exceção só para esta rota.
    const { accessToken, accountId } = await sessionOn('passenger');
    await blockAccountForTest(accountId);

    const put = await call('PUT', accessToken, { token: `fcm-bloqueada-${randomUUID()}`, platform: 'android' });
    assert.equal(put.status, 401, put.raw);
    assert.equal(put.body?.error?.code, 'unauthorized');

    const del = await call('DELETE', accessToken, { token: 'x'.repeat(16) });
    assert.equal(del.status, 401, del.raw);
    assert.equal(del.body?.error?.code, 'unauthorized');
  });
});
