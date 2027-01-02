/**
 * E-mail de alerta do backup (`docs/contrato-admin-backup.md`, §"E-mails"): cópia falhou, conferência
 * falhou, atrasado além de `alert_after_hours`, serviço sem sinal há 30 min, conta Google trocada ou
 * desconectada, chave trocada. Chamado pelo `worker.ts` a cada 10 min — MESMO molde de
 * `privacy-deadline-alert-service.ts` (trava por `pg_try_advisory_lock`, relógio injetável, SEM mudar
 * nenhum dado além de `backup_alerts`).
 *
 * `service_down`/`google_disconnected` só valem depois que o dono ativou o backup ao menos uma vez
 * (`backup_settings.activated_at`) — ver `onboarded` em `collectOccurrences`, abaixo: sem essa trava os
 * dois dispararim sozinhos desde o primeiro boot do worker, antes de existir serviço ou conta conectada.
 *
 * Dedupe: "um por ocorrência" é o `UNIQUE (kind, reference)` de `backup_alerts`, nunca uma leitura no
 * código — `insertBackupAlertIfNew` é a única porta de decisão "já mandei isto?". Para `late` e
 * `service_down` a própria REFERÊNCIA é um balde de dia (`YYYY-MM-DD`), o que dá o "repete no máximo a
 * cada 24h" do contrato de graça, sem coluna nova. `google_changed`/`key_changed` usam um timestamp que
 * só muda quando o evento de fato ocorre de novo (`connected_at`/`backup_key_created_at`) — cada
 * reconexão ou troca de chave é uma referência nova. `google_disconnected` não tem timestamp de
 * transição no banco (a tabela só guarda o estado atual): por desenho, repete no máximo 1x/dia também
 * (melhor reincidir um estado ruim do que avisar uma vez só e nunca mais, se o dono perder o primeiro
 * e-mail).
 */
import type { Pool, PoolClient } from 'pg';
import { computeHealth, type BackupErrorCode } from '../domain/backup-settings.js';
import { renderMailHtml } from '../lib/mail-template.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { listActiveAdminEmailsByRole } from '../repositories/admin-user-repository.js';
import {
  findBackupService,
  findBackupSettings,
  findGoogleConnection,
  findLastSuccessfulRun,
  insertBackupAlertIfNew,
  listUnalertedFailedRuns,
  type BackupAlertKind,
} from '../repositories/backup-repository.js';
import { EmailNotConfiguredError, type MailMessage } from './mailer.js';

/** Só `dono` (mesma decisão de `privacy-deadline-alert-service.ts`, LG-D2): é quem configura e resolve o backup. */
const RECIPIENT_ROLES = ['dono'] as const;

export interface BackupAlertLog {
  info(obj: Record<string, unknown>): void;
  warn(obj: Record<string, unknown>): void;
}

export interface BackupAlertDeps {
  readonly pool: Pool;
  readonly mailer: { send(message: MailMessage): Promise<void> } | null;
  readonly log: BackupAlertLog;
}

export interface BackupAlertOptions {
  readonly now?: Date;
}

export interface BackupAlertReport {
  readonly ran: boolean;
  readonly alertsRaised: number;
  readonly emailsSent: number;
  readonly emailsFailed: number;
  readonly emailsSkipped: number;
}

const LOCK_KEY = 'vuumbora:backup-alert';
/** Janela do e-mail de "sem sinal" — deliberadamente maior que a da tela (`SERVICE_ONLINE_WINDOW_MS`, 2 min, §domain): reinício/deploy comum do serviço não pode disparar e-mail. */
const SERVICE_DOWN_ALERT_WINDOW_MS = 30 * 60 * 1000;

function dayBucket(now: Date): string {
  return now.toISOString().slice(0, 10);
}

interface Occurrence {
  readonly kind: BackupAlertKind;
  readonly reference: string;
  readonly message: MailMessage;
}

function errorLine(label: string, errorCode: BackupErrorCode | null, errorDetail: string | null): string {
  const code = errorCode ?? 'unknown';
  return errorDetail ? `${label}: ${code} — ${errorDetail}` : `${label}: ${code}`;
}

function alertMessage(heading: string, lines: readonly string[]): MailMessage {
  return {
    to: '',
    subject: `VuumBora: backup — ${heading}`,
    text: ['Olá!', '', ...lines, '', 'Abra o painel administrativo (Configurações > Backup) para ver os detalhes.', '', 'Equipe VuumBora'].join('\n'),
    html: renderMailHtml({
      preheader: heading,
      heading: `Backup — ${heading}`,
      greeting: 'Olá!',
      paragraphs: [...lines],
      warnings: ['Abra o painel administrativo (Configurações > Backup) para ver os detalhes.'],
      warningsLabel: 'Ação necessária',
    }),
  };
}

async function collectOccurrences(client: PoolClient, now: Date): Promise<Occurrence[]> {
  // Sequencial, de propósito: um `PoolClient` só processa uma consulta de cada vez — `Promise.all` aqui
  // dispararia todas ao mesmo tempo no MESMO client, o que funciona por acaso (fila interna do `pg`) mas é
  // deprecated. Mesmo estilo de `privacy-deadline-alert-service.ts`.
  const service = await findBackupService(client);
  const settings = await findBackupSettings(client);
  const google = await findGoogleConnection(client);
  const lastSuccessCopy = await findLastSuccessfulRun(client, 'copy');
  const occurrences: Occurrence[] = [];

  const failedCopies = await listUnalertedFailedRuns(client, 'copy', 'copy_failed');
  const failedVerifies = await listUnalertedFailedRuns(client, 'verify', 'verify_failed');
  for (const run of failedCopies) {
    occurrences.push({ kind: 'copy_failed', reference: run.id, message: alertMessage('cópia falhou', [errorLine('Cópia', run.errorCode, run.errorDetail)]) });
  }
  for (const run of failedVerifies) {
    occurrences.push({ kind: 'verify_failed', reference: run.id, message: alertMessage('conferência falhou', [errorLine('Conferência', run.errorCode, run.errorDetail)]) });
  }

  const health = computeHealth(service, settings, lastSuccessCopy?.finishedAt ?? null, now);
  if (health === 'late') {
    occurrences.push({ kind: 'late', reference: dayBucket(now), message: alertMessage('backup atrasado', [`O último backup bem-sucedido passou do prazo (${settings.alertAfterHours}h).`]) });
  }

  // `service_down` e `google_disconnected` são alertas de AUSÊNCIA (nada aconteceu, e é isso que preocupa)
  // — sem uma trava, disparariam sozinhos desde o primeiro boot do worker, antes de o dono sequer ter
  // ligado o backup uma vez (nenhum serviço existe ainda, nenhuma conta Google foi conectada ainda). Só
  // valem depois que o dono ativou pelo menos uma vez (`activated_at`, o mesmo marco de `computeHealth`
  // para `off`) — revisitar quando `apps/backup` existir de verdade e a rotina `legacy` puder provar se o
  // heartbeat já deveria existir ANTES da ativação.
  const onboarded = settings.activatedAt !== null;

  const heartbeatAgeMs = service.heartbeatAt ? now.getTime() - service.heartbeatAt.getTime() : Infinity;
  if (onboarded && heartbeatAgeMs >= SERVICE_DOWN_ALERT_WINDOW_MS) {
    occurrences.push({ kind: 'service_down', reference: dayBucket(now), message: alertMessage('serviço sem sinal', ['O serviço de backup não dá sinal há mais de 30 minutos.']) });
  }

  if (google.status === 'connected' && google.connectedAt) {
    occurrences.push({
      kind: 'google_changed',
      reference: `connected:${google.email ?? ''}:${google.connectedAt.toISOString()}`,
      message: alertMessage('conta Google conectada', [`A conta conectada ao backup é ${google.email ?? '(desconhecida)'}.`]),
    });
  } else if (onboarded && (google.status === 'disconnected' || google.status === 'revoked')) {
    occurrences.push({
      kind: 'google_disconnected',
      reference: `${google.status}:${dayBucket(now)}`,
      message: alertMessage('conta Google desconectada', [`A conta Google do backup está "${google.status}" — os backups automáticos não sobem ao Drive até reconectar.`]),
    });
  }

  if (settings.backupKeyCreatedAt) {
    occurrences.push({
      kind: 'key_changed',
      reference: settings.backupKeyCreatedAt.toISOString(),
      message: alertMessage('chave de backup trocada', [`Uma nova chave de backup foi gerada (impressão ${settings.backupKeyFingerprint ?? '?'}).`]),
    });
  }

  return occurrences;
}

export async function runBackupAlertSweep(deps: BackupAlertDeps, options: BackupAlertOptions = {}): Promise<BackupAlertReport> {
  const now = options.now ?? new Date();
  const client = await deps.pool.connect();
  let locked = false;
  try {
    locked = (await client.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok`, [LOCK_KEY])).rows[0]!.ok;
    if (!locked) {
      deps.log.warn({ event: 'backup_alert_already_running' });
      return { ran: false, alertsRaised: 0, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 };
    }

    const occurrences = await collectOccurrences(client, now);
    const raised: Occurrence[] = [];
    for (const occurrence of occurrences) {
      if (await insertBackupAlertIfNew(client, { kind: occurrence.kind, reference: occurrence.reference })) raised.push(occurrence);
    }
    if (raised.length === 0) {
      deps.log.info({ event: 'backup_alert_done', alertsRaised: 0, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 });
      return { ran: true, alertsRaised: 0, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 };
    }

    const recipients = await listActiveAdminEmailsByRole(client, RECIPIENT_ROLES);
    if (recipients.length === 0) {
      deps.log.warn({ event: 'backup_alert_not_sent', reason: 'no_recipients', alertsRaised: raised.length });
      return { ran: true, alertsRaised: raised.length, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 };
    }

    let sent = 0;
    let failed = 0;
    let smtpMissing = deps.mailer === null;
    for (const occurrence of raised) {
      for (const to of recipients) {
        if (smtpMissing) continue;
        try {
          await deps.mailer!.send({ ...occurrence.message, to });
          sent += 1;
        } catch (err) {
          if (err instanceof EmailNotConfiguredError) {
            smtpMissing = true;
            continue;
          }
          failed += 1;
          deps.log.warn({ event: 'backup_alert_email_failed', kind: occurrence.kind, ...describeErrorForLog(err) });
        }
      }
    }
    const skipped = raised.length * recipients.length - sent - failed;
    if (smtpMissing) deps.log.warn({ event: 'backup_alert_not_sent', reason: 'smtp_not_configured' });

    const report = { ran: true, alertsRaised: raised.length, emailsSent: sent, emailsFailed: failed, emailsSkipped: Math.max(skipped, 0) };
    deps.log.info({ event: 'backup_alert_done', ...report });
    return report;
  } finally {
    if (locked) await client.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
