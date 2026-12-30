/**
 * Migração 0059 (fatia C1, `docs/plano-login-google.md` §2.2/§2.4): login/cadastro com Google no app do
 * passageiro — vínculo (`account_federated_identities`), desafios de uso único (`google_auth_challenges`)
 * e `delete_account()` apagando os dois. Roda com a credencial de RUNTIME da API (papel restrito,
 * `helpers/runtime-role-env.js`) para provar o que a API de fato consegue/não consegue fazer, e com a
 * credencial DONA só para fixtures e para a prova de rollback num banco descartável.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { after, before, describe, test } from 'node:test';
import { prepararBanco } from '../src/migrate.js';
import { pool, shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(HERE, '..', 'migrations');
const ROLLBACK_PATH = join(HERE, '..', '..', '..', 'docs', 'sql', 'rollback', '0059_down.sql');
const ROLLBACK_0059 = readFileSync(ROLLBACK_PATH, 'utf8');
const FILES = readdirSync(MIGRATIONS_DIR).filter((n) => n.endsWith('.sql')).sort();
const FILE_0059 = FILES.find((f) => f.startsWith('0059_'))!;
const UP_TO_0058 = FILES.filter((f) => f <= '0058_zzz');

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const SCRUB_HASH = () => '$2b$04$' + randomUUID().replace(/-/g, '').padEnd(53, 'x').slice(0, 53);
const randomHash64 = () => createHash('sha256').update(randomUUID()).digest('hex');

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
});
after(async () => {
  await shutdown();
  await owner.end();
});

// ======================================================================
// Round-trip da migração: banco descartável, nunca o da suíte.
// ======================================================================

const baseUrl = new URL(OWNER_DATABASE_URL);
const urlFor = (database: string) => {
  const u = new URL(baseUrl.toString());
  u.pathname = `/${database}`;
  return u.toString();
};
const scratchName = () => `vuumbora_0059_${randomBytes(4).toString('hex')}_test`;

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: urlFor('postgres') });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}
async function inDb<T>(database: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: urlFor(database) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Mesmo catálogo do `migration-runner.test.ts`: relações/ACL, colunas, constraints, funções/ACL, gatilhos, índices, comentários. */
const snapshot = (c: pg.Client) =>
  c.query<{ k: string; v: string }>(`
    SELECT 'rel' AS k, c.relname || ':' || c.relkind::text || ':' || coalesce(c.relacl::text, '') AS v FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
    UNION ALL SELECT 'col', table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '')
      FROM information_schema.columns WHERE table_schema = 'public'
    UNION ALL SELECT 'con', conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
    UNION ALL SELECT 'fn', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || md5(p.prosrc) || ':' || coalesce(p.proacl::text, '')
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    UNION ALL SELECT 'tg', tgrelid::regclass::text || '.' || tgname FROM pg_trigger WHERE NOT tgisinternal
    UNION ALL SELECT 'idx', pg_get_indexdef(i.indexrelid) FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid WHERE c.relnamespace = 'public'::regnamespace
    UNION ALL SELECT 'cmt', c.relname || ':' || coalesce(obj_description(c.oid, 'pg_class'), '') FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
    ORDER BY 1, 2`).then((r) => r.rows);

async function applyFile(c: pg.Client, file: string): Promise<void> {
  await c.query('BEGIN');
  await c.query(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
  await c.query('INSERT INTO schema_migrations (id) VALUES ($1)', [file]);
  await c.query('COMMIT');
}

describe('migração 0059: sobe, desce e sobe de novo', () => {
  test('o schema depois do rollback é IGUAL ao da 0058; delete_account() byte a byte; sobe de novo', async (t) => {
    let canCreate = true;
    try {
      const probe = scratchName();
      await admin((c) => c.query(`CREATE DATABASE "${probe}"`));
      await admin((c) => c.query(`DROP DATABASE "${probe}"`));
    } catch {
      canCreate = false;
    }
    if (!canCreate) return t.skip('a credencial não cria banco neste ambiente');

    const db = scratchName();
    await admin((c) => c.query(`CREATE DATABASE "${db}"`));
    try {
      const before0058 = await inDb(db, async (c) => {
        await c.query(`CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
        for (const f of UP_TO_0058) await applyFile(c, f);
        return snapshot(c);
      });

      await inDb(db, async (c) => {
        await applyFile(c, FILE_0059);

        // Usa de verdade antes de descer: cria conta, vincula o Google, consome um nonce, exclui a conta.
        const account = await c.query<{ id: string }>(
          `INSERT INTO accounts (account_type, email, full_name, birth_date) VALUES ('passenger', 'c1-roundtrip@teste.vuumbora.dev', 'Teste 0059', '1990-01-01') RETURNING id`,
        );
        const accountId = account.rows[0]!.id;
        await c.query(
          `INSERT INTO account_federated_identities (account_id, account_type, provider_subject, email_at_link) VALUES ($1, 'passenger', 'sub-roundtrip', 'c1-roundtrip@teste.vuumbora.dev')`,
          [accountId],
        );
        const hash = randomHash64();
        await c.query(
          `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, expires_at) VALUES ('nonce', 'passenger', $1, now() + interval '4 minutes')`,
          [hash],
        );
        const consumed = await c.query<{ outcome: string }>(`SELECT outcome FROM consume_google_challenge('nonce', $1)`, [hash]);
        assert.equal(consumed.rows[0]!.outcome, 'ok');
        const deleted = await c.query<{ r: string }>(`SELECT delete_account($1, $2) AS r`, [accountId, SCRUB_HASH()]);
        assert.equal(deleted.rows[0]!.r, 'ok');
        assert.equal(
          (await c.query(`SELECT count(*)::int AS n FROM account_federated_identities WHERE account_id = $1`, [accountId])).rows[0]!.n,
          0,
          'a exclusão apagou o vínculo',
        );

        // Desce: schema volta ao exato estado da 0058 (dados não são o que se compara aqui — é só schema).
        await c.query(ROLLBACK_0059);
        assert.deepEqual(await snapshot(c), before0058, 'schema depois do rollback == schema na 0058');
        assert.equal((await c.query(`SELECT to_regclass('public.account_federated_identities') AS r`)).rows[0]!.r, null);
        assert.equal((await c.query(`SELECT to_regclass('public.google_auth_challenges') AS r`)).rows[0]!.r, null);

        // Sobe de novo.
        await applyFile(c, FILE_0059);
        const again = await c.query<{ a: string | null; b: string | null }>(
          `SELECT to_regclass('public.account_federated_identities') AS a, to_regclass('public.google_auth_challenges') AS b`,
        );
        assert.ok(again.rows[0]!.a && again.rows[0]!.b, 'sobe de novo depois do rollback');
      });
    } finally {
      await admin((c) => c.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`)).catch(() => undefined);
    }
  });
});

// ======================================================================
// Integridade e privilégio no banco da suíte (persistente — nada de DROP/rollback aqui).
// ======================================================================

async function passengerAndDriver(): Promise<{ passengerId: string; driverId: string }> {
  return {
    passengerId: await insertAccount(owner, 'passenger', `google-${randomUUID().slice(0, 8)}`),
    driverId: await insertAccount(owner, 'driver', `google-${randomUUID().slice(0, 8)}`),
  };
}

describe('account_federated_identities: um Google por conta, amarrado ao tipo certo', () => {
  test('o MESMO sub vincula um passageiro E um motorista; repetir no MESMO tipo falha (23505)', async () => {
    const { passengerId, driverId } = await passengerAndDriver();
    const sub = `sub-${randomUUID()}`;
    await pool.query(
      `INSERT INTO account_federated_identities (account_id, account_type, provider_subject, email_at_link) VALUES ($1, 'passenger', $2, 'a@teste.vuumbora.dev')`,
      [passengerId, sub],
    );
    await pool.query(
      `INSERT INTO account_federated_identities (account_id, account_type, provider_subject, email_at_link) VALUES ($1, 'driver', $2, 'a@teste.vuumbora.dev')`,
      [driverId, sub],
    );

    const otherPassenger = await insertAccount(owner, 'passenger', `google-${randomUUID().slice(0, 8)}`);
    await assert.rejects(
      pool.query(
        `INSERT INTO account_federated_identities (account_id, account_type, provider_subject, email_at_link) VALUES ($1, 'passenger', $2, 'b@teste.vuumbora.dev')`,
        [otherPassenger, sub],
      ),
      (err: { code?: string; constraint?: string }) => err.code === '23505' && err.constraint === 'afi_provider_subject_key',
    );
  });

  test('uma conta só tem UM vínculo por provedor (23505 afi_account_provider_key)', async () => {
    const { passengerId } = await passengerAndDriver();
    await pool.query(
      `INSERT INTO account_federated_identities (account_id, account_type, provider_subject, email_at_link) VALUES ($1, 'passenger', $2, 'a@teste.vuumbora.dev')`,
      [passengerId, `sub-${randomUUID()}`],
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO account_federated_identities (account_id, account_type, provider_subject, email_at_link) VALUES ($1, 'passenger', $2, 'a2@teste.vuumbora.dev')`,
        [passengerId, `sub-${randomUUID()}`],
      ),
      (err: { code?: string; constraint?: string }) => err.code === '23505' && err.constraint === 'afi_account_provider_key',
    );
  });

  test('account_type precisa bater com o tipo real da conta (23503, FK composta)', async () => {
    const { passengerId } = await passengerAndDriver();
    await assert.rejects(
      pool.query(
        `INSERT INTO account_federated_identities (account_id, account_type, provider_subject, email_at_link) VALUES ($1, 'driver', $2, 'a@teste.vuumbora.dev')`,
        [passengerId, `sub-${randomUUID()}`],
      ),
      (err: { code?: string }) => err.code === '23503',
    );
  });

  test('o papel da API não tem DELETE direto na tabela (42501) — só delete_account_google_data()', async () => {
    await assert.rejects(
      pool.query(`DELETE FROM account_federated_identities`),
      (err: { code?: string }) => err.code === '42501',
    );
  });
});

describe('google_auth_challenges: desafio de uso único e vencimento', () => {
  test('consumo: ok na primeira vez, "used" na segunda, "not_found" para hash inexistente', async () => {
    const hash = randomHash64();
    await pool.query(
      `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, expires_at) VALUES ('nonce', 'passenger', $1, now() + interval '4 minutes')`,
      [hash],
    );
    const first = await pool.query<{ outcome: string }>(`SELECT outcome FROM consume_google_challenge('nonce', $1)`, [hash]);
    assert.equal(first.rows[0]!.outcome, 'ok');
    const second = await pool.query<{ outcome: string }>(`SELECT outcome FROM consume_google_challenge('nonce', $1)`, [hash]);
    assert.equal(second.rows[0]!.outcome, 'used');
    const missing = await pool.query<{ outcome: string }>(`SELECT outcome FROM consume_google_challenge('nonce', $1)`, [randomHash64()]);
    assert.equal(missing.rows[0]!.outcome, 'not_found');
  });

  test('desafio vencido: consumo devolve "expired" e não marca used_at', async () => {
    const hash = randomHash64();
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, expires_at) VALUES ('nonce', 'passenger', $1, now() + interval '4 minutes') RETURNING id`,
      [hash],
    );
    // Vence por SQL direto (credencial dona): envelhece created_at E expires_at pelo MESMO tanto (preserva
    // o TTL que gac_ttl_valid exige) — o teste não espera 5 minutos de verdade.
    await owner.query(
      `UPDATE google_auth_challenges SET created_at = created_at - interval '1 day', expires_at = expires_at - interval '1 day' WHERE id = $1`,
      [inserted.rows[0]!.id],
    );
    const outcome = await pool.query<{ outcome: string }>(`SELECT outcome FROM consume_google_challenge('nonce', $1)`, [hash]);
    assert.equal(outcome.rows[0]!.outcome, 'expired');
    assert.equal((await owner.query(`SELECT used_at FROM google_auth_challenges WHERE id = $1`, [inserted.rows[0]!.id])).rows[0]!.used_at, null);
  });

  test('TTL é imposto pelo banco: nonce acima de 5 minutos recusa (23514 gac_ttl_valid)', async () => {
    await assert.rejects(
      pool.query(
        `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, expires_at) VALUES ('nonce', 'passenger', $1, now() + interval '6 minutes')`,
        [randomHash64()],
      ),
      (err: { code?: string; constraint?: string }) => err.code === '23514' && err.constraint === 'gac_ttl_valid',
    );
  });

  test('ticket de cadastro exige e-mail; ticket de vínculo exige account_id; nonce não aceita subject (23514)', async () => {
    const { passengerId } = await passengerAndDriver();
    await assert.rejects(
      pool.query(
        `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, subject, expires_at) VALUES ('signup', 'passenger', $1, 'sub-x', now() + interval '10 minutes')`,
        [randomHash64()],
      ),
      (err: { code?: string; constraint?: string }) => err.code === '23514' && err.constraint === 'gac_email_required',
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, subject, expires_at) VALUES ('link', 'passenger', $1, 'sub-x', now() + interval '10 minutes')`,
        [randomHash64()],
      ),
      (err: { code?: string; constraint?: string }) => err.code === '23514' && err.constraint === 'gac_account_required',
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, subject, expires_at) VALUES ('nonce', 'passenger', $1, 'sub-x', now() + interval '4 minutes')`,
        [randomHash64()],
      ),
      (err: { code?: string; constraint?: string }) => err.code === '23514' && err.constraint === 'gac_subject_required',
    );
    // Forma válida de 'link' funciona de verdade com o papel restrito.
    const ok = await pool.query(
      `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, subject, account_id, expires_at) VALUES ('link', 'passenger', $1, 'sub-x', $2, now() + interval '10 minutes')`,
      [randomHash64(), passengerId],
    );
    assert.equal(ok.rowCount, 1);
  });

  test('o papel da API não tem DELETE direto na tabela (42501) — só purge_google_challenges()', async () => {
    await assert.rejects(
      pool.query(`DELETE FROM google_auth_challenges`),
      (err: { code?: string }) => err.code === '42501',
    );
  });

  test('purge_google_challenges: apaga só o que está fechado/vencido há mais de 1 dia, funciona com o papel restrito', async () => {
    const old = await pool.query<{ id: string }>(
      `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, expires_at) VALUES ('nonce', 'passenger', $1, now() + interval '4 minutes') RETURNING id`,
      [randomHash64()],
    );
    await owner.query(
      `UPDATE google_auth_challenges SET created_at = created_at - interval '2 days', expires_at = expires_at - interval '2 days' WHERE id = $1`,
      [old.rows[0]!.id],
    );
    const fresh = await pool.query<{ id: string }>(
      `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, expires_at) VALUES ('nonce', 'passenger', $1, now() + interval '4 minutes') RETURNING id`,
      [randomHash64()],
    );

    const purged = await pool.query<{ n: number }>(`SELECT purge_google_challenges(100) AS n`);
    assert.ok(purged.rows[0]!.n >= 1, 'apagou pelo menos o vencido há 2 dias');
    assert.equal((await owner.query(`SELECT 1 FROM google_auth_challenges WHERE id = $1`, [old.rows[0]!.id])).rowCount, 0);
    assert.equal((await owner.query(`SELECT 1 FROM google_auth_challenges WHERE id = $1`, [fresh.rows[0]!.id])).rowCount, 1, 'o que ainda vale fica');
    await owner.query(`DELETE FROM google_auth_challenges WHERE id = $1`, [fresh.rows[0]!.id]);
  });
});

describe('delete_account(): apaga vínculo e ticket de vínculo da conta, de verdade, com o papel restrito', () => {
  test('conta com Google vinculado e um ticket de vínculo pendente: exclusão apaga os dois', async () => {
    const { passengerId } = await passengerAndDriver();
    await pool.query(
      `INSERT INTO account_federated_identities (account_id, account_type, provider_subject, email_at_link) VALUES ($1, 'passenger', $2, 'a@teste.vuumbora.dev')`,
      [passengerId, `sub-${randomUUID()}`],
    );
    const ticket = await pool.query<{ id: string }>(
      `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, subject, account_id, expires_at)
       VALUES ('link', 'passenger', $1, 'sub-x', $2, now() + interval '10 minutes') RETURNING id`,
      [randomHash64(), passengerId],
    );

    const deleted = await pool.query<{ r: string }>(`SELECT delete_account($1, $2) AS r`, [passengerId, SCRUB_HASH()]);
    assert.equal(deleted.rows[0]!.r, 'ok');
    assert.equal((await owner.query(`SELECT count(*)::int AS n FROM account_federated_identities WHERE account_id = $1`, [passengerId])).rows[0]!.n, 0);
    assert.equal((await owner.query(`SELECT 1 FROM google_auth_challenges WHERE id = $1`, [ticket.rows[0]!.id])).rowCount, 0);
  });
});

describe('privilégios: EXECUTE só para o papel certo; access_log aceita os eventos novos', () => {
  test('EXECUTE nas funções novas é só para vuumbora_api, nunca PUBLIC', async () => {
    for (const fn of ['delete_account_google_data(uuid)', 'purge_google_challenges(integer)']) {
      const grants = await owner.query<{ api: boolean; pub: boolean }>(
        `SELECT has_function_privilege('vuumbora_api', $1, 'EXECUTE') AS api, has_function_privilege('public', $1, 'EXECUTE') AS pub`,
        [fn],
      );
      assert.deepEqual(grants.rows[0], { api: true, pub: false }, `${fn}: EXECUTE só para o papel da API`);
    }
  });

  test('access_log aceita os 4 eventos novos do fluxo Google', async () => {
    for (const event of ['google_signin', 'google_signup', 'google_linked', 'google_reauth']) {
      const inserted = await pool.query(`INSERT INTO access_log (event) VALUES ($1)`, [event]);
      assert.equal(inserted.rowCount, 1, event);
    }
  });
});
