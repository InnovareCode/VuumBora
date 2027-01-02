import { useId, useState } from 'react';
import { Download, KeyRound, RefreshCw, ShieldPlus } from 'lucide-react';
import { useApi } from '../../context/ApiContext';
import type { BackupKeyReveal, BackupOverview } from '../../api';
import { errorMessage, type ApiError } from '../../api';
import { AuthAlert } from '../auth/AuthAlert';
import { StepUpDialog } from '../security/StepUpDialog';
import { CopyButton } from '../CopyButton';
import { formatDateTime } from '../../lib/format';

const REPLACE_CONFIRM_TEXT = 'TROCAR';

function downloadTextFile(fileName: string, text: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * Chave do backup. Aparece POR INTEIRO só uma vez, na resposta de `POST /key` — este componente nunca a
 * guarda fora do próprio `useState`: sai de tela (`hide`) e o valor é perdido para sempre, nunca vai a
 * storage nem log (contrato, aceite de segurança). Trocar pede digitar "TROCAR" (evita clique duplo
 * acidental) E a reautenticação — a chave nova não abre as cópias antigas.
 */
export function BackupKeyPanel({ overview, onChanged }: { readonly overview: BackupOverview; readonly onChanged: (next: Pick<BackupOverview, 'key'>) => void }) {
  const api = useApi();
  // Id FIXO (não `useId()`): a tela só monta uma instância desta seção, e `BackupMissingSteps` precisa
  // de um alvo estável para "pular para" — o mesmo motivo de `BackupSituationCard`.
  const titleId = 'backup-key-title';
  const confirmId = useId();
  const [replaceStage, setReplaceStage] = useState<'idle' | 'confirming'>('idle');
  const [replaceText, setReplaceText] = useState('');
  const [pendingReplace, setPendingReplace] = useState(false);
  const [pendingGenerate, setPendingGenerate] = useState(false);
  const [reveal, setReveal] = useState<BackupKeyReveal | null>(null);
  const [existsError, setExistsError] = useState<string | null>(null);

  const hasKey = overview.key.fingerprint != null;
  const replaceReady = replaceText.trim().toUpperCase() === REPLACE_CONFIRM_TEXT;

  function handleRejected(error: ApiError): boolean {
    if (error.kind === 'backup_key_exists') {
      setExistsError(errorMessage(error));
      setPendingGenerate(false);
      setPendingReplace(false);
      return true;
    }
    return false;
  }

  function handleReveal(data: BackupKeyReveal) {
    setPendingGenerate(false);
    setPendingReplace(false);
    setReplaceStage('idle');
    setReplaceText('');
    setExistsError(null);
    setReveal(data);
    onChanged({ key: { fingerprint: data.fingerprint, createdAt: data.createdAt, needsNewKey: false } });
  }

  if (reveal) {
    return (
      <section aria-labelledby={titleId} className="space-y-4 rounded-xxl border border-warning/40 bg-warning/10 p-5 sm:p-6">
        <div>
          <h2 id={titleId} className="text-subtitle font-bold text-text">
            Guarde fora do servidor. Sem ela os backups não abrem.
          </h2>
          <p className="mt-1 text-small text-text-secondary">
            Esta é a única vez que a chave aparece inteira. Se fechar esta tela sem guardar, só resta gerar outra, e as cópias feitas com esta não abrem mais.
          </p>
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Chave (impressão digital {reveal.fingerprint})</p>
          <CopyButton value={reveal.key} label="chave do backup" />
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => downloadTextFile(reveal.fileName, reveal.fileText)}
            className="flex h-11 items-center gap-2 rounded-xl border border-border-control bg-surface px-5 text-small font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Baixar arquivo .txt
          </button>
          <button
            type="button"
            onClick={() => setReveal(null)}
            className="flex h-11 items-center gap-2 rounded-xl bg-cta px-5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
          >
            Já guardei, esconder
          </button>
        </div>
      </section>
    );
  }

  return (
    <>
      <section aria-labelledby={titleId} className="space-y-4 rounded-xxl border border-border bg-surface p-5 sm:p-6">
        <div>
          {/* `tabIndex={-1}`: alvo do link "pular para" de `BackupMissingSteps` (ver o mesmo comentário em `GoogleDriveForm`). */}
          <h2 id={titleId} tabIndex={-1} className="scroll-mt-4 rounded-sm text-subtitle font-bold text-text outline-none focus-visible:ring-2 focus-visible:ring-info">
            Chave do backup
          </h2>
          <p className="mt-1 text-small text-text-secondary">As cópias saem do servidor trancadas com uma chave que só você guarda.</p>
        </div>

        {existsError && <AuthAlert kind="warning">{existsError}</AuthAlert>}

        {hasKey ? (
          <div className="space-y-3">
            <dl className="grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Impressão digital da chave atual</dt>
                <dd className="mt-1 font-mono text-small font-medium text-text">{overview.key.fingerprint}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Gerada em</dt>
                <dd className="mt-1 text-small font-medium text-text">{overview.key.createdAt ? formatDateTime(overview.key.createdAt) : '—'}</dd>
              </div>
            </dl>
            {overview.key.needsNewKey && (
              <AuthAlert kind="warning">O serviço de backup trocou a própria chave de segurança — esta chave precisa ser trocada para continuar.</AuthAlert>
            )}

            {replaceStage === 'idle' ? (
              <button
                type="button"
                onClick={() => setReplaceStage('confirming')}
                className="flex h-11 items-center gap-2 rounded-xl border border-border-control bg-surface px-5 text-small font-bold text-danger outline-none transition-colors hover:bg-danger-fill hover:text-white focus-visible:ring-2 focus-visible:ring-info"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Trocar a chave
              </button>
            ) : (
              <div className="space-y-3 rounded-xl border border-danger/30 bg-danger/10 p-4">
                <p className="text-small font-medium text-text">
                  Uma chave nova não abre as cópias que já existem: elas continuam precisando da chave antiga, e o sistema não guarda a antiga. Só troque se a
                  chave atual vazou ou se você já tem as duas guardadas.
                </p>
                <div className="space-y-1.5">
                  <label htmlFor={confirmId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                    Para confirmar, digite {REPLACE_CONFIRM_TEXT}
                  </label>
                  <input
                    id={confirmId}
                    type="text"
                    autoComplete="off"
                    value={replaceText}
                    onChange={(e) => setReplaceText(e.target.value)}
                    className="h-11 w-full max-w-xs rounded-xl border border-border bg-input px-3 font-mono text-small text-text outline-none focus-visible:ring-2 focus-visible:ring-info"
                  />
                </div>
                <div className="flex gap-3">
                  <button
                    type="button"
                    aria-disabled={!replaceReady}
                    onClick={(e) => {
                      if (!replaceReady) e.preventDefault();
                      else setPendingReplace(true);
                    }}
                    className="flex h-11 items-center justify-center rounded-xl bg-danger-fill px-5 text-small font-bold text-white outline-none transition-colors hover:brightness-110 focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                  >
                    Trocar a chave
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReplaceStage('idle');
                      setReplaceText('');
                    }}
                    className="flex h-11 items-center justify-center rounded-xl border border-border-control px-5 text-small font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="flex items-start gap-2 text-small text-text-secondary">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
              Ainda não há chave. Sem ela o backup não sai do servidor e o automático não liga.
            </p>
            <button
              type="button"
              onClick={() => setPendingGenerate(true)}
              className="flex h-12 items-center gap-2 rounded-xl bg-cta px-6 text-body font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
            >
              <ShieldPlus className="h-4 w-4" aria-hidden="true" />
              Gerar chave
            </button>
          </div>
        )}
      </section>

      {pendingGenerate && (
        <StepUpDialog
          title="Confirmar a geração da chave"
          intro="Confirme que é você: esta chave tranca as cópias do banco. Sua senha de acesso ao painel e o código do app autenticador."
          submitLabel="Gerar chave"
          pendingLabel="Gerando…"
          onClose={() => setPendingGenerate(false)}
          run={(stepUp) => api.backup.generateOrReplaceKey(false, stepUp)}
          onRejected={handleRejected}
          onDone={handleReveal}
        />
      )}

      {pendingReplace && (
        <StepUpDialog
          danger
          title="Confirmar a troca da chave"
          intro="Última confirmação: a chave atual deixa de abrir qualquer cópia nova. Sua senha de acesso ao painel e o código do app autenticador."
          submitLabel="Trocar a chave"
          pendingLabel="Trocando…"
          onClose={() => setPendingReplace(false)}
          run={(stepUp) => api.backup.generateOrReplaceKey(true, stepUp)}
          onRejected={handleRejected}
          onDone={handleReveal}
        />
      )}
    </>
  );
}
