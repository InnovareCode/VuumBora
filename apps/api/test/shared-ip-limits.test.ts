/**
 * Vários celulares na mesma internet (Wi-Fi da família, CGNAT da operadora) dividem UM endereço: nas rotas com sessão o teto é
 * por conta. Duas contas no MESMO IP (o `call` dos outros testes sorteia um IP por pedido, e por isso não via isto).
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/shared-ip-limits-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prepararBanco } from '../src/migrate.js';
import { shutdown } from './helpers/harness.js';
import { FakeMailbox, makeClient, randomIp, uniqueEmail } from './helpers/identity-kit.js';
import { ensureBaseline } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 2 });
const mailbox = new FakeMailbox();
let app: FastifyInstance;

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

const session = async (type: 'passenger' | 'driver') =>
  (await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(uniqueEmail(`mesma-rede-${type}`), type)).accessToken as string;

const ROUTES = [
  ['driver', 'GET', '/v1/driver/availability'],
  ['driver', 'PUT', '/v1/driver/availability'],
  ['driver', 'GET', '/v1/driver/verification'],
  ['driver', 'POST', `/v1/driver/trips/${randomUUID()}/sos`],
  ['passenger', 'POST', `/v1/trips/${randomUUID()}/sos`],
  ['passenger', 'POST', `/v1/trips/${randomUUID()}/rating`],
  ['passenger', 'GET', '/v1/favorite-driver'],
  ['passenger', 'GET', '/v1/auth/me'],
] as const;

describe('duas contas no mesmo endereço', () => {
  for (const [type, method, url] of ROUTES) {
    test(`${method} ${url.replace(/[0-9a-f-]{36}/, ':id')}: quem passa do teto recebe 429, a vizinha não`, async () => {
      const ip = randomIp();
      const [loud, quiet] = [await session(type), await session(type)];
      const call = async (token: string) =>
        (await app.inject({ method, url, headers: { 'x-forwarded-for': ip, authorization: `Bearer ${token}` }, ...(method === 'GET' ? {} : { payload: {} }) })).statusCode;
      for (let i = 0; i < 3; i++) assert.notEqual(await call(loud), 429, `chamada ${i + 1}`);
      assert.equal(await call(loud), 429);
      for (let i = 0; i < 3; i++) assert.notEqual(await call(quiet), 429, `vizinha, chamada ${i + 1}`);
    });
  }

  test('o SOS tem contador próprio: avaliar até o teto não o bloqueia', async () => {
    const token = await session('passenger');
    const post = async (path: string) =>
      (await app.inject({ method: 'POST', url: `/v1/trips/${randomUUID()}/${path}`, headers: { 'x-forwarded-for': randomIp(), authorization: `Bearer ${token}` }, payload: {} })).statusCode;
    for (let i = 0; i < 3; i++) await post('rating');
    assert.equal(await post('rating'), 429);
    assert.notEqual(await post('sos'), 429);
  });
});
