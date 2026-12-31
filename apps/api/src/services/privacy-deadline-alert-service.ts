/**
 * Alerta DIÁRIO de prazo da fila LGPD (fase L0, §B3/R6 do
 * `docs/arquitetura-antifraude-e-fila-lgpd.md`): "o tique diário do trabalhador manda um e-mail-resumo ao
 * dono quando há `due_soon` ou `overdue`". Chamado pelo processo `worker.ts` existente (ver o cabeçalho
 * dele) — mesmo molde de `document-expiry-service.ts` (trava por `pg_try_advisory_lock`, relógio
 * injetável para teste), mas SEM mudar nenhum dado: só lê a fila e manda e-mail.
 *
 * Conteúdo do e-mail: SÓ protocolo e prazo (R7/§B3 — nunca `requester_email`, `description`, nem o tipo
 * do pedido, que já diria mais do que "protocolo e prazo" sobre o titular). Destinatário: admins ATIVOS
 * com papel `dono` (LG-D2 — é quem executa a fila; `suporte` só registra/tria).
 *
 * Mesma ressalva de `document-expiry-service.ts`: sem estado persistido de "já mandei hoje" (não há onde
 * guardar sem migração nova), então rodar duas vezes no mesmo dia manda o resumo de novo. Aceito: o
 * processo trabalhador é ÚNICO nesta escala (uma instância), e a trava consultiva já impede duas
 * execuções AO MESMO TEMPO.
 */
import type { Pool, PoolClient } from 'pg';
import { listActiveAdminEmailsByRole } from '../repositories/admin-user-repository.js';
import * as repo from '../repositories/privacy-request-repository.js';
import { renderMailHtml } from '../lib/mail-template.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { EmailNotConfiguredError, type MailMessage } from './mailer.js';

/** Só `dono` (LG-D2): exportar/corrigir/excluir é só dele; `suporte` já vê a fila no painel. */
const RECIPIENT_ROLES = ['dono'] as const;

export interface PrivacyDeadlineAlertLog {
  info(obj: Record<string, unknown>): void;
  warn(obj: Record<string, unknown>): void;
}

export interface PrivacyDeadlineAlertDeps {
  readonly pool: Pool;
  /** `null` = nenhum envio possível (só log). */
  readonly mailer: { send(message: MailMessage): Promise<void> } | null;
  readonly log: PrivacyDeadlineAlertLog;
}

export interface PrivacyDeadlineAlertOptions {
  /** Instante de referência. Padrão: o relógio do banco (`now()`). */
  readonly now?: Date;
}

export interface PrivacyDeadlineAlertReport {
  readonly ran: boolean;
  readonly overdue: number;
  readonly dueSoon: number;
  readonly emailsSent: number;
  readonly emailsFailed: number;
  /** Resumo devido mas não enviado por falta de SMTP ou de destinatário ativo. */
  readonly emailsSkipped: number;
}

const LOCK_KEY = 'vuumbora:privacy-deadline-alert';

/** `AAAA-MM-DDTHH:MM:SSZ` (ISO) → `DD/MM/AAAA`, sempre em UTC (o prazo é por dia corrido, §B3 — sem fuso de cidade). */
function brazilianDate(iso: string): string {
  const [datePart] = iso.split('T');
  const [year, month, day] = datePart!.split('-');
  return `${day}/${month}/${year}`;
}

export function privacyDeadlineAlertMessage(items: readonly { readonly protocol: string; readonly dueAt: string; readonly overdue: boolean }[]): MailMessage {
  const overdueCount = items.filter((item) => item.overdue).length;
  const dueSoonCount = items.length - overdueCount;
  const parts: string[] = [];
  if (overdueCount > 0) parts.push(`${overdueCount} atrasado(s)`);
  if (dueSoonCount > 0) parts.push(`${dueSoonCount} vencendo em breve`);
  const listItems = items.map((item) => `${item.protocol}: ${item.overdue ? 'ATRASADO' : 'vence em breve'} (prazo ${brazilianDate(item.dueAt)})`);
  return {
    to: '',
    subject: `VuumBora: fila LGPD — ${parts.join(', ')}`,
    text: [
      'Olá!',
      '',
      'Os pedidos abaixo da fila LGPD (Privacidade › Pedidos) precisam de atenção quanto ao prazo:',
      '',
      ...listItems.map((item) => `- ${item}`),
      '',
      'Abra o painel administrativo (Privacidade > Pedidos) para tratar.',
      '',
      'Equipe VuumBora',
    ].join('\n'),
    html: renderMailHtml({
      preheader: `Fila LGPD: ${parts.join(', ')}`,
      heading: 'Fila LGPD — prazos',
      greeting: 'Olá!',
      paragraphs: ['Os pedidos abaixo da fila LGPD (Privacidade › Pedidos) precisam de atenção quanto ao prazo:'],
      list: listItems,
      warnings: ['Abra o painel administrativo (Privacidade > Pedidos) para tratar.'],
      warningsLabel: 'Ação necessária',
    }),
  };
}

/** `reference` é o MESMO instante usado para filtrar no SQL (nunca `new Date()` do processo de novo — evita a janela "soon" do filtro e a classificação aqui divergirem por uma consulta a mais). */
async function dueItems(client: PoolClient, reference: Date): Promise<{ protocol: string; dueAt: string; overdue: boolean }[]> {
  const rows = await repo.listDueSoonOrOverdue(client, reference);
  return rows.map((row) => ({ protocol: row.protocol, dueAt: row.dueAt, overdue: Date.parse(row.dueAt) < reference.getTime() }));
}

export async function runPrivacyDeadlineAlertSweep(deps: PrivacyDeadlineAlertDeps, options: PrivacyDeadlineAlertOptions = {}): Promise<PrivacyDeadlineAlertReport> {
  const now = options.now ?? null;
  const client = await deps.pool.connect();
  let locked = false;
  try {
    // Duas execuções ao mesmo tempo (reinício atrasado + tique seguinte) mandariam o resumo em dobro.
    locked = (await client.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok`, [LOCK_KEY])).rows[0]!.ok;
    if (!locked) {
      deps.log.warn({ event: 'privacy_deadline_alert_already_running' });
      return { ran: false, overdue: 0, dueSoon: 0, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 };
    }

    const reference = now ?? (await client.query<{ now: Date }>(`SELECT now() AS now`)).rows[0]!.now;
    const items = await dueItems(client, reference);
    const overdue = items.filter((item) => item.overdue).length;
    const dueSoon = items.length - overdue;

    if (items.length === 0) {
      deps.log.info({ event: 'privacy_deadline_alert_done', overdue, dueSoon, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 });
      return { ran: true, overdue, dueSoon, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 };
    }

    const recipients = await listActiveAdminEmailsByRole(client, RECIPIENT_ROLES);
    if (recipients.length === 0) {
      deps.log.warn({ event: 'privacy_deadline_alert_not_sent', reason: 'no_recipients' });
      return { ran: true, overdue, dueSoon, emailsSent: 0, emailsFailed: 0, emailsSkipped: 0 };
    }

    const message = privacyDeadlineAlertMessage(items);
    let sent = 0;
    let failed = 0;
    let smtpMissing = deps.mailer === null;
    for (const to of recipients) {
      if (smtpMissing) continue;
      try {
        await deps.mailer!.send({ ...message, to });
        sent += 1;
      } catch (err) {
        if (err instanceof EmailNotConfiguredError) {
          smtpMissing = true;
          continue;
        }
        failed += 1;
        // Sem destinatário nem texto (que tem protocolos) — só o nome/código do erro.
        deps.log.warn({ event: 'privacy_deadline_alert_email_failed', ...describeErrorForLog(err) });
      }
    }
    const skipped = recipients.length - sent - failed;
    if (smtpMissing) deps.log.warn({ event: 'privacy_deadline_alert_not_sent', reason: 'smtp_not_configured' });

    const report = { ran: true, overdue, dueSoon, emailsSent: sent, emailsFailed: failed, emailsSkipped: Math.max(skipped, 0) };
    deps.log.info({ event: 'privacy_deadline_alert_done', ...report });
    return report;
  } finally {
    if (locked) await client.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
