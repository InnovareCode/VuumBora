import { AlertTriangle, CircleOff, Clock3, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { BackupHealth, BackupOverview } from '../../api';
import { formatBytes, formatDateTime } from '../../lib/format';
import { cn } from '../../lib/cn';

const HEALTH_LABEL: Record<BackupHealth, string> = {
  ok: 'Em dia',
  late: 'Atrasado',
  never: 'Ligado, mas nunca rodou',
  off: 'Desligado',
  service_down: 'Serviço fora do ar',
};

const HEALTH_CLASS: Record<BackupHealth, string> = {
  ok: 'bg-success/15 text-success',
  late: 'bg-warning/15 text-warning',
  never: 'bg-warning/15 text-warning',
  off: 'bg-elevated text-text-secondary',
  service_down: 'bg-danger/15 text-danger',
};

const HEALTH_ICON: Record<BackupHealth, typeof ShieldCheck> = {
  ok: ShieldCheck,
  late: Clock3,
  never: AlertTriangle,
  off: CircleOff,
  service_down: ShieldAlert,
};

/** Bloco "situação": estado, última cópia bem-sucedida, próxima automática e por quanto tempo guardar — tudo só leitura. */
export function BackupSituationCard({ overview }: { readonly overview: BackupOverview }) {
  const Icon = HEALTH_ICON[overview.health];
  const lastSuccess = overview.lastSuccess;
  // "Desligado" assustaria à toa: enquanto a tela não fica completa, a rotina anterior ainda copia todo dia.
  const legacyOnly = overview.health === 'off' && overview.service.legacyActive;

  return (
    <section aria-labelledby="backup-situation-title" className="space-y-4 rounded-xxl border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="backup-situation-title" className="text-subtitle font-bold text-text">
          Situação
        </h2>
        <span className={cn('inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-caption font-bold uppercase tracking-wide', HEALTH_CLASS[overview.health])}>
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          {legacyOnly ? 'Rotina anterior ativa' : HEALTH_LABEL[overview.health]}
        </span>
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        <div className="min-w-0">
          <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Última cópia bem-sucedida</dt>
          <dd className="mt-1 text-small font-medium text-text">
            {lastSuccess && lastSuccess.finishedAt ? (
              <>
                {formatDateTime(lastSuccess.finishedAt)}
                <span className="block text-caption text-text-muted">{formatBytes(lastSuccess.sizeBytes)}</span>
              </>
            ) : (
              'Nenhuma ainda'
            )}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Próxima cópia automática</dt>
          <dd className="mt-1 text-small font-medium text-text">
            {overview.schedule.enabled ? (overview.schedule.nextRunAt ? formatDateTime(overview.schedule.nextRunAt) : '—') : 'Automático desligado'}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Guardar por</dt>
          <dd className="mt-1 text-small font-medium text-text">
            {overview.schedule.retentionDays} {overview.schedule.retentionDays === 1 ? 'dia' : 'dias'}
            <span className="block text-caption text-text-muted">as mais antigas saem do Drive</span>
          </dd>
        </div>
      </dl>

      {!overview.service.online && (
        <p className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2.5 text-small text-text">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
          O serviço de backup está sem sinal{overview.service.lastSeenAt ? ` desde ${formatDateTime(overview.service.lastSeenAt)}` : ''}. Nenhum pedido novo é aceito
          enquanto isso.
        </p>
      )}
      {overview.service.online && overview.service.legacyActive && (
        <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-small text-text">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          Enquanto a configuração abaixo não estiver completa, a rotina anterior continua copiando o banco todo dia. As fotos e os documentos dos motoristas
          só entram na cópia depois que esta tela estiver completa.
        </p>
      )}
      {overview.service.online && !overview.service.documentsAvailable && (
        <p className="text-caption text-text-muted">A pasta de documentos dos motoristas não está disponível ao serviço: a cópia do banco segue sem eles.</p>
      )}
    </section>
  );
}
