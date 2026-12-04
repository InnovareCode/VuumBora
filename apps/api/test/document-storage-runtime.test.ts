/**
 * `lib/document-storage-runtime.ts` isolado (F3, 03/12/2026) — mesmo raciocínio de `geo-runtime.test.ts`:
 * cache-aside com TTL, reconstrução do cliente S3 quando `config_version` muda, volta ao `fallback` quando a
 * credencial salva está incompleta, e resiliência a falha do banco.
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createDocumentStorageRuntime } from '../src/lib/document-storage-runtime.js';
import { parseEncryptionKey, encryptSecret } from '../src/lib/secret-box.js';
import { STORAGE_SECRET_AAD } from '../src/lib/operations-settings-seed.js';
import { pool, prepareDatabase, shutdown } from './helpers/harness.js';

const encryptionKey = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));
const silentLog = { warn: () => undefined };
const FALLBACK = null; // ambiente de teste não tem DOCUMENT_STORAGE_DRIVER configurado

let snapshot: Record<string, unknown>;

before(async () => {
  await prepareDatabase();
  snapshot = (await pool.query('SELECT * FROM document_storage_settings WHERE id = 1')).rows[0]!;
});
after(async () => {
  const columns = Object.keys(snapshot).filter((c) => c !== 'id');
  await pool.query(`UPDATE document_storage_settings SET ${columns.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id = 1`, columns.map((c) => snapshot[c]));
  await shutdown();
});

describe('createDocumentStorageRuntime: cache-aside com TTL', () => {
  test('credencial incompleta: fica no fallback (null, igual ao ambiente de teste)', async () => {
    await pool.query('UPDATE document_storage_settings SET bucket = NULL, region = NULL, access_key_id = NULL, secret_access_key_enc = NULL WHERE id = 1');
    let clock = 0;
    const runtime = createDocumentStorageRuntime({ pool, encryptionKey, fallback: FALLBACK, log: silentLog, pollMs: 0, now: () => clock });
    const setup = await runtime.current();
    assert.equal(setup, FALLBACK);
  });

  test('credencial completa: constrói um cliente S3 (kind s3); não releu antes do TTL', async () => {
    let dbReads = 0;
    const countingPool = {
      query: (...args: Parameters<typeof pool.query>) => {
        dbReads += 1;
        return (pool.query as (...a: unknown[]) => unknown)(...args);
      },
    } as typeof pool;

    const encrypted = encryptSecret('segredo-runtime-teste', encryptionKey!, STORAGE_SECRET_AAD);
    await pool.query(
      `UPDATE document_storage_settings SET endpoint = 'https://s3.teste.invalid', region = 'br-se1', bucket = 'bucket-teste', access_key_id = 'AKIATESTE', secret_access_key_enc = $1, force_path_style = true WHERE id = 1`,
      [encrypted],
    );

    let clock = 0;
    const runtime = createDocumentStorageRuntime({ pool: countingPool, encryptionKey, fallback: FALLBACK, log: silentLog, pollMs: 1000, now: () => clock });
    const first = await runtime.current();
    assert.ok(first !== null);
    assert.equal(first!.storage.kind, 's3');
    assert.equal(dbReads, 1);

    clock = 500;
    const stillCached = await runtime.current();
    assert.equal(stillCached, first, 'dentro do TTL: mesmo objeto, sem reconsultar');
    assert.equal(dbReads, 1);

    await pool.query(`UPDATE document_storage_settings SET bucket = 'bucket-trocado' WHERE id = 1`);
    clock = 1500;
    const fresh = await runtime.current();
    assert.notEqual(fresh, first, 'config_version mudou: reconstruiu o cliente');
    assert.equal(fresh!.storage.kind, 's3');
  });

  test('falha do banco mantém o último cliente bom', async () => {
    const encrypted = encryptSecret('segredo-resiliencia', encryptionKey!, STORAGE_SECRET_AAD);
    await pool.query(
      `UPDATE document_storage_settings SET endpoint = 'https://s3.teste.invalid', region = 'br-se1', bucket = 'bucket-resiliencia', access_key_id = 'AKIATESTE', secret_access_key_enc = $1, force_path_style = true WHERE id = 1`,
      [encrypted],
    );
    let clock = 0;
    const brokenAfterFirst = {
      calls: 0,
      query: (...args: Parameters<typeof pool.query>) => {
        brokenAfterFirst.calls += 1;
        if (brokenAfterFirst.calls > 1) throw new Error('banco fora (simulado)');
        return (pool.query as (...a: unknown[]) => unknown)(...args);
      },
    } as unknown as typeof pool & { calls: number };

    const runtime = createDocumentStorageRuntime({ pool: brokenAfterFirst, encryptionKey, fallback: FALLBACK, log: silentLog, pollMs: 100, now: () => clock });
    const good = await runtime.current();
    assert.ok(good !== null);

    clock = 200;
    const stillGood = await runtime.current();
    assert.equal(stillGood, good, 'manteve o cliente anterior apesar da falha do banco');
  });
});
