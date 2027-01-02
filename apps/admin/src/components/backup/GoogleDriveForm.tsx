import { useId, useState, type FormEvent } from 'react';
import { Link2, Link2Off, PlugZap } from 'lucide-react';
import { useApi } from '../../context/ApiContext';
import type { BackupOverview } from '../../api';
import { AuthAlert } from '../auth/AuthAlert';
import { StepUpDialog } from '../security/StepUpDialog';
import { controlClass } from '../email/SettingField';
import { CopyButton } from '../CopyButton';
import { useBackupRequest } from '../../hooks/useBackupRequest';
import { BackupRequestNotice } from './BackupRequestNotice';
import { formatDateTime } from '../../lib/format';
import { cn } from '../../lib/cn';

const STATUS_LABEL: Record<BackupOverview['google']['status'], string> = {
  disconnected: 'Não conectado',
  connected: 'Conectado',
  revoked: 'Acesso revogado pelo Google',
};
const STATUS_CLASS: Record<BackupOverview['google']['status'], string> = {
  disconnected: 'bg-elevated text-text-secondary',
  connected: 'bg-success/15 text-success',
  revoked: 'bg-danger/15 text-danger',
};

/**
 * Destino do backup: credenciais do app OAuth (Client ID/Secret), o endereço de retorno a cadastrar no
 * Google Cloud, conectar/desconectar a conta e testar a conexão salva. O retorno do consentimento do
 * Google é tratado na TELA (`BackupSettingsPage`, `code`/`state` na URL) — este componente só abre o
 * consentimento e mostra o estado já salvo.
 */
export function GoogleDriveForm({ overview, onChanged, onDisconnected }: { readonly overview: BackupOverview; readonly onChanged: (next: BackupOverview) => void; readonly onDisconnected: () => void }) {
  const api = useApi();
  const baseId = useId();
  const id = (name: string) => `${baseId}-${name}`;
  // Id FIXO (não gerado por `baseId`): `BackupMissingSteps` aponta para ele — a tela só monta uma
  // instância desta seção, mesmo motivo de `backup-key-title` em `BackupKeyPanel`.
  const titleId = 'backup-google-title';
  const [clientId, setClientId] = useState(overview.google.clientId ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const [saved, setSaved] = useState(false);
  const [pendingCredentials, setPendingCredentials] = useState(false);
  const [pendingConnect, setPendingConnect] = useState(false);
  const [pendingDisconnect, setPendingDisconnect] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const test = useBackupRequest();
  const disconnect = useBackupRequest(onDisconnected);
  const [testing, setTesting] = useState(false);

  const dirty = clientId.trim() !== (overview.google.clientId ?? '') || clientSecret !== '';

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!dirty || pendingCredentials) return;
    setSaved(false);
    setPendingCredentials(true);
  }

  async function handleTest() {
    if (testing || test.pending) return;
    setTesting(true);
    test.begin(await api.backup.testConnection());
    setTesting(false);
  }

  function renderTestDone() {
    return <p>Conexão aceita agora mesmo — a pasta do Drive respondeu.</p>;
  }

  function renderDisconnectDone() {
    return <p>Conta desconectada. O backup automático foi desligado.</p>;
  }

  return (
    <>
      <section aria-labelledby={titleId} className="space-y-5 rounded-xxl border border-border bg-surface p-5 sm:p-6">
        <div>
          {/* `tabIndex={-1}`: alvo do link "pular para" de `BackupMissingSteps` — sem isto, o clique rola a tela mas
              não move o foco do teclado nem é anunciado pelo leitor de tela. */}
          <h2 id={titleId} tabIndex={-1} className="scroll-mt-4 rounded-sm text-subtitle font-bold text-text outline-none focus-visible:ring-2 focus-visible:ring-info">
            Google Drive
          </h2>
          <p className="mt-1 text-small text-text-secondary">Onde as cópias ficam guardadas, fora do servidor do banco.</p>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={id('client-id')} className="flex min-h-6 items-center text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                ID do cliente
              </label>
              <input
                id={id('client-id')}
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={clientId}
                onChange={(e) => {
                  setClientId(e.target.value);
                  setSaved(false);
                }}
                className={controlClass}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <label htmlFor={id('client-secret')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                  Chave secreta do cliente
                </label>
                <span className={cn('inline-flex shrink-0 items-center rounded-pill px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide', overview.google.hasClientSecret ? 'bg-success/15 text-success' : 'bg-elevated text-text-secondary')}>
                  {overview.google.hasClientSecret ? 'Salva' : 'Falta'}
                </span>
              </div>
              <input
                id={id('client-secret')}
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                placeholder={overview.google.hasClientSecret ? 'Salva. Digite só para trocar' : ''}
                value={clientSecret}
                onChange={(e) => {
                  setClientSecret(e.target.value);
                  setSaved(false);
                }}
                className={controlClass}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Endereço de retorno</p>
            <CopyButton value={overview.google.redirectUri} label="endereço de retorno" />
            <p className="text-caption text-text-muted">No Google Cloud, cole este endereço em "URIs de redirecionamento autorizados".</p>
          </div>

          <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center">
            <button
              type="submit"
              aria-disabled={!dirty || pendingCredentials}
              onClick={(e) => {
                if (!dirty || pendingCredentials) e.preventDefault();
              }}
              className="flex h-12 items-center justify-center rounded-xl bg-cta px-6 text-body font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-cta"
            >
              Salvar credenciais
            </button>
            <p role="status" className="text-small font-medium text-text-secondary">
              {saved ? 'Credenciais salvas.' : dirty ? 'Há alterações não salvas.' : ''}
            </p>
          </div>
        </form>

        <div className="space-y-3 border-t border-border pt-5">
          <div className="flex flex-wrap items-center gap-3">
            <span className={cn('inline-flex items-center rounded-pill px-3 py-1 text-caption font-bold uppercase tracking-wide', STATUS_CLASS[overview.google.status])}>
              {STATUS_LABEL[overview.google.status]}
            </span>
            {overview.google.email && (
              <p className="text-small text-text-secondary">
                Conectado como <strong className="font-bold text-text">{overview.google.email}</strong>
                {overview.google.connectedAt ? ` em ${formatDateTime(overview.google.connectedAt)}` : ''}.
              </p>
            )}
          </div>

          {connectError && <AuthAlert kind="warning">{connectError}</AuthAlert>}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setPendingConnect(true)}
              className={cn(
                'flex h-11 items-center gap-2 rounded-xl px-5 text-small font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-info',
                overview.google.status === 'connected' ? 'border border-border-control bg-surface text-text hover:bg-elevated' : 'bg-cta text-on-cta hover:bg-cta-pressed',
              )}
            >
              <Link2 className="h-4 w-4" aria-hidden="true" />
              {overview.google.status === 'connected' ? 'Reconectar com Google' : 'Conectar com Google'}
            </button>
            {overview.google.status === 'connected' && (
              <button
                type="button"
                onClick={() => setPendingDisconnect(true)}
                className="flex h-11 items-center gap-2 rounded-xl border border-border-control bg-surface px-5 text-small font-bold text-danger outline-none transition-colors hover:bg-danger-fill hover:text-white focus-visible:ring-2 focus-visible:ring-info"
              >
                <Link2Off className="h-4 w-4" aria-hidden="true" />
                Desconectar
              </button>
            )}
            {overview.google.status === 'connected' && (<button
              type="button"
              aria-disabled={testing || test.pending}
              onClick={(e) => {
                if (testing || test.pending) e.preventDefault();
                else void handleTest();
              }}
              className="flex h-11 items-center gap-2 rounded-xl border border-border-control bg-surface px-5 text-small font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
            >
              <PlugZap className="h-4 w-4" aria-hidden="true" />
              Testar conexão
            </button>)}
          </div>

          <BackupRequestNotice request={test.request} error={test.error} onDismiss={test.clear} renderDone={renderTestDone} />
          <BackupRequestNotice request={disconnect.request} error={disconnect.error} onDismiss={disconnect.clear} renderDone={renderDisconnectDone} />
        </div>
      </section>

      {pendingCredentials && (
        <StepUpDialog
          title="Confirmar as credenciais do Google"
          intro="Confirme que é você: estas credenciais dão acesso à pasta do Drive que guarda os backups. Sua senha de acesso ao painel e o código do app autenticador."
          submitLabel="Confirmar e salvar"
          pendingLabel="Salvando…"
          onClose={() => setPendingCredentials(false)}
          run={(stepUp) => api.backup.saveGoogleCredentials({ clientId: clientId.trim(), ...(clientSecret !== '' ? { clientSecret } : {}) }, stepUp)}
          onDone={(next) => {
            setPendingCredentials(false);
            setClientSecret('');
            setSaved(true);
            onChanged(next);
          }}
        />
      )}

      {pendingConnect && (
        <StepUpDialog
          title="Conectar com o Google"
          intro="Você vai sair para a tela de permissão do Google e voltar aqui mesmo, na tela de Backup. Sua senha de acesso ao painel e o código do app autenticador."
          submitLabel="Continuar para o Google"
          pendingLabel="Abrindo…"
          onClose={() => setPendingConnect(false)}
          run={(stepUp) => api.backup.startGoogleAuth(stepUp)}
          onRejected={(error) => {
            if (error.kind === 'backup_incomplete') {
              setConnectError('Salve o ID e a chave secreta do cliente antes de conectar.');
              setPendingConnect(false);
              return true;
            }
            return false;
          }}
          onDone={({ url }) => {
            setConnectError(null);
            window.location.assign(url);
          }}
        />
      )}

      {pendingDisconnect && (
        <StepUpDialog
          danger
          title="Desconectar do Google?"
          intro="O backup automático será desligado. As cópias já enviadas ao Drive continuam lá — isto só para de mandar cópias novas. Confirme com sua senha e o código do app autenticador."
          submitLabel="Desconectar"
          pendingLabel="Desconectando…"
          onClose={() => setPendingDisconnect(false)}
          run={(stepUp) => api.backup.disconnectGoogle(stepUp)}
          onDone={(request) => {
            setPendingDisconnect(false);
            disconnect.begin({ ok: true, data: request, origin: 'real' });
          }}
        />
      )}
    </>
  );
}
