/**
 * Migração 0069 (Configurações > Backup, docs/contrato-admin-backup.md §"Tabelas"): as regras que o BANCO
 * garante por desenho, fora do privilégio do papel restrito (que é `runtime-role.test.ts`). Roda com a
 * credencial DONA — estas regras valem até para ela.
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createAdmin, pool, prepareDatabase, shutdown } from './helpers/harness.js';

before(prepareDatabase);
after(shutdown);

type Failure = { code?: string; constraint?: string };
async function rejectsWith(promise: Promise<unknown>, code: string, constraint?: string): Promise<void> {
  await assert.rejects(promise, (err: Failure) => {
    assert.equal(err.code, code, `SQLSTATE esperado ${code}, veio ${err.code}`);
    if (constraint !== undefined) assert.equal(err.constraint, constraint);
    return true;
  });
}

describe('0069 (backup): singletons semeados', () => {
  test('backup_service nasce SEM chave (o serviço preenche depois)', async () => {
    const row = await pool.query(`SELECT public_key, key_id, heartbeat_at FROM backup_service WHERE id = 1`);
    assert.equal(row.rows[0]!.public_key, null);
    assert.equal(row.rows[0]!.key_id, null);
    assert.equal(row.rows[0]!.heartbeat_at, null);
  });

  test('backup_settings nasce DESLIGADA, com os padrões do contrato', async () => {
    const row = await pool.query(
      `SELECT enabled, hour_local, retention_days, alert_after_hours, include_documents FROM backup_settings WHERE id = 1`,
    );
    assert.deepEqual(row.rows[0], {
      enabled: false, hour_local: 3, retention_days: 14, alert_after_hours: 36, include_documents: true,
    });
  });

  test('backup_google_connection nasce "disconnected"', async () => {
    const row = await pool.query(`SELECT status FROM backup_google_connection WHERE id = 1`);
    assert.equal(row.rows[0]!.status, 'disconnected');
  });

  test('só pode existir a linha id=1 (singleton) nas três tabelas', async () => {
    await rejectsWith(pool.query(`INSERT INTO backup_service (id) VALUES (2)`), '23514', 'backup_service_singleton');
    await rejectsWith(pool.query(`INSERT INTO backup_settings (id) VALUES (2)`), '23514', 'backup_settings_singleton');
    await rejectsWith(pool.query(`INSERT INTO backup_google_connection (id) VALUES (2)`), '23514', 'backup_google_connection_singleton');
  });
});

describe('0069 (backup): CHECKs de faixa de backup_settings', () => {
  test('hour_local, retention_days e alert_after_hours recusam fora da faixa do contrato', async () => {
    await rejectsWith(pool.query(`UPDATE backup_settings SET hour_local = 24 WHERE id = 1`), '23514', 'backup_settings_hour_local_range');
    await rejectsWith(pool.query(`UPDATE backup_settings SET hour_local = -1 WHERE id = 1`), '23514', 'backup_settings_hour_local_range');
    await rejectsWith(pool.query(`UPDATE backup_settings SET retention_days = 0 WHERE id = 1`), '23514', 'backup_settings_retention_days_range');
    await rejectsWith(pool.query(`UPDATE backup_settings SET retention_days = 366 WHERE id = 1`), '23514', 'backup_settings_retention_days_range');
    await rejectsWith(pool.query(`UPDATE backup_settings SET alert_after_hours = 24 WHERE id = 1`), '23514', 'backup_settings_alert_after_hours_range');
    await rejectsWith(pool.query(`UPDATE backup_settings SET alert_after_hours = 721 WHERE id = 1`), '23514', 'backup_settings_alert_after_hours_range');
  });

  test('settings_mac só aceita hex de 64 (formato do HMAC-SHA256, §"Assinatura")', async () => {
    await rejectsWith(
      pool.query(`UPDATE backup_settings SET settings_mac = 'zzzz' WHERE id = 1`),
      '23514', 'backup_settings_mac_format',
    );
    await rejectsWith(
      pool.query(`UPDATE backup_settings SET settings_mac = $1 WHERE id = 1`, ['a'.repeat(63)]),
      '23514', 'backup_settings_mac_format',
    );
    await pool.query(`UPDATE backup_settings SET settings_mac = $1 WHERE id = 1`, ['a'.repeat(64)]);
    await pool.query(`UPDATE backup_settings SET settings_mac = NULL WHERE id = 1`);
  });

  test('a chave de backup (lacrada), a impressão e a data nascem e morrem juntas', async () => {
    await rejectsWith(
      pool.query(`UPDATE backup_settings SET backup_key_sealed = 'v1.x' WHERE id = 1`),
      '23514', 'backup_settings_key_consistent',
    );
    await pool.query(
      `UPDATE backup_settings SET backup_key_sealed = 'v1.x', backup_key_fingerprint = '0123abcd', backup_key_created_at = now() WHERE id = 1`,
    );
    await rejectsWith(
      pool.query(`UPDATE backup_settings SET backup_key_fingerprint = 'ZZZZZZZZ' WHERE id = 1`),
      '23514', 'backup_settings_key_fingerprint_format',
    );
    await pool.query(`UPDATE backup_settings SET backup_key_sealed = NULL, backup_key_fingerprint = NULL, backup_key_created_at = NULL WHERE id = 1`);
  });
});

describe('0069 (backup): backup_requests', () => {
  let adminId: string;
  before(async () => {
    adminId = (await createAdmin('dono', `backup-db-${randomUUID().slice(0, 8)}`)).id;
  });

  test('no máximo um pedido ABERTO por kind (índice único parcial)', async () => {
    const first = await pool.query<{ id: string }>(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1) RETURNING id`, [adminId]);
    await rejectsWith(
      pool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1)`, [adminId]),
      '23505', 'backup_requests_one_open_per_kind',
    );
    // Terminado (done/failed), o próximo do mesmo kind já pode nascer.
    await pool.query(
      `UPDATE backup_requests SET status = 'running', started_at = clock_timestamp() WHERE id = $1`,
      [first.rows[0]!.id],
    );
    await pool.query(
      `UPDATE backup_requests SET status = 'done', finished_at = clock_timestamp() WHERE id = $1`,
      [first.rows[0]!.id],
    );
    const second = await pool.query<{ id: string }>(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1) RETURNING id`, [adminId]);
    await pool.query(`DELETE FROM backup_requests WHERE id = ANY($1)`, [[first.rows[0]!.id, second.rows[0]!.id]]);
  });

  test('a forma de cada status é travada (timeline shape) — mesmo para a credencial dona', async () => {
    const created = await pool.query<{ id: string }>(`INSERT INTO backup_requests (kind, requested_by) VALUES ('verify', $1) RETURNING id`, [adminId]);
    const id = created.rows[0]!.id;
    // "running" sem started_at não existe.
    await rejectsWith(pool.query(`UPDATE backup_requests SET status = 'running' WHERE id = $1`, [id]), '23514', 'backup_requests_timeline_shape');
    // "failed" sem error_code não existe.
    await rejectsWith(
      pool.query(
        `UPDATE backup_requests SET status = 'failed', started_at = clock_timestamp(), finished_at = clock_timestamp() WHERE id = $1`,
        [id],
      ),
      '23514', 'backup_requests_timeline_shape',
    );
    await rejectsWith(
      pool.query(`UPDATE backup_requests SET error_code = 'rota_inventada' WHERE id = $1`, [id]),
      '23514', 'backup_requests_error_code_valid',
    );
    await pool.query(`DELETE FROM backup_requests WHERE id = $1`, [id]);
  });

  test('"settings_untrusted" é um error_code válido (serviço recusa segredo sem assinatura, §"Assinatura")', async () => {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO backup_requests (kind, requested_by, status, started_at, finished_at, error_code) VALUES ('run', $1, 'failed', clock_timestamp(), clock_timestamp(), 'settings_untrusted') RETURNING id`,
      [adminId],
    );
    await pool.query(`DELETE FROM backup_requests WHERE id = $1`, [created.rows[0]!.id]);
  });

  test('kind fora do catálogo do contrato é recusado', async () => {
    await rejectsWith(
      pool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('apagar_tudo', $1)`, [adminId]),
      '23514', 'backup_requests_kind_valid',
    );
  });

  test('requested_by precisa existir em admin_users (FK por desenho, não por confiança no código)', async () => {
    await rejectsWith(
      pool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1)`, [randomUUID()]),
      '23503',
    );
  });

  test('file_id aponta para o catálogo (backup_files.drive_id) e some (SET NULL) se o arquivo sair do catálogo', async () => {
    const file = await pool.query<{ id: string }>(
      `INSERT INTO backup_files (drive_id, name, created_at) VALUES ($1, 'vuumbora-teste.vbk', now()) RETURNING id`,
      [`drive-${randomUUID()}`],
    );
    const driveId = (await pool.query<{ drive_id: string }>(`SELECT drive_id FROM backup_files WHERE id = $1`, [file.rows[0]!.id])).rows[0]!.drive_id;
    const req = await pool.query<{ id: string }>(
      `INSERT INTO backup_requests (kind, requested_by, file_id) VALUES ('verify', $1, $2) RETURNING id`,
      [adminId, driveId],
    );
    await pool.query(`DELETE FROM backup_files WHERE id = $1`, [file.rows[0]!.id]);
    assert.equal((await pool.query(`SELECT file_id FROM backup_requests WHERE id = $1`, [req.rows[0]!.id])).rows[0]!.file_id, null);
    await pool.query(`DELETE FROM backup_requests WHERE id = $1`, [req.rows[0]!.id]);
  });
});

describe('0069 (backup): backup_runs, backup_files e backup_alerts', () => {
  test('backup_runs: a forma de cada status é travada, e o detalhe do erro tem teto de 300 caracteres', async () => {
    await rejectsWith(
      pool.query(`INSERT INTO backup_runs (kind, trigger, status, started_at) VALUES ('copy', 'scheduled', 'failed', now())`),
      '23514', 'backup_runs_timeline_shape',
    );
    await rejectsWith(
      pool.query(
        `INSERT INTO backup_runs (kind, trigger, status, started_at, finished_at, error_detail)
         VALUES ('copy', 'scheduled', 'failed', now(), now(), $1)`,
        ['x'.repeat(301)],
      ),
      '23514', 'backup_runs_error_detail_len',
    );
  });

  test('backup_runs: "settings_untrusted" é error_code válido (agendador registra a recusa de assinatura no histórico)', async () => {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO backup_runs (kind, trigger, status, started_at, finished_at, error_code, error_detail)
       VALUES ('copy', 'scheduled', 'failed', now(), now(), 'settings_untrusted', 'teste') RETURNING id`,
    );
    await pool.query(`DELETE FROM backup_runs WHERE id = $1`, [created.rows[0]!.id]);
  });

  test('backup_files: key_fingerprint NULL (formato antigo) é aceito; fora do formato hex de 8 é recusado', async () => {
    const driveId = `drive-${randomUUID()}`;
    await pool.query(`INSERT INTO backup_files (drive_id, name, created_at) VALUES ($1, 'legado.vbk', now())`, [driveId]);
    await rejectsWith(
      pool.query(
        `INSERT INTO backup_files (drive_id, name, created_at, key_fingerprint) VALUES ($1, 'novo.vbk', now(), 'zzzzzzzz')`,
        [`drive-${randomUUID()}`],
      ),
      '23514', 'backup_files_key_fingerprint_format',
    );
    await pool.query(`DELETE FROM backup_files WHERE drive_id = $1`, [driveId]);
  });

  test('backup_alerts: único por (kind, reference) — segunda tentativa do mesmo par é recusada', async () => {
    const reference = `run-${randomUUID()}`;
    await pool.query(`INSERT INTO backup_alerts (kind, reference) VALUES ('copy_failed', $1)`, [reference]);
    await rejectsWith(
      pool.query(`INSERT INTO backup_alerts (kind, reference) VALUES ('copy_failed', $1)`, [reference]),
      '23505', 'backup_alerts_kind_reference_key',
    );
    await pool.query(`DELETE FROM backup_alerts WHERE reference = $1`, [reference]);
  });
});
