import { useEffect, useState } from 'react';
import { HardDriveDownload } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { ErrorState, LoadingState } from '../components/RequestState';
import { useApi } from '../context/ApiContext';
import { useBackupOverview } from '../hooks/useBackupOverview';
import { useBackupRequest } from '../hooks/useBackupRequest';
import { BackupRequestNotice } from '../components/backup/BackupRequestNotice';
import { BackupMissingSteps } from '../components/backup/BackupMissingSteps';
import { BackupSituationCard } from '../components/backup/BackupSituationCard';
import { BackupScheduleForm } from '../components/backup/BackupScheduleForm';
import { GoogleDriveForm } from '../components/backup/GoogleDriveForm';
import { BackupKeyPanel } from '../components/backup/BackupKeyPanel';
import { BackupVerifyPanel } from '../components/backup/BackupVerifyPanel';
import { BackupRunsTable } from '../components/backup/BackupRunsTable';
import { BackupFilesTable } from '../components/backup/BackupFilesTable';

/** Texto do parâmetro `error` que o próprio Google manda no retorno (antes de qualquer `code`/`state` existir). */
const GOOGLE_QUERY_ERROR_MESSAGE: Record<string, string> = {
  access_denied: 'Você cancelou a autorização no Google.',
};

/**
 * Configurações > Backup (só `dono`, `docs/contrato-admin-backup.md`). O retorno do consentimento do
 * Google chega como `?code=&state=` (ou `?error=`) nesta MESMA rota — a URL é limpa ANTES de qualquer
 * chamada (aceite), para um F5 nunca reenviar um código já usado.
 */
export function BackupSettingsPage() {
  const api = useApi();
  const { state, apply, retry, refresh } = useBackupOverview();
  const googleReturn = useBackupRequest(() => void refresh());
  const [googleReturnError, setGoogleReturnError] = useState<string | null>(null);
  const [runsKey, setRunsKey] = useState(0);
  const [filesKey, setFilesKey] = useState(0);

  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const oauthState = url.searchParams.get('state');
    const oauthError = url.searchParams.get('error');
    if (!code && !oauthState && !oauthError) return;
    // Limpa a URL IMEDIATAMENTE — antes de qualquer `await` — senão recarregar a página reenvia um código já usado.
    window.history.replaceState(null, '', url.pathname);
    if (oauthError) {
      setGoogleReturnError(GOOGLE_QUERY_ERROR_MESSAGE[oauthError] ?? 'O Google não concluiu a conexão. Clique em "Conectar com Google" para tentar de novo.');
      return;
    }
    if (code && oauthState) void api.backup.finishGoogleAuth(code, oauthState).then(googleReturn.begin);
    // Roda só uma vez, ao montar — é a URL de carregamento da página, não algo que muda depois.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleGoogleConnected() {
    return <p>Conta Google conectada. Use "Fazer backup agora" para provar que a pasta recebe o arquivo.</p>;
  }

  function afterScheduleSave() {
    void refresh();
  }

  function afterRunSettled() {
    void refresh();
    setRunsKey((v) => v + 1);
    setFilesKey((v) => v + 1);
  }

  function afterVerifySettled() {
    void refresh();
    setRunsKey((v) => v + 1);
  }

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="Backup"
          icon={HardDriveDownload}
          description="Cópia diária dos dados, das fotos e dos documentos no Google Drive, com aviso por e-mail se atrasar."
        />
      }
    >
      {googleReturnError && (
        <div role="alert" className="rounded-xxl border border-danger/40 bg-danger/10 px-4 py-3.5 text-small font-medium text-text">
          {googleReturnError}
        </div>
      )}
      <BackupRequestNotice request={googleReturn.request} error={googleReturn.error} onDismiss={googleReturn.clear} renderDone={handleGoogleConnected} />

      {state.status === 'loading' && <LoadingState label="Carregando backup…" />}
      {state.status === 'error' && <ErrorState message="Não deu para carregar o backup" onRetry={retry} />}

      {state.status === 'ready' && (
        <>
          <BackupSituationCard overview={state.data} />
          <BackupMissingSteps missing={state.data.missing} />
          <BackupScheduleForm overview={state.data} onChanged={apply} onRunSettled={afterRunSettled} />
          <GoogleDriveForm
            overview={state.data}
            onChanged={(next) => {
              apply(next);
              afterScheduleSave();
            }}
            onDisconnected={() => void refresh()}
          />
          <BackupKeyPanel
            overview={state.data}
            onChanged={(patch) => {
              apply({ ...state.data, ...patch });
              setFilesKey((v) => v + 1);
            }}
          />
          <BackupVerifyPanel overview={state.data} onSettled={afterVerifySettled} />
          <BackupRunsTable key={`runs-${runsKey}`} />
          <BackupFilesTable key={`files-${filesKey}`} connected={state.data.google.status === 'connected'} />
        </>
      )}
    </Page>
  );
}
