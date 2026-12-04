/**
 * Alerta diário de prazo da fila LGPD (`services/privacy-deadline-alert-service.ts`, fase L0, §B3/R6)
 * contra o Postgres REAL, com o papel restrito da API — relógio CONTROLADO (o teste fixa `now`; a
 * classificação overdue/due_soon usa o MESMO instante do filtro SQL, nunca `new Date()` do processo).
 *
 * Mesmo molde de `document-expiry.test.ts`: `recorder()` captura e-mails/log sem SMTP real.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { prepararBanco } from '../src/migrate.js';
import { EmailNotConfiguredError, type MailMessage } from '../src/services/mailer.js';
import { runPrivacyDeadlineAlertSweep, type PrivacyDeadlineAlertLog } from '../src/services/privacy-deadline-alert-service.js';
import { pool, shutdown } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });

function recorder() {
  const sent: MailMessage[] = [];
  const lines: Record<string, unknown>[] = [];
  const log: PrivacyDeadlineAlertLog = { info: (obj) => lines.push(obj), warn: (obj) => lines.push(obj) };
  return { sent, lines, log, mailer: { send: async (message: MailMessage) => void sent.push(message) } };
}

/** Admin ativo com o papel pedido — `label` garante e-mail distinto por teste (a tabela persiste entre testes). */
async function admin(role: 'dono' | 'operacao', label: string = role): Promise<{ id: string; email: string }> {
  const email = `${label}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
  const result = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${label}`, email, `$2b$04$${'x'.repeat(53)}`, role],
  );
  return { id: result.rows[0]!.id, email };
}

/** Insere um `privacy_requests` já com o `due_at` e `status` pedidos (fixture direta — o foco aqui é o alerta, não o registro). */
async function requestDueAt(dueAt: Date, status = 'received'): Promise<string> {
  const protocol = `LGPD-${dueAt.getUTCFullYear()}-${String(Math.floor(Math.random() * 900_000) + 100_000)}`;
  const receivedAt = new Date(dueAt.getTime() - 15 * 86_400_000);
  const row = await owner.query<{ id: string }>(
    `INSERT INTO privacy_requests (protocol, type, channel, subject_kind, received_at, due_at, deadline_days_applied, status)
     VALUES ($1, 'access', 'email', 'unidentified', $2, $3, 15, $4) RETURNING id`,
    [protocol, receivedAt, dueAt, status],
  );
  const id = row.rows[0]!.id;
  if (status !== 'received') {
    // `received -> withdrawn` é a única transição de 1 passo para um estado TERMINAL que não exige mais nada
    // (fulfilled/refused pedem closed_at/closed_by/outcome juntos, via admin_audit_log/serviço — fora do escopo
    // desta fixture). Suficiente para provar "estado terminal não entra no alerta" (R7/§B3).
    await owner.query(`UPDATE privacy_requests SET status = $2 WHERE id = $1`, [id, status]);
  }
  return id;
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
});

after(async () => {
  await owner.end();
  await shutdown();
});

describe('resumo diário: overdue e due_soon (≤ 3 dias), nunca pedido terminal', () => {
  // Relógio REAL (não uma data fixa no futuro): `received_at` é calculado a partir daqui e precisa caber
  // na janela que o CHECK `privacy_requests_received_at_range` aceita contra o `created_at` de VERDADE
  // (a trigger da 0050 usa `now()` do banco, não o `now` passado ao sweep).
  const NOW = new Date();

  test('conta overdue e due_soon certos; ignora on_time e estado terminal (withdrawn); nenhum dado pessoal no e-mail', async () => {
    const dono = await admin('dono', 'alerta-dono');
    const overdueId = await requestDueAt(new Date(NOW.getTime() - 86_400_000)); // vencido ontem
    const soonId = await requestDueAt(new Date(NOW.getTime() + 2 * 86_400_000)); // vence em 2 dias
    const onTimeId = await requestDueAt(new Date(NOW.getTime() + 10 * 86_400_000)); // longe do prazo
    const withdrawnOverdueId = await requestDueAt(new Date(NOW.getTime() - 86_400_000), 'withdrawn'); // venceu, mas já desistiram

    const protoOf = async (id: string): Promise<string> => (await owner.query<{ protocol: string }>(`SELECT protocol FROM privacy_requests WHERE id = $1`, [id])).rows[0]!.protocol;
    const overdueProtocol = await protoOf(overdueId);
    const soonProtocol = await protoOf(soonId);
    const onTimeProtocol = await protoOf(onTimeId);
    const withdrawnProtocol = await protoOf(withdrawnOverdueId);

    const { sent, log, mailer } = recorder();
    const report = await runPrivacyDeadlineAlertSweep({ pool, mailer, log }, { now: NOW });
    assert.equal(report.ran, true);
    assert.ok(report.overdue >= 1, JSON.stringify(report));
    assert.ok(report.dueSoon >= 1, JSON.stringify(report));
    assert.equal(report.emailsFailed, 0);

    const toDono = sent.filter((message) => message.to === dono.email);
    assert.equal(toDono.length, 1, 'exatamente um resumo ao dono ativo');
    const text = toDono[0]!.text;
    assert.match(text, new RegExp(overdueProtocol));
    assert.match(text, new RegExp(soonProtocol));
    assert.doesNotMatch(text, new RegExp(onTimeProtocol), 'on_time não entra no resumo');
    assert.doesNotMatch(text, new RegExp(withdrawnProtocol), 'withdrawn (terminal) não entra, mesmo vencido');
    assert.ok(!text.includes('@'), 'nenhum e-mail de titular no corpo (só protocolo e prazo)');

    const auditTrail = JSON.stringify(log);
    assert.ok(!auditTrail.includes('@'), 'o log também não pode ter e-mail');
  });

  test('só papel `dono` recebe (LG-D2); `operacao` não', async () => {
    const dono = await admin('dono', 'alerta-dono-2');
    const operacao = await admin('operacao', 'alerta-operacao');
    await requestDueAt(new Date(NOW.getTime() - 86_400_000));

    const { sent, log, mailer } = recorder();
    await runPrivacyDeadlineAlertSweep({ pool, mailer, log }, { now: NOW });
    assert.ok(sent.some((message) => message.to === dono.email));
    assert.ok(!sent.some((message) => message.to === operacao.email));
  });

  test('zero pedido due/overdue: nenhum e-mail, log só com contagens zeradas', async () => {
    const past = new Date(NOW.getTime() - 365 * 86_400_000); // bem antes de qualquer fixture ainda vigente
    const { sent, lines, log, mailer } = recorder();
    const report = await runPrivacyDeadlineAlertSweep({ pool, mailer, log }, { now: past });
    assert.equal(report.ran, true);
    assert.equal(report.overdue, 0);
    assert.equal(report.dueSoon, 0);
    assert.equal(sent.length, 0);
    assert.ok(lines.some((line) => line['event'] === 'privacy_deadline_alert_done' && line['overdue'] === 0 && line['dueSoon'] === 0));
  });

  test('sem SMTP (mailer null): nenhum envio, log de skip, nada falha', async () => {
    await admin('dono', 'alerta-dono-sem-smtp');
    await requestDueAt(new Date(NOW.getTime() - 86_400_000));
    const lines: Record<string, unknown>[] = [];
    const report = await runPrivacyDeadlineAlertSweep(
      { pool, mailer: null, log: { info: (o) => lines.push(o), warn: (o) => lines.push(o) } },
      { now: NOW },
    );
    assert.equal(report.ran, true);
    assert.equal(report.emailsSent, 0);
    assert.ok(report.emailsSkipped >= 1);
    assert.ok(lines.some((line) => line['event'] === 'privacy_deadline_alert_not_sent' && line['reason'] === 'smtp_not_configured'));
  });

  test('falha de envio para UM destinatário não derruba os outros, e não aparece no log com e-mail', async () => {
    const failing = await admin('dono', 'alerta-falha');
    const fine = await admin('dono', 'alerta-ok');
    await requestDueAt(new Date(NOW.getTime() - 86_400_000));
    const delivered: string[] = [];
    const lines: Record<string, unknown>[] = [];
    const mailer = {
      send: async (message: MailMessage) => {
        if (message.to === failing.email) throw Object.assign(new Error(`recusado para ${message.to}`), { code: 'EENVELOPE' });
        delivered.push(message.to);
      },
    };
    const report = await runPrivacyDeadlineAlertSweep({ pool, mailer, log: { info: (o) => lines.push(o), warn: (o) => lines.push(o) } }, { now: NOW });
    assert.ok(report.emailsFailed >= 1);
    assert.ok(delivered.includes(fine.email));
    assert.ok(lines.some((line) => line['event'] === 'privacy_deadline_alert_email_failed' && line['errorCode'] === 'EENVELOPE'));
    assert.ok(!JSON.stringify(lines).includes(failing.email));
  });

  test('EmailNotConfiguredError no meio do lote: para de tentar, conta como skip', async () => {
    await admin('dono', 'alerta-config-ausente');
    await requestDueAt(new Date(NOW.getTime() - 86_400_000));
    const mailer = { send: async () => { throw new EmailNotConfiguredError(['host']); } };
    const lines: Record<string, unknown>[] = [];
    const report = await runPrivacyDeadlineAlertSweep({ pool, mailer, log: { info: (o) => lines.push(o), warn: (o) => lines.push(o) } }, { now: NOW });
    assert.equal(report.emailsSent, 0);
    assert.equal(report.emailsFailed, 0);
    assert.ok(report.emailsSkipped >= 1);
  });

  test('duas execuções ao mesmo tempo: a segunda desiste (trava consultiva) e não envia nada', async () => {
    const holder = await owner.connect();
    try {
      await holder.query(`SELECT pg_advisory_lock(hashtextextended('vuumbora:privacy-deadline-alert', 0))`);
      const { sent, lines, log, mailer } = recorder();
      const report = await runPrivacyDeadlineAlertSweep({ pool, mailer, log }, { now: NOW });
      assert.deepEqual(report, { ran: false, overdue: 0, dueSoon: 0, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 });
      assert.equal(sent.length, 0);
      assert.ok(lines.some((line) => line['event'] === 'privacy_deadline_alert_already_running'));
    } finally {
      await holder.query(`SELECT pg_advisory_unlock(hashtextextended('vuumbora:privacy-deadline-alert', 0))`);
      holder.release();
    }
  });
});
