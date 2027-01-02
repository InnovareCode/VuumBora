import { memo, useCallback } from 'react';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type BackupRun } from '../../api';
import { EmptyState, ErrorState, LoadingState } from '../RequestState';
import { useBackupPagedList } from '../../hooks/useBackupPagedList';
import { BackupPagination } from './BackupPagination';
import { BACKUP_ERROR_MESSAGE } from '../../lib/backupErrorMessages';
import { formatBytes, formatDateTime } from '../../lib/format';

const KIND_LABEL: Record<BackupRun['kind'], string> = { copy: 'Cópia', verify: 'Conferência' };
const TRIGGER_LABEL: Record<BackupRun['trigger'], string> = { scheduled: 'Automática', manual: 'Manual', legacy: 'Rotina antiga' };
const STATUS_LABEL: Record<BackupRun['status'], string> = { running: 'Em andamento', success: 'Concluída', failed: 'Falhou' };
const STATUS_CLASS: Record<BackupRun['status'], string> = {
  running: 'bg-info/15 text-info',
  success: 'bg-success/15 text-success',
  failed: 'bg-danger/15 text-danger',
};

/**
 * Histórico de execuções (cópia e conferência, automáticas e manuais) — paginado por número de página
 * (`GET .../runs?page=`, 10 por página). Use `key={algumContador}` no elemento para recarregar do zero
 * (página 1) depois de uma ação terminar, em vez de replicar lógica de "recarregar mantendo a página".
 */
export function BackupRunsTable() {
  const api = useApi();
  const fetchPage = useCallback((page: number) => api.backup.listRuns(page), [api]);
  const { state, page, goToPage, retry } = useBackupPagedList(fetchPage);

  return (
    <section aria-labelledby="backup-runs-title" className="space-y-4 rounded-xxl border border-border bg-surface p-5 sm:p-6">
      <h2 id="backup-runs-title" className="text-subtitle font-bold text-text">
        Execuções
      </h2>
      <p className="-mt-2 text-small text-text-secondary">Cada cópia feita ou tentada. As que falharam mostram o motivo.</p>

      {state.status === 'loading' && <LoadingState label="Carregando execuções…" />}
      {state.status === 'error' && <ErrorState message={errorMessage(state.error)} onRetry={retry} />}
      {state.status === 'ready' && state.data.items.length === 0 && (
        <EmptyState title="Nenhuma cópia ainda" hint='Clique em "Fazer backup agora" para provar o caminho inteiro antes de ligar o automático.' />
      )}

      {state.status === 'ready' && state.data.items.length > 0 && (
        <>
          <div className="relative overflow-x-auto rounded-xxl border border-border">
            <table className="w-full text-left text-small">
              <caption className="sr-only">Execuções de backup</caption>
              <thead>
                <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                  <th scope="col" className="px-4 py-3">Quando</th>
                  <th scope="col" className="hidden px-4 py-3 sm:table-cell">Tipo</th>
                  <th scope="col" className="hidden px-4 py-3 sm:table-cell">Origem</th>
                  <th scope="col" className="px-4 py-3">Resultado</th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">Tamanho</th>
                </tr>
              </thead>
              <tbody>
                {state.data.items.map((run) => (
                  <RunRow key={run.id} run={run} />
                ))}
              </tbody>
            </table>
          </div>
          <BackupPagination page={state.data.page} pageSize={state.data.pageSize} total={state.data.total} onChange={goToPage} label="Paginação do histórico de backups" />
        </>
      )}
    </section>
  );
}

const RunRow = memo(function RunRow({ run }: { readonly run: BackupRun }) {
  return (
    <tr className="border-b border-border align-top last:border-0">
      <td className="px-4 py-3">
        {formatDateTime(run.startedAt)}
        <span className="block text-caption text-text-secondary sm:hidden">
          {KIND_LABEL[run.kind]}, {TRIGGER_LABEL[run.trigger].toLowerCase()}
        </span>
      </td>
      <td className="hidden px-4 py-3 sm:table-cell">{KIND_LABEL[run.kind]}</td>
      <td className="hidden px-4 py-3 text-text-secondary sm:table-cell">{TRIGGER_LABEL[run.trigger]}</td>
      <td className="px-4 py-3">
        <span className={`inline-flex items-center rounded-pill px-2.5 py-0.5 text-caption font-bold uppercase tracking-wide ${STATUS_CLASS[run.status]}`}>
          {STATUS_LABEL[run.status]}
        </span>
        {run.status === 'failed' && run.errorCode && <p className="mt-1 max-w-[16rem] text-caption text-text-secondary">{BACKUP_ERROR_MESSAGE[run.errorCode].title}</p>}
      </td>
      <td className="hidden px-4 py-3 text-text-secondary lg:table-cell">{formatBytes(run.sizeBytes)}</td>
    </tr>
  );
});
