/**
 * `services/backup-alert-service.ts` contra o Postgres REAL, com o app conectando como o papel restrito
 * `vuumbora_api` (prova o `GRANT SELECT, INSERT` de `backup_alerts` e o `SELECT` das demais tabelas da
 * migração 0069). Foco do contrato (`docs/contrato-admin-backup.md`, §"E-mails"): um e-mail por
 * OCORRÊNCIA (nunca dois para o mesmo evento, mesmo rodando a varredura várias vezes), e a exceção de
 * `late`/`service_down`, que podem repetir a cada 24h.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import pg from 'pg';
import { prepararBanco } from '../src/migrate.js';
import { generateX25519KeyPair } from '../src/lib/sealed-box.js';
import { runBackupAlertSweep, type BackupAlertLog } from '../src/services/backup-alert-service.js';
import type { MailMessage } from '../src/services/mailer.js';
import { pool, shutdown } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
const SERVICE_KEY = generateX25519KeyPair().publicKey.toString('base64url');

function recorder() {
  const sent: MailMessage[] = [];
  const lines: Record<string, unknown>[] = [];
  const log: BackupAlertLog = { info: (obj) => lines.push(obj), warn: (obj) => lines.push(obj) };
  return { sent, lines, log, mailer: { send: async (message: MailMessage) => void sent.push(message) } };
}

async function admin(role: 'dono' | 'operacao', label: string): Promise<{ id: string; email: string }> {
  const email = `${label}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
  const result = await owner.query<{ id: string }>(`INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`, [`Admin ${label}`, email, `$2b$04$${'x'.repeat(53)}`, role]);
  return { id: result.rows[0]!.id, email };
}

async function resetBackupState(): Promise<void> {
  await owner.query(`TRUNCATE backup_runs, backup_alerts`);
  await owner.query(`UPDATE backup_service SET public_key = NULL, key_id = NULL, heartbeat_at = NULL, version = NULL, documents_available = false, legacy_active = true WHERE id = 1`);
  await owner.query(
    `UPDATE backup_settings SET enabled = false, alert_after_hours = 36, backup_key_sealed = NULL, backup_key_fingerprint = NULL, backup_key_created_at = NULL,
        server_master_key_sealed = NULL, activated_at = NULL WHERE id = 1`,
  );
  await owner.query(`UPDATE backup_google_connection SET email = NULL, refresh_token_sealed = NULL, folder_id = NULL, connected_at = NULL, status = 'disconnected' WHERE id = 1`);
}

/** `service_down`/`google_disconnected` só valem depois da 1ª ativação (ver `onboarded` em `backup-alert-service.ts`). */
async function activateBackup(): Promise<void> {
  await owner.query(`UPDATE backup_settings SET activated_at = now() WHERE id = 1`);
}

/**
 * Depois de `activateBackup()`, o estado de fábrica (serviço sem sinal, Google desconectado) já É uma
 * ocorrência válida por si só (service_down + google_disconnected). Uma varredura "de purga" antes do
 * cenário real drena esse ruído do dia (mesmo balde de `dayBucket`) para isolar só o que o teste quer medir.
 */
async function primeBaseline(now = new Date()): Promise<void> {
  await runBackupAlertSweep({ pool, mailer: null, log: { info: () => undefined, warn: () => undefined } }, { now });
}

async function seedHeartbeat(ageMs: number): Promise<void> {
  await owner.query(`UPDATE backup_service SET public_key = $1, key_id = 'aaaaaaaaaaaaaaaa', heartbeat_at = now() - ($2 || ' milliseconds')::interval WHERE id = 1`, [SERVICE_KEY, String(ageMs)]);
}

/**
 * Fixa o heartbeat num instante EXATO (não relativo a `now()` do banco). Necessário quando o teste simula
 * "um dia se passou" com um `now` fictício passado para o sweep: `isServiceOnline` compara o heartbeat
 * contra ESSE `now`, não contra o relógio real — sem isto, o serviço pareceria "sem sinal" só porque o
 * teste pulou no tempo, mesmo que na vida real ele continuasse mandando heartbeat a cada minuto.
 */
async function seedHeartbeatAt(at: Date): Promise<void> {
  await owner.query(`UPDATE backup_service SET public_key = $1, key_id = 'aaaaaaaaaaaaaaaa', heartbeat_at = $2 WHERE id = 1`, [SERVICE_KEY, at]);
}

async function seedFailedRun(kind: 'copy' | 'verify'): Promise<string> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO backup_runs (kind, trigger, status, started_at, finished_at, error_code, error_detail) VALUES ($1, 'scheduled', 'failed', now(), now(), 'network', 'conexão recusada') RETURNING id`,
    [kind],
  );
  return result.rows[0]!.id;
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
});

beforeEach(resetBackupState);

after(async () => {
  await resetBackupState();
  await owner.end();
  await shutdown();
});

describe('cópia/conferência falhou: um e-mail por execução, nunca repete', () => {
  test('copy_failed: avisa o dono, nunca o operacao; rodar de novo não reenvia', async () => {
    const dono = await admin('dono', 'backup-copy-falhou');
    const operacao = await admin('operacao', 'backup-copy-falhou-op');
    const runId = await seedFailedRun('copy');

    const { sent, log, mailer } = recorder();
    const report = await runBackupAlertSweep({ pool, mailer, log }, { now: new Date() });
    assert.equal(report.ran, true);
    assert.equal(report.alertsRaised, 1);
    const toDono = sent.filter((m) => m.to === dono.email);
    assert.equal(toDono.length, 1);
    assert.match(toDono[0]!.subject, /cópia falhou/);
    assert.match(toDono[0]!.text, /network/);
    assert.ok(!sent.some((m) => m.to === operacao.email));

    const { sent: sentAgain } = recorder();
    const again = await runBackupAlertSweep({ pool, mailer: { send: async (m) => void sentAgain.push(m) }, log }, { now: new Date() });
    assert.equal(again.alertsRaised, 0, 'mesma execução falhada não gera um segundo alerta');
    assert.equal(sentAgain.length, 0);

    const row = await owner.query(`SELECT kind, reference FROM backup_alerts WHERE kind = 'copy_failed'`);
    assert.equal(row.rowCount, 1);
    assert.equal(row.rows[0]!.reference, runId);
  });

  test('verify_failed: alerta independente de copy_failed (kinds diferentes)', async () => {
    await admin('dono', 'backup-verify-falhou');
    await seedFailedRun('copy');
    await seedFailedRun('verify');
    const { sent, log, mailer } = recorder();
    const report = await runBackupAlertSweep({ pool, mailer, log }, { now: new Date() });
    assert.equal(report.alertsRaised, 2);
    assert.ok(sent.some((m) => m.subject.includes('cópia falhou')));
    assert.ok(sent.some((m) => m.subject.includes('conferência falhou')));
  });
});

describe('atrasado (late) e sem sinal (service_down): repetem no máximo 1x/dia', () => {
  test('late: atrasado além de alert_after_hours gera alerta; no MESMO dia não repete; em outro dia repete', async () => {
    const dono = await admin('dono', 'backup-atrasado');
    await activateBackup();
    await owner.query(`UPDATE backup_settings SET enabled = true WHERE id = 1`); // sem isto a saúde é "off", não "late"
    const day1 = new Date();
    await seedHeartbeatAt(day1); // serviço online NO INSTANTE simulado (saúde não é service_down)
    await primeBaseline(day1); // drena o ruído de fábrica (google_disconnected) do MESMO dia, isolando "late"
    await owner.query(
      `INSERT INTO backup_runs (kind, trigger, status, started_at, finished_at) VALUES ('copy', 'scheduled', 'success', now() - interval '40 hours', now() - interval '40 hours' + interval '1 minute')`,
    );
    const { sent: sent1, log, mailer } = recorder();
    const first = await runBackupAlertSweep({ pool, mailer, log }, { now: day1 });
    assert.equal(first.alertsRaised, 1);
    assert.ok(sent1.some((m) => m.to === dono.email && m.subject.includes('atrasado')));

    const sameDayLater = new Date(day1.getTime() + 60 * 1000); // bem pertinho, nunca cruza a virada do dia (UTC)
    await seedHeartbeatAt(sameDayLater); // o serviço real continuaria mandando heartbeat nesse meio-tempo
    const { sent: sent2 } = recorder();
    const second = await runBackupAlertSweep({ pool, mailer: { send: async (m) => void sent2.push(m) }, log }, { now: sameDayLater });
    assert.equal(second.alertsRaised, 0, 'mesmo dia: não repete');

    const nextDay = new Date(day1.getTime() + 24 * 60 * 60 * 1000);
    await seedHeartbeatAt(nextDay);
    const { sent: sent3 } = recorder();
    const third = await runBackupAlertSweep({ pool, mailer: { send: async (m) => void sent3.push(m) }, log }, { now: nextDay });
    assert.equal(third.alertsRaised, 2, 'dia seguinte: balde de dia novo para os DOIS (late e google_disconnected, que segue desconectado)');
    assert.ok(sent3.some((m) => m.to === dono.email && m.subject.includes('atrasado')));
  });

  test('service_down: só alerta com 30+ min sem sinal; heartbeat recente (mas já "offline" na tela) não alerta por e-mail', async () => {
    await admin('dono', 'backup-sem-sinal');
    await activateBackup();
    const now = new Date();
    await primeBaseline(now); // drena o ruído de fábrica (service_down + google_disconnected) antes do cenário real
    await seedHeartbeat(10 * 60 * 1000); // 10 min — já é service_down na TELA (janela de 2 min), mas não no e-mail (30 min)
    const { sent, log, mailer } = recorder();
    const report = await runBackupAlertSweep({ pool, mailer, log }, { now });
    assert.equal(report.alertsRaised, 0, 'abaixo de 30 min não manda e-mail de sem-sinal');
    assert.equal(sent.length, 0);
  });

  test('service_down: 30+ min sem sinal alerta; nunca deu sinal (heartbeat NULL) também alerta', async () => {
    const dono = await admin('dono', 'backup-sem-sinal-30');
    await activateBackup();
    await seedHeartbeat(0);
    const now = new Date();
    await primeBaseline(now); // drena o ruído de fábrica (google_disconnected); aqui o serviço já tinha sinal, então nada de service_down ainda
    await owner.query(`UPDATE backup_service SET public_key = $1, key_id = 'aaaaaaaaaaaaaaaa', heartbeat_at = NULL WHERE id = 1`, [SERVICE_KEY]);
    const { sent, log, mailer } = recorder();
    const report = await runBackupAlertSweep({ pool, mailer, log }, { now });
    assert.equal(report.alertsRaised, 1);
    assert.ok(sent.some((m) => m.to === dono.email && m.subject.includes('sem sinal')));
  });

  test('antes da 1ª ativação: nem sem-sinal nem Google desconectado alertam (nada foi ligado ainda)', async () => {
    await admin('dono', 'backup-nao-ativado');
    // Estado "de fábrica": serviço nunca deu sinal e Google nunca foi conectado — exatamente o reset padrão,
    // sem activateBackup(). Sem a trava de onboarding isto dispararia service_down E google_disconnected
    // sozinho, desde o primeiro boot do worker, antes de o dono sequer abrir a tela de backup.
    const { sent, log, mailer } = recorder();
    const report = await runBackupAlertSweep({ pool, mailer, log }, { now: new Date() });
    assert.equal(report.alertsRaised, 0);
    assert.equal(sent.length, 0);
  });
});

describe('Google conectado/desconectado e chave trocada', () => {
  test('google_changed: uma conexão nova gera alerta; a MESMA conexão não repete; reconectar (novo connected_at) gera outro', async () => {
    const dono = await admin('dono', 'backup-google-mudou');
    await owner.query(`UPDATE backup_google_connection SET email = 'a@b.com', refresh_token_sealed = 'v1.x.y.z.w', connected_at = now(), status = 'connected' WHERE id = 1`);
    const { sent: sent1, log, mailer } = recorder();
    const first = await runBackupAlertSweep({ pool, mailer, log }, { now: new Date() });
    assert.equal(first.alertsRaised, 1);
    assert.ok(sent1.some((m) => m.to === dono.email && m.subject.includes('conectada')));

    const { sent: sent2 } = recorder();
    const second = await runBackupAlertSweep({ pool, mailer: { send: async (m) => void sent2.push(m) }, log }, { now: new Date() });
    assert.equal(second.alertsRaised, 0, 'mesma conexão (mesmo e-mail e connected_at): não repete');

    await owner.query(`UPDATE backup_google_connection SET connected_at = now() + interval '1 second' WHERE id = 1`);
    const { sent: sent3 } = recorder();
    const third = await runBackupAlertSweep({ pool, mailer: { send: async (m) => void sent3.push(m) }, log }, { now: new Date() });
    assert.equal(third.alertsRaised, 1, 'reconexão (connected_at novo) é uma ocorrência nova');
  });

  test('google_disconnected: estado desconectado alerta 1x/dia (repete no dia seguinte)', async () => {
    const dono = await admin('dono', 'backup-google-desconectado');
    await activateBackup();
    const day1 = new Date();
    await seedHeartbeatAt(day1); // serviço online NO INSTANTE simulado: isola de service_down (o foco aqui é só google_disconnected)
    await primeBaseline(new Date(day1.getTime() - 24 * 60 * 60 * 1000)); // um dia ANTES — drena o balde de ontem, não o de hoje
    const { sent: sent1, log, mailer } = recorder();
    const first = await runBackupAlertSweep({ pool, mailer, log }, { now: day1 });
    assert.equal(first.alertsRaised, 1);
    assert.ok(sent1.some((m) => m.to === dono.email && m.subject.includes('desconectada')));

    const { sent: sent2 } = recorder();
    const second = await runBackupAlertSweep({ pool, mailer: { send: async (m) => void sent2.push(m) }, log }, { now: day1 });
    assert.equal(second.alertsRaised, 0);

    const day2 = new Date(day1.getTime() + 24 * 60 * 60 * 1000);
    await seedHeartbeatAt(day2);
    const { sent: sent3 } = recorder();
    const third = await runBackupAlertSweep({ pool, mailer: { send: async (m) => void sent3.push(m) }, log }, { now: day2 });
    assert.equal(third.alertsRaised, 1);
  });

  test('key_changed: uma troca de chave gera um alerta; repetir a varredura não reenvia', async () => {
    const dono = await admin('dono', 'backup-chave-trocada');
    await owner.query(`UPDATE backup_settings SET backup_key_sealed = 'v1.x.y.z.w', backup_key_fingerprint = 'deadbeef', backup_key_created_at = now() WHERE id = 1`);
    const { sent: sent1, log, mailer } = recorder();
    const first = await runBackupAlertSweep({ pool, mailer, log }, { now: new Date() });
    assert.equal(first.alertsRaised, 1);
    assert.ok(sent1.some((m) => m.to === dono.email && m.subject.includes('chave')));

    const { sent: sent2 } = recorder();
    const second = await runBackupAlertSweep({ pool, mailer: { send: async (m) => void sent2.push(m) }, log }, { now: new Date() });
    assert.equal(second.alertsRaised, 0);
  });
});

describe('infraestrutura do alerta (igual a privacy-deadline-alert-service)', () => {
  test('sem SMTP (mailer null): nenhum envio, nada falha', async () => {
    await admin('dono', 'backup-sem-smtp');
    await seedFailedRun('copy');
    const lines: Record<string, unknown>[] = [];
    const report = await runBackupAlertSweep({ pool, mailer: null, log: { info: (o) => lines.push(o), warn: (o) => lines.push(o) } }, { now: new Date() });
    assert.equal(report.ran, true);
    assert.equal(report.emailsSent, 0);
    assert.ok(report.emailsSkipped >= 1);
  });

  test('duas execuções ao mesmo tempo: a segunda desiste (trava consultiva)', async () => {
    const holder = await owner.connect();
    try {
      await holder.query(`SELECT pg_advisory_lock(hashtextextended('vuumbora:backup-alert', 0))`);
      const { sent, lines, log, mailer } = recorder();
      const report = await runBackupAlertSweep({ pool, mailer, log }, { now: new Date() });
      assert.deepEqual(report, { ran: false, alertsRaised: 0, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 });
      assert.equal(sent.length, 0);
      assert.ok(lines.some((line) => line['event'] === 'backup_alert_already_running'));
    } finally {
      await holder.query(`SELECT pg_advisory_unlock(hashtextextended('vuumbora:backup-alert', 0))`);
      holder.release();
    }
  });
});
