import { useId, useState } from 'react';
import { CheckCircle2, ClipboardCheck, XCircle } from 'lucide-react';
import { useApi } from '../../context/ApiContext';
import type { BackupOverview } from '../../api';
import { useBackupRequest } from '../../hooks/useBackupRequest';
import { BackupRequestNotice } from './BackupRequestNotice';
import { BACKUP_ERROR_MESSAGE } from '../../lib/backupErrorMessages';
import { formatDateTime } from '../../lib/format';

/**
 * "Conferir backup": baixa a cópia mais recente do Drive, abre com a chave salva e lê o conteúdo — NÃO
 * toca no banco de produção. Roda sozinho uma vez por semana; este botão é o manual. Sem `stepUp`
 * (contrato) — é leitura, não credencial nova.
 */
export function BackupVerifyPanel({ overview, onSettled }: { readonly overview: BackupOverview; readonly onSettled: () => void }) {
  const api = useApi();
  const titleId = useId();
  const [verifying, setVerifying] = useState(false);
  const verify = useBackupRequest(onSettled);
  const lastVerify = overview.lastVerify;

  async function handleVerify() {
    if (verifying || verify.pending) return;
    setVerifying(true);
    verify.begin(await api.backup.verifyBackup());
    setVerifying(false);
  }

  function renderDone() {
    return <p>Conferência concluída. Veja o resultado abaixo.</p>;
  }

  return (
    <section aria-labelledby={titleId} className="space-y-4 rounded-xxl border border-border bg-surface p-5 sm:p-6">
      <div>
        <h2 id={titleId} className="text-subtitle font-bold text-text">
          Conferir backup
        </h2>
        <p className="mt-1 text-small text-text-secondary">Baixa a cópia mais recente, abre com a chave e lê o conteúdo. Não mexe no banco.</p>
      </div>

      {lastVerify && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-small text-text ${
            lastVerify.status === 'success' ? 'border-success/30 bg-success/10' : 'border-danger/30 bg-danger/10'
          }`}
        >
          {lastVerify.status === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {lastVerify.status === 'success'
                ? `A cópia está íntegra — conferida em ${formatDateTime(lastVerify.finishedAt ?? lastVerify.startedAt)}.`
                : (lastVerify.errorCode ? BACKUP_ERROR_MESSAGE[lastVerify.errorCode].title : 'A última conferência reprovou.')}
            </p>
            {lastVerify.status === 'success' && lastVerify.tablesCount != null && (
              <p className="mt-0.5 text-text-secondary">{lastVerify.tablesCount} tabelas com dados.</p>
            )}
            {lastVerify.status !== 'success' && lastVerify.errorCode && (
              <p className="mt-0.5 text-text-secondary">{BACKUP_ERROR_MESSAGE[lastVerify.errorCode].hint}</p>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        aria-disabled={verifying || verify.pending}
        onClick={(e) => {
          if (verifying || verify.pending) e.preventDefault();
          else void handleVerify();
        }}
        className="flex h-12 items-center gap-2 rounded-xl border border-border-control bg-surface px-6 text-body font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
      >
        <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
        Conferir backup
      </button>

      <BackupRequestNotice request={verify.request} error={verify.error} onDismiss={verify.clear} renderDone={renderDone} />

      <p className="text-caption text-text-muted">Uma vez por semana o sistema faz isso sozinho e avisa por e-mail se a cópia não abrir.</p>
    </section>
  );
}
