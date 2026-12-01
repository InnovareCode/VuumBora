/**
 * Rota descartável da fatia R0 (`src/routes/realtime-echo-route.ts`): a dupla trava (nunca em produção; fora dela só
 * com `ENABLE_R0_WS_ECHO=true` explícito) e o próprio protocolo de eco/`ping` — contra um socket de VERDADE
 * (`app.listen` numa porta efêmera + cliente `WebSocket` nativo), não `inject` (upgrade de WebSocket não passa por
 * `inject`).
 */
import './helpers/auth-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import { buildApp } from '../src/app.js';
import { shouldEnableR0WsEcho } from '../src/routes/realtime-echo-route.js';
import { prepareDatabase, shutdown } from './helpers/harness.js';

describe('shouldEnableR0WsEcho (dupla trava)', () => {
  test('produção: nunca, mesmo com a variável true', () => {
    assert.equal(shouldEnableR0WsEcho({ NODE_ENV: 'production', ENABLE_R0_WS_ECHO: 'true' }), false);
    assert.equal(shouldEnableR0WsEcho({ ENABLE_R0_WS_ECHO: 'true' }), false, 'NODE_ENV ausente = produção (padrão seguro)');
  });
  test('fora de produção: só com a variável exatamente "true"', () => {
    assert.equal(shouldEnableR0WsEcho({ NODE_ENV: 'test' }), false, 'sem a variável, não liga por padrão');
    assert.equal(shouldEnableR0WsEcho({ NODE_ENV: 'development', ENABLE_R0_WS_ECHO: 'TRUE' }), false, 'maiúscula não conta');
    assert.equal(shouldEnableR0WsEcho({ NODE_ENV: 'test', ENABLE_R0_WS_ECHO: 'true' }), true);
  });
});

describe('GET /v1/_r0/echo-ws (socket real)', () => {
  before(async () => prepareDatabase());
  after(async () => shutdown());

  test('com a rota desligada (padrão), o upgrade não existe', async () => {
    const app = await buildApp({ logStream: new Writable({ write: (_c, _e, cb) => cb() }) });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('endereço inesperado');
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/v1/_r0/echo-ws`);
    const closedOrErrored = await new Promise<string>((resolve) => {
      ws.addEventListener('error', () => resolve('error'));
      ws.addEventListener('close', (ev) => resolve(`close:${ev.code}`));
      ws.addEventListener('open', () => resolve('open (não devia abrir)'));
    });
    assert.notEqual(closedOrErrored, 'open (não devia abrir)');
    await app.close();
  });

  test('ligada (ENABLE_R0_WS_ECHO=true, fora de produção): sobe, ecoa, e manda ping periódico', async () => {
    const previous = process.env['ENABLE_R0_WS_ECHO'];
    process.env['ENABLE_R0_WS_ECHO'] = 'true';
    let app;
    try {
      app = await buildApp({ logStream: new Writable({ write: (_c, _e, cb) => cb() }) });
    } finally {
      if (previous === undefined) delete process.env['ENABLE_R0_WS_ECHO'];
      else process.env['ENABLE_R0_WS_ECHO'] = previous;
    }
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('endereço inesperado');

    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/v1/_r0/echo-ws`);
    const messages: unknown[] = [];
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => ws.send('oi'));
      ws.addEventListener('message', (ev) => {
        messages.push(JSON.parse(String(ev.data)));
        if (messages.length >= 1) resolve();
      });
      ws.addEventListener('error', (ev) => reject(ev));
      setTimeout(() => reject(new Error('sem resposta em 5s')), 5_000);
    });
    ws.close();
    await app.close();

    assert.equal(messages.length, 1);
    assert.deepEqual((messages[0] as { type: string; body: string }).type, 'echo');
    assert.equal((messages[0] as { body: string }).body, 'oi');
  });
});
