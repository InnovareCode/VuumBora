/**
 * Limpezas diárias do trabalhador (`runRetentionSweep`, migração 0063): roda com o papel restrito de verdade, apaga só o
 * vencido, não para quando uma limpeza falha e desiste da que outra execução já segura.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { prepararBanco } from '../src/migrate.js';
import { msUntilHourUtc, RETENTION_FUNCTIONS, runRetentionSweep } from '../src/services/retention-sweep-service.js';
import { pool, shutdown } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 3 });
const events: Record<string, unknown>[] = [];
const log = { info: (o: Record<string, unknown>) => void events.push(o), warn: (o: Record<string, unknown>) => void events.push(o) };

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
});
after(async () => {
  await owner.end();
  await shutdown();
});

async function createAccount(ageDays: number, verified: boolean): Promise<string> {
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO accounts (account_type, email, full_name, birth_date, created_at, email_verified_at)
     VALUES ('passenger', $1, 'Teste Limpeza', '1990-01-01', now() - make_interval(days => $2), CASE WHEN $3 THEN now() END) RETURNING id`,
    [`limpeza-${randomUUID()}@exemplo.invalid`, ageDays, verified],
  );
  return rows[0]!.id;
}
const exists = async (table: string, id: unknown) => (await owner.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).rowCount === 1;

describe('purge_identity_leftovers (0063)', () => {
  test('apaga conta nunca confirmada há mais de 7 dias; poupa a recente e a confirmada', async () => {
    const [old, recent, verified] = [await createAccount(8, false), await createAccount(6, false), await createAccount(400, true)];
    await runRetentionSweep({ pool, log }, { batch: 1 });
    assert.deepEqual([await exists('accounts', old), await exists('accounts', recent), await exists('accounts', verified)], [false, true, true]);
  });

  test('conta vencida sob análise do antifraude fica, e não trava a limpeza das outras', async () => {
    const [watched, old] = [await createAccount(9, false), await createAccount(9, false)];
    await owner.query(`INSERT INTO risk_cases (subject_account_id, subject_kind) VALUES ($1, 'passenger')`, [watched]);
    const report = await runRetentionSweep({ pool, log });
    assert.notEqual(report.purge_identity_leftovers, 'failed');
    assert.deepEqual([await exists('accounts', watched), await exists('accounts', old)], [true, false]);
  });

  test('registro de acesso: apaga o de 181 dias e guarda o de 179', async () => {
    const columns = await owner.query<{ id: string }>(
      `INSERT INTO access_log (event, occurred_at) VALUES ('login_failure', now() - interval '181 days'), ('login_failure', now() - interval '179 days') RETURNING id`,
    );
    const [old, recent] = columns.rows.map((r) => r.id);
    await runRetentionSweep({ pool, log });
    assert.deepEqual([await exists('access_log', old), await exists('access_log', recent)], [false, true]);
    await owner.query('DELETE FROM access_log WHERE id = $1', [recent]); // em dois dias venceria e sujaria a contagem de outro teste
  });

  test('EXECUTE só para o papel da API, que segue sem DELETE no registro de acesso', async () => {
    const { rows } = await owner.query(
      `SELECT has_function_privilege('vuumbora_api', 'purge_identity_leftovers(integer)', 'EXECUTE') AS api,
              has_function_privilege('public', 'purge_identity_leftovers(integer)', 'EXECUTE') AS pub,
              has_table_privilege('vuumbora_api', 'access_log', 'DELETE') AS direto`,
    );
    assert.deepEqual(rows[0], { api: true, pub: false, direto: false });
  });
});

describe('runRetentionSweep', () => {
  test('todas as limpezas rodam com o papel restrito e a segunda rodada não tem o que fazer', async () => {
    await runRetentionSweep({ pool, log });
    const second = await runRetentionSweep({ pool, log });
    assert.deepEqual(second, Object.fromEntries(RETENTION_FUNCTIONS.map((fn) => [fn, 0])));
  });

  test('limpeza que outra execução segura é pulada, as outras rodam, e a trava é devolvida', async () => {
    const other = await owner.connect();
    try {
      await other.query(`SELECT pg_advisory_lock(hashtextextended('vuumbora:purge_fare_quotes', 0))`);
      const report = await runRetentionSweep({ pool, log });
      assert.equal(report.purge_fare_quotes, 'skipped');
      assert.equal(report.purge_identity_leftovers, 0);
    } finally {
      await other.query('SELECT pg_advisory_unlock_all()');
      other.release();
    }
    assert.equal((await runRetentionSweep({ pool, log })).purge_fare_quotes, 0);
  });

  test('uma limpeza com erro é registrada e não impede as seguintes', async () => {
    await owner.query('ALTER FUNCTION purge_google_challenges(integer) RENAME TO purge_google_challenges_off');
    try {
      const report = await runRetentionSweep({ pool, log });
      assert.equal(report.purge_google_challenges, 'failed');
      assert.equal(report.purge_identity_leftovers, 0);
      assert.ok(events.some((e) => e['event'] === 'retention_failed' && e['fn'] === 'purge_google_challenges'));
    } finally {
      await owner.query('ALTER FUNCTION purge_google_challenges_off(integer) RENAME TO purge_google_challenges');
    }
  });
});

test('msUntilHourUtc: sempre no futuro, hoje ou amanhã', () => {
  const at = (iso: string) => msUntilHourUtc(7, new Date(iso)) / 3_600_000;
  assert.deepEqual([at('2027-01-01T06:00:00Z'), at('2027-01-01T07:00:00Z'), at('2027-12-31T08:00:00Z')], [1, 24, 23]);
});
