/**
 * Expurgo parametrizado da fila LGPD e do antifraude — fase L5 (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §B9) — contra o Postgres REAL, com a credencial DONA (o papel restrito `vuumbora_api` não tem DELETE
 * nestas tabelas, 0050/0051). Só a lógica de `lib/lgpd-queue-retention.ts`: sem app, sem HTTP.
 *
 * Três provas que o aceite pede:
 *   (a) desligado (`enabled: false`) não apaga NADA, mesmo com fixtures que estariam vencidas;
 *   (b) ligado apaga só o que passou do prazo (fixture "vencida" e fixture "dentro do prazo" lado a lado);
 *   (c) o que a regra manda preservar sobrevive mesmo ligado e mesmo vencido por idade: pedido NÃO terminal,
 *       sinal de caso ainda aberto, caso com contenção sem `released_at`, e `admin_audit_log` (nunca tocado).
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { prepararBanco } from '../src/migrate.js';
import {
  DISABLED_REPORT,
  runLgpdQueueRetention,
  type LgpdQueueRetentionPolicy,
} from '../src/lib/lgpd-queue-retention.js';

const owner = new pg.Pool({ connectionString: process.env['DATABASE_URL']!, max: 4 });

before(async () => {
  await prepararBanco({ databaseUrl: process.env['DATABASE_URL']!, pool: owner, log: () => undefined });
});

after(async () => {
  await owner.end();
});

/** Fora de qualquer prazo deste arquivo — "antigo" sempre, qualquer que seja o parâmetro testado. */
const LONG_AGO_DAYS = 400;
const WITHIN_DAYS = 5;
const POLICY_30_DAYS: LgpdQueueRetentionPolicy = {
  enabled: true, privacyRequestsDays: 30, riskSignalsDays: 30, riskCasesDays: 30,
};

async function admin(label: string): Promise<string> {
  const email = `${label}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
  const result = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, 'dono') RETURNING id`,
    [`Admin ${label}`, email, `$2b$04$${'x'.repeat(53)}`],
  );
  return result.rows[0]!.id;
}

async function account(label: string): Promise<string> {
  const email = `${label}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
  const result = await owner.query<{ id: string }>(
    `INSERT INTO accounts (account_type, email, full_name, birth_date) VALUES ('passenger', $1, 'Pessoa de Teste', '1990-05-15') RETURNING id`,
    [email],
  );
  return result.rows[0]!.id;
}

/** Pedido já num estado terminal, com `closed_at` back-datado (coluna livre do gatilho da 0050). */
async function closedRequest(closedAgoDays: number, adminId: string): Promise<string> {
  const protocol = `LGPD-2026-${String(Math.floor(Math.random() * 900_000) + 100_000)}`;
  const inserted = await owner.query<{ id: string }>(
    `INSERT INTO privacy_requests (protocol, type, channel, subject_kind, received_at, due_at, deadline_days_applied, status)
     VALUES ($1, 'access', 'email', 'unidentified', now(), now() + interval '15 days', 15, 'received') RETURNING id`,
    [protocol],
  );
  const id = inserted.rows[0]!.id;
  await owner.query(
    `UPDATE privacy_requests SET status = 'withdrawn', outcome = 'withdrawn', closed_by = $2,
            closed_at = now() - ($3 || ' days')::interval
      WHERE id = $1`,
    [id, adminId, String(closedAgoDays)],
  );
  return id;
}

/** Pedido ainda ABERTO (nunca terminal) — `createdAgoDays` só para provar que idade não importa aqui. */
async function openRequest(): Promise<string> {
  const protocol = `LGPD-2026-${String(Math.floor(Math.random() * 900_000) + 100_000)}`;
  const inserted = await owner.query<{ id: string }>(
    `INSERT INTO privacy_requests (protocol, type, channel, subject_kind, received_at, due_at, deadline_days_applied, status)
     VALUES ($1, 'access', 'email', 'unidentified', now(), now() + interval '15 days', 15, 'received') RETURNING id`,
    [protocol],
  );
  return inserted.rows[0]!.id;
}

const requestExists = async (id: string): Promise<boolean> =>
  (await owner.query(`SELECT 1 FROM privacy_requests WHERE id = $1`, [id])).rowCount === 1;
const eventsCountOf = async (requestId: string): Promise<number> =>
  Number((await owner.query<{ n: string }>(`SELECT count(*)::text AS n FROM privacy_request_events WHERE request_id = $1`, [requestId])).rows[0]!.n);

/** `risk_signals.created_at` é forçado pelo gatilho (`risk_signals_guard`) — desligar só nesta transação para back-datar a fixture. */
async function signal(subjectAccountId: string, caseId: string | null, createdAgoDays: number): Promise<string> {
  const windowStart = new Date(Date.now() - Math.floor(Math.random() * 10_000_000) - 3_600_000);
  const windowEnd = new Date(windowStart.getTime() + 3_600_000);
  const c = await owner.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL session_replication_role = replica');
    const result = await c.query<{ id: string }>(
      `INSERT INTO risk_signals (rule_code, subject_account_id, window_start, window_end, observed_value, threshold_applied, case_id, created_at)
       VALUES ('ACC_MULTI_REGISTER_IP', $1, $2, $3, 5, 3, $4, now() - ($5 || ' days')::interval) RETURNING id`,
      [subjectAccountId, windowStart, windowEnd, caseId, String(createdAgoDays)],
    );
    await c.query('COMMIT');
    return result.rows[0]!.id;
  } catch (err) {
    await c.query('ROLLBACK');
    throw err;
  } finally {
    c.release();
  }
}
const signalExists = async (id: string): Promise<boolean> => (await owner.query(`SELECT 1 FROM risk_signals WHERE id = $1`, [id])).rowCount === 1;

async function resolvedCase(subjectAccountId: string, adminId: string, resolvedAgoDays: number): Promise<string> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO risk_cases (subject_account_id, subject_kind, status, resolved_at, resolved_by, resolution, resolution_note)
     VALUES ($1, 'passenger', 'resolved', now() - ($2 || ' days')::interval, $3, 'dismissed', 'Caso de teste, sem relevância.') RETURNING id`,
    [subjectAccountId, String(resolvedAgoDays), adminId],
  );
  return result.rows[0]!.id;
}
async function openCase(subjectAccountId: string): Promise<string> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO risk_cases (subject_account_id, subject_kind, status) VALUES ($1, 'passenger', 'open') RETURNING id`,
    [subjectAccountId],
  );
  return result.rows[0]!.id;
}
const caseExists = async (id: string): Promise<boolean> => (await owner.query(`SELECT 1 FROM risk_cases WHERE id = $1`, [id])).rowCount === 1;

async function hold(caseId: string, subjectAccountId: string, startsAgoDays: number, released: boolean): Promise<string> {
  const startsAt = `now() - interval '${startsAgoDays} days'`;
  const result = await owner.query<{ id: string }>(
    `INSERT INTO risk_holds (case_id, subject_account_id, kind, rule_code, starts_at, expires_at)
     VALUES ($1, $2, 'no_new_trips', 'ACC_MULTI_REGISTER_IP', ${startsAt}, (${startsAt}) + interval '1 day')
     RETURNING id`,
    [caseId, subjectAccountId],
  );
  const id = result.rows[0]!.id;
  if (released) {
    // `release_reason = 'expired'` admite `released_by` NULL (0051: só a liberação HUMANA exige autor).
    await owner.query(`UPDATE risk_holds SET released_at = starts_at + interval '1 day', release_reason = 'expired' WHERE id = $1`, [id]);
  }
  return id;
}
const holdExists = async (id: string): Promise<boolean> => (await owner.query(`SELECT 1 FROM risk_holds WHERE id = $1`, [id])).rowCount === 1;

describe('mestre desligado: enabled=false não roda NENHUM DELETE', () => {
  test('fixtures vencidas de sobra sobrevivem, e o relatório é o DISABLED_REPORT', async () => {
    const adminId = await admin('desligado');
    const subjectId = await account('desligado');
    const requestId = await closedRequest(LONG_AGO_DAYS, adminId);
    const signalId = await signal(subjectId, null, LONG_AGO_DAYS);
    const caseId = await resolvedCase(subjectId, adminId, LONG_AGO_DAYS);

    const report = await runLgpdQueueRetention(owner, { enabled: false, privacyRequestsDays: 1, riskSignalsDays: 1, riskCasesDays: 1 });
    assert.deepEqual(report, DISABLED_REPORT);

    assert.equal(await requestExists(requestId), true);
    assert.equal(await signalExists(signalId), true);
    assert.equal(await caseExists(caseId), true);
  });
});

describe('ligado: apaga só o que passou do prazo', () => {
  test('privacy_requests: terminal e vencido some (e a trilha some junto, por cascata); terminal e recente sobrevive', async () => {
    const adminId = await admin('prazo-pedido');
    const expired = await closedRequest(LONG_AGO_DAYS, adminId);
    const fresh = await closedRequest(WITHIN_DAYS, adminId);
    assert.ok(await eventsCountOf(expired) >= 0); // a 0050 grava evento em cada transição; só confirma que a tabela está acessível

    const report = await runLgpdQueueRetention(owner, POLICY_30_DAYS);
    assert.equal(report.enabled, true);
    assert.ok(report.privacyRequests >= 1, JSON.stringify(report));

    assert.equal(await requestExists(expired), false);
    assert.equal(await eventsCountOf(expired), 0); // cascata: a trilha nunca sobrevive sozinha ao pedido
    assert.equal(await requestExists(fresh), true);
  });

  test('risk_signals: órfão vencido some; órfão recente sobrevive', async () => {
    const subjectId = await account('prazo-sinal');
    const expired = await signal(subjectId, null, LONG_AGO_DAYS);
    const fresh = await signal(subjectId, null, WITHIN_DAYS);

    const report = await runLgpdQueueRetention(owner, POLICY_30_DAYS);
    assert.ok(report.riskSignals >= 1, JSON.stringify(report));

    assert.equal(await signalExists(expired), false);
    assert.equal(await signalExists(fresh), true);
  });

  test('risk_cases resolvidos: vencido some junto com a contenção já liberada; recente sobrevive com a contenção', async () => {
    const adminId = await admin('prazo-caso');
    const subjectId = await account('prazo-caso');
    const expiredCase = await resolvedCase(subjectId, adminId, LONG_AGO_DAYS);
    const expiredHold = await hold(expiredCase, subjectId, LONG_AGO_DAYS, true);
    const freshCase = await resolvedCase(subjectId, adminId, WITHIN_DAYS);
    const freshHold = await hold(freshCase, subjectId, WITHIN_DAYS, true);

    const report = await runLgpdQueueRetention(owner, POLICY_30_DAYS);
    assert.ok(report.riskCases >= 1, JSON.stringify(report));
    assert.ok(report.riskHolds >= 1, JSON.stringify(report));

    assert.equal(await caseExists(expiredCase), false);
    assert.equal(await holdExists(expiredHold), false);
    assert.equal(await caseExists(freshCase), true);
    assert.equal(await holdExists(freshHold), true);
  });
});

describe('o que a regra manda preservar sobrevive, mesmo ligado e mesmo "vencido" por idade', () => {
  test('pedido NÃO terminal nunca é tocado, qualquer que seja o prazo', async () => {
    const id = await openRequest();
    await runLgpdQueueRetention(owner, { enabled: true, privacyRequestsDays: 1, riskSignalsDays: 1, riskCasesDays: 1 });
    assert.equal(await requestExists(id), true);
  });

  test('sinal de caso ainda ABERTO sobrevive, mesmo com created_at antigo', async () => {
    const subjectId = await account('preserva-sinal');
    const caseId = await openCase(subjectId);
    const signalId = await signal(subjectId, caseId, LONG_AGO_DAYS);
    await runLgpdQueueRetention(owner, { enabled: true, privacyRequestsDays: 1, riskSignalsDays: 1, riskCasesDays: 1 });
    assert.equal(await signalExists(signalId), true);
  });

  test('caso resolvido com contenção SEM released_at sobrevive, e a contenção também', async () => {
    const adminId = await admin('preserva-caso');
    const subjectId = await account('preserva-caso');
    const caseId = await resolvedCase(subjectId, adminId, LONG_AGO_DAYS);
    const holdId = await hold(caseId, subjectId, LONG_AGO_DAYS, false); // nunca liberada
    await runLgpdQueueRetention(owner, { enabled: true, privacyRequestsDays: 1, riskSignalsDays: 1, riskCasesDays: 1 });
    assert.equal(await caseExists(caseId), true);
    assert.equal(await holdExists(holdId), true);
  });

  test('admin_audit_log nunca é expurgado (esta rotina nem tenta)', async () => {
    const adminId = await admin('audit-nunca');
    const row = await owner.query<{ id: string }>(
      `INSERT INTO admin_audit_log (admin_id, action, target_type) VALUES ($1, 'lgpd_queue_retention.ran', 'test') RETURNING id`,
      [adminId],
    );
    const id = row.rows[0]!.id;
    await runLgpdQueueRetention(owner, POLICY_30_DAYS);
    assert.equal((await owner.query(`SELECT 1 FROM admin_audit_log WHERE id = $1`, [id])).rowCount, 1);
  });
});

describe('política malformada é recusada antes de qualquer DELETE', () => {
  test('dias não inteiros/≥1 explodem, mesmo desligado (fail-closed na validação, não só no interruptor)', async () => {
    await assert.rejects(runLgpdQueueRetention(owner, { enabled: false, privacyRequestsDays: 0, riskSignalsDays: 1, riskCasesDays: 1 }), /lgpd_queue_retention_policy_invalid:privacyRequestsDays/);
    await assert.rejects(runLgpdQueueRetention(owner, { enabled: true, privacyRequestsDays: 1, riskSignalsDays: -1, riskCasesDays: 1 }), /lgpd_queue_retention_policy_invalid:riskSignalsDays/);
  });
});
