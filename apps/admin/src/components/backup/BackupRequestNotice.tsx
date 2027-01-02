import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import type { ApiError, BackupRequest } from '../../api';
import { errorMessage } from '../../api';
import { BACKUP_ERROR_MESSAGE, missingLabel } from '../../lib/backupErrorMessages';

const KIND_LABEL: Record<string, string> = {
  run: 'Fazer backup agora',
  verify: 'Conferir backup',
  test_connection: 'Testar conexão',
  connect: 'Conectar com o Google',
  disconnect: 'Desconectar do Google',
  refresh_files: 'Atualizar lista de cópias',
};

/**
 * Banner de UM pedido assíncrono de backup — acompanha `useBackupRequest()`. Três estados: erro ao
 * INICIAR (ex. `backup_incomplete`, com a lista do que falta), em andamento (`queued`/`running`,
 * consultado a cada 2 s pelo hook) e terminado (`done` com `renderDone` próprio da ação, ou `failed` com
 * a frase do `errorCode` — nunca o código cru, contrato `docs/contrato-admin-backup.md`).
 */
export function BackupRequestNotice({
  request,
  error,
  onDismiss,
  renderDone,
}: {
  readonly request: BackupRequest | null;
  readonly error: ApiError | null;
  readonly onDismiss: () => void;
  readonly renderDone?: (request: BackupRequest) => ReactNode;
}) {
  if (error) {
    const missing = error.kind === 'backup_incomplete' ? error.missing : null;
    return (
      <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-small text-text">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
        <div className="min-w-0 flex-1 font-medium">
          <p>{missing ? 'Falta completar a configuração para isso:' : errorMessage(error)}</p>
          {missing && (
            <ul className="mt-1 list-disc space-y-0.5 pl-5 font-normal text-text-secondary">
              {missing.map((item) => (
                <li key={item}>{missingLabel(item)}</li>
              ))}
            </ul>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 rounded-sm text-caption font-bold text-text underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info"
        >
          Fechar
        </button>
      </div>
    );
  }

  if (!request) return null;

  const label = KIND_LABEL[request.kind] ?? 'Pedido';

  if (request.status === 'queued' || request.status === 'running') {
    return (
      <div role="status" className="flex items-center gap-2.5 rounded-xl border border-info/30 bg-info/10 px-4 py-3 text-small text-text">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-info" aria-hidden="true" />
        <p className="min-w-0 flex-1 font-medium">{label} — em andamento…</p>
      </div>
    );
  }

  if (request.status === 'failed') {
    const known = request.errorCode ? BACKUP_ERROR_MESSAGE[request.errorCode] : null;
    return (
      <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-small text-text">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{known?.title ?? `${label}: não deu certo.`}</p>
          {known && <p className="mt-0.5 text-text-secondary">{known.hint}</p>}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 rounded-sm text-caption font-bold text-text underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info"
        >
          Fechar
        </button>
      </div>
    );
  }

  return (
    <div role="status" className="flex items-start gap-2.5 rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-small text-text">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
      <div className="min-w-0 flex-1 font-medium">{renderDone ? renderDone(request) : `${label} concluído.`}</div>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 rounded-sm text-caption font-bold text-text underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info"
      >
        Fechar
      </button>
    </div>
  );
}
