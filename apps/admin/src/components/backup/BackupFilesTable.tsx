import { memo, useCallback, useState } from 'react';
import { ExternalLink, RefreshCcw } from 'lucide-react';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type BackupFile } from '../../api';
import { EmptyState, ErrorState, LoadingState } from '../RequestState';
import { useBackupPagedList } from '../../hooks/useBackupPagedList';
import { useBackupRequest } from '../../hooks/useBackupRequest';
import { BackupPagination } from './BackupPagination';
import { BackupRequestNotice } from './BackupRequestNotice';
import { formatBytes, formatDateTime } from '../../lib/format';

/**
 * Cópias já salvas no Google Drive — paginado por número de página (`GET .../files?page=`, 10 por
 * página). "Atualizar lista" pede ao serviço para relistar o Drive de novo (`POST .../files/refresh`,
 * sem `stepUp`) e, ao terminar, usa `key` para recarregar esta tabela do zero — mesma ideia de
 * `BackupRunsTable`.
 */
export function BackupFilesTable({ connected }: { readonly connected: boolean }) {
  const api = useApi();
  const fetchPage = useCallback((page: number) => api.backup.listFiles(page), [api]);
  const { state, page, goToPage, retry } = useBackupPagedList(fetchPage);
  const refresh = useBackupRequest(retry);
  const [refreshing, setRefreshing] = useState(false);

  async function handleRefresh() {
    if (refreshing || refresh.pending) return;
    setRefreshing(true);
    refresh.begin(await api.backup.refreshFiles());
    setRefreshing(false);
  }

  function renderDone() {
    return <p>Lista atualizada.</p>;
  }

  return (
    <section aria-labelledby="backup-files-title" className="space-y-4 rounded-xxl border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="backup-files-title" className="text-subtitle font-bold text-text">
            Cópias no Drive
          </h2>
          <p className="mt-1 text-small text-text-secondary">Backups gravados no Google Drive conectado.</p>
        </div>
        {connected && (
          <button
            type="button"
            aria-disabled={refreshing || refresh.pending}
            onClick={(e) => {
              if (refreshing || refresh.pending) e.preventDefault();
              else void handleRefresh();
            }}
            className="flex h-11 items-center gap-2 rounded-xl border border-border-control bg-surface px-4 text-small font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            <RefreshCcw className="h-4 w-4" aria-hidden="true" />
            Atualizar lista
          </button>
        )}
      </div>

      <BackupRequestNotice request={refresh.request} error={refresh.error} onDismiss={refresh.clear} renderDone={renderDone} />

      {!connected ? (
        <EmptyState title="Destino ainda não configurado" hint="Conecte o Google Drive acima e gere um backup para ver as cópias aqui." />
      ) : (
        <>
          {state.status === 'loading' && <LoadingState label="Carregando cópias…" />}
          {state.status === 'error' && <ErrorState message={errorMessage(state.error)} onRetry={retry} />}
          {state.status === 'ready' && state.data.items.length === 0 && (
            <EmptyState title="Nenhum backup remoto ainda" hint="O próximo backup agendado ou manual aparece listado aqui." />
          )}

          {state.status === 'ready' && state.data.items.length > 0 && (
            <>
              <div className="relative overflow-x-auto rounded-xxl border border-border">
                <table className="w-full text-left text-small">
                  <caption className="sr-only">Cópias no armazenamento remoto</caption>
                  <thead>
                    <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                      <th scope="col" className="px-4 py-3">Arquivo</th>
                      <th scope="col" className="hidden px-4 py-3 sm:table-cell">Criado em</th>
                      <th scope="col" className="hidden px-4 py-3 lg:table-cell">Tamanho</th>
                      <th scope="col" className="hidden px-4 py-3 sm:table-cell">Chave</th>
                      <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                        <span className="sr-only">Abrir</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.data.items.map((file) => (
                      <FileRow key={file.id} file={file} />
                    ))}
                  </tbody>
                </table>
              </div>
              <BackupPagination page={state.data.page} pageSize={state.data.pageSize} total={state.data.total} onChange={goToPage} label="Paginação das cópias remotas de backup" />
            </>
          )}
        </>
      )}
    </section>
  );
}

const FileRow = memo(function FileRow({ file }: { readonly file: BackupFile }) {
  const badge =
    file.keyFingerprint == null ? (
      <span className="text-caption text-text-muted">Sem chave</span>
    ) : file.opensWithCurrentKey ? (
      <span className="inline-flex items-center rounded-pill bg-success/15 px-2.5 py-0.5 text-caption font-bold uppercase tracking-wide text-success">Chave atual</span>
    ) : (
      <span className="inline-flex items-center rounded-pill bg-warning/15 px-2.5 py-0.5 text-caption font-bold uppercase tracking-wide text-warning">Chave antiga</span>
    );
  const link = (
    <a
      href={file.driveUrl}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-small font-bold text-cta-pressed underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-info"
    >
      Abrir no Drive
      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
    </a>
  );

  return (
    <tr className="border-b border-border align-top last:border-0">
      <td className="break-all px-4 py-3 sm:max-w-[20rem] font-medium text-text">
        {file.name}
        <span className="block text-caption text-text-secondary sm:hidden">
          {formatDateTime(file.createdAt)}, {formatBytes(file.sizeBytes)}
        </span>
        <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 sm:hidden">
          {badge}
          {link}
        </span>
      </td>
      <td className="hidden px-4 py-3 text-text-secondary sm:table-cell">{formatDateTime(file.createdAt)}</td>
      <td className="hidden px-4 py-3 text-text-secondary lg:table-cell">{formatBytes(file.sizeBytes)}</td>
      <td className="hidden px-4 py-3 sm:table-cell">{badge}</td>
      <td className="hidden px-4 py-3 text-right sm:table-cell">{link}</td>
    </tr>
  );
});
