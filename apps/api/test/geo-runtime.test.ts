/**
 * `lib/geo-runtime.ts` isolado (F3, 03/12/2026): não é rota — é a peça interna que faz o painel valer sem
 * reiniciar o processo. Prova por unidade, com o banco REAL (sem HTTP): cache-aside com TTL, invalidação por
 * `config_version`, resiliência a falha do banco (mantém o último snapshot bom) e decifra do token.
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createGeoRuntime } from '../src/lib/geo-runtime.js';
import { parseEncryptionKey, encryptSecret } from '../src/lib/secret-box.js';
import { GEO_TOKEN_AAD } from '../src/lib/operations-settings-seed.js';
import type { GeoConfig } from '../src/lib/geo-config.js';
import { pool, prepareDatabase, shutdown } from './helpers/harness.js';

const encryptionKey = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));

const FALLBACK_CONFIG: GeoConfig = {
  mapboxToken: null,
  quoteSigningSecret: 'segredo-de-assinatura-com-32-caracteres!',
  allowTestFares: false,
  searchCacheTtlMs: 0,
  searchPerMinute: 60,
  searchPerDay: 600,
  reversePerMinute: 30,
  reversePerDay: 300,
  quotesPerMinute: 20,
  quotesPerDay: 150,
  quoteSupplyProbePerMinute: 6,
  dailyBudget: { geocoding: 2000, searchbox: 1000, reverse: 1000, directions: 3000 },
  routesIpRateLimitMax: 300,
  mapboxTimeoutMs: 3000,
  directionsProfile: 'driving-traffic',
};

const silentLog = { warn: () => undefined };

let snapshot: Record<string, unknown>;

before(async () => {
  await prepareDatabase();
  snapshot = (await pool.query('SELECT * FROM geo_provider_settings WHERE id = 1')).rows[0]!;
});
after(async () => {
  const columns = Object.keys(snapshot).filter((c) => c !== 'id');
  await pool.query(`UPDATE geo_provider_settings SET ${columns.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id = 1`, columns.map((c) => snapshot[c]));
  await shutdown();
});

describe('createGeoRuntime: cache-aside com TTL', () => {
  test('não consulta o banco antes do TTL vencer; depois, reflete o que mudou', async () => {
    let dbReads = 0;
    const realPool = pool;
    const countingPool = {
      query: (...args: Parameters<typeof realPool.query>) => {
        dbReads += 1;
        return (realPool.query as (...a: unknown[]) => unknown)(...args);
      },
    } as typeof pool;

    let clock = 0;
    const runtime = createGeoRuntime({
      pool: countingPool,
      encryptionKey,
      fallback: { config: FALLBACK_CONFIG, provider: null },
      log: silentLog,
      pollMs: 1000,
      now: () => clock,
    });

    const first = await runtime.current();
    assert.equal(first.config.mapboxTimeoutMs, 3000, 'valor semeado pela migração');
    assert.equal(dbReads, 1);

    await pool.query('UPDATE geo_provider_settings SET timeout_ms = 4321 WHERE id = 1');

    clock = 500; // ainda dentro do TTL de 1000ms
    const stillCached = await runtime.current();
    assert.equal(stillCached.config.mapboxTimeoutMs, 3000, 'não releu o banco: continua com o valor antigo');
    assert.equal(dbReads, 1, 'nenhuma consulta nova dentro do TTL');

    clock = 1500; // passou o TTL
    const fresh = await runtime.current();
    assert.equal(fresh.config.mapboxTimeoutMs, 4321, 'releu o banco e refletiu a mudança, sem reiniciar o processo');
    assert.equal(dbReads, 2);
  });

  test('config_version igual: não reconstrói o snapshot (mesma referência)', async () => {
    let clock = 0;
    const runtime = createGeoRuntime({ pool, encryptionKey, fallback: { config: FALLBACK_CONFIG, provider: null }, log: silentLog, pollMs: 100, now: () => clock });
    const first = await runtime.current();
    clock = 200; // vence o TTL, mas nada mudou no banco
    const second = await runtime.current();
    assert.equal(second, first, 'sem mudança de config_version, o snapshot é o MESMO objeto (limiters/orçamento não resetam à toa)');
  });

  test('token cifrado no banco é decifrado e constrói um provedor; token ausente = provedor null', async () => {
    const encrypted = encryptSecret('pk.runtime.teste', encryptionKey!, GEO_TOKEN_AAD);
    await pool.query('UPDATE geo_provider_settings SET server_token_enc = $1 WHERE id = 1', [encrypted]);

    let clock = 0;
    const runtime = createGeoRuntime({ pool, encryptionKey, fallback: { config: FALLBACK_CONFIG, provider: null }, log: silentLog, pollMs: 0, now: () => clock });
    const withToken = await runtime.current();
    assert.ok(withToken.provider !== null, 'token legível: provedor construído');

    await pool.query('UPDATE geo_provider_settings SET server_token_enc = NULL WHERE id = 1');
    clock = 1; // pollMs=0: qualquer avanço já vence o TTL
    const withoutToken = await runtime.current();
    assert.equal(withoutToken.provider, null, 'sem token: provedor null (igual ao boot sem MAPBOX_SERVER_TOKEN)');
  });

  test('falha do banco mantém o ÚLTIMO snapshot bom (nunca derruba as rotas)', async () => {
    await pool.query('UPDATE geo_provider_settings SET timeout_ms = 7000 WHERE id = 1');
    let clock = 0;
    const brokenAfterFirst = {
      calls: 0,
      query: (...args: Parameters<typeof pool.query>) => {
        brokenAfterFirst.calls += 1;
        if (brokenAfterFirst.calls > 1) throw new Error('banco fora (simulado)');
        return (pool.query as (...a: unknown[]) => unknown)(...args);
      },
    } as unknown as typeof pool & { calls: number };

    const runtime = createGeoRuntime({ pool: brokenAfterFirst, encryptionKey, fallback: { config: FALLBACK_CONFIG, provider: null }, log: silentLog, pollMs: 100, now: () => clock });
    const good = await runtime.current();
    assert.equal(good.config.mapboxTimeoutMs, 7000);

    clock = 200; // vence o TTL; a próxima consulta vai LANÇAR
    const stillGood = await runtime.current();
    assert.equal(stillGood.config.mapboxTimeoutMs, 7000, 'manteve o snapshot anterior apesar da falha do banco');
    assert.equal(stillGood, good, 'nem reconstruiu: é o mesmo objeto de antes');
  });
});
