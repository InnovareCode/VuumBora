import { useState } from 'react';
import { Lock, Map, Plug } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { ErrorState, LoadingState } from '../components/RequestState';
import { ConnectionTestPanel } from '../components/integrations/ConnectionTestPanel';
import { DocumentStorageSettingsForm } from '../components/integrations/DocumentStorageSettingsForm';
import { GeoSettingsForm } from '../components/integrations/GeoSettingsForm';
import { IntegrationsLatencyNotice } from '../components/integrations/IntegrationsLatencyNotice';
import { useApi } from '../context/ApiContext';
import { useIntegrationsSettings } from '../hooks/useIntegrationsSettings';
import { errorMessage } from '../api';

/**
 * Mapa (Mapbox, G3) e armazenamento de documentos (G4) — só `dono`. Cada seção aparece ou não segundo o
 * que a visão agregada devolveu: ausente = sem permissão (nunca um erro), não que acontece de verdade
 * aqui (o menu já restringe a rota a `dono`), mas o mesmo contrato que `getAggregatedSettingsForAdmin` usa.
 */
export function IntegrationsSettingsPage() {
  const api = useApi();
  const { state, applyGeo, applyDocumentStorage, retry } = useIntegrationsSettings();
  const [geoDirty, setGeoDirty] = useState(false);
  const [storageDirty, setStorageDirty] = useState(false);

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="Integrações"
          icon={Plug}
          description="Mapa (Mapbox) e armazenamento dos documentos dos motoristas — as duas são credenciais de fornecedor externo."
        />
      }
    >
      {state.status === 'loading' && <LoadingState label="Carregando…" />}
      {state.status === 'error' && <ErrorState message={errorMessage(state.error)} onRetry={retry} />}

      {state.status === 'ready' && (
        <>
          {state.data.geo === undefined && state.data.documentStorage === undefined && (
            <div className="flex items-start gap-2.5 rounded-xxl border border-border bg-elevated px-4 py-4 text-small text-text-secondary">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
              <p>Seu papel não tem acesso a esta configuração.</p>
            </div>
          )}

          {state.data.geo && (
            <section className="space-y-5 rounded-xxl border border-border bg-surface p-5 sm:p-6" aria-labelledby="geo-section-title">
              <div className="flex items-center gap-2">
                <Map className="h-4 w-4 text-text-muted" aria-hidden="true" />
                <h2 id="geo-section-title" className="text-subtitle font-bold text-text">
                  Mapa (Mapbox)
                </h2>
              </div>
              <GeoSettingsForm settings={state.data.geo} onChanged={applyGeo} onConflict={retry} onDirtyChange={setGeoDirty} />
              <ConnectionTestPanel
                title="Testar o token do Mapbox"
                proves="O token salvo é aceito por uma chamada real de geocodificação reversa, agora mesmo."
                doesNotProve="Não prova que o orçamento diário configurado é suficiente para o tráfego real, nem testa a cotação ou a rota inteiras."
                dirty={geoDirty}
                configured={state.data.geo.serverToken === 'set'}
                notConfiguredHint="Salve um token antes de testar."
                run={() => api.integrations.testGeo()}
              />
            </section>
          )}

          {state.data.documentStorage && (
            <section className="space-y-5 rounded-xxl border border-border bg-surface p-5 sm:p-6">
              <DocumentStorageSettingsForm
                settings={state.data.documentStorage}
                onChanged={applyDocumentStorage}
                onConflict={retry}
                onDirtyChange={setStorageDirty}
              />
              <ConnectionTestPanel
                title="Testar o armazenamento"
                proves="A credencial salva alcança o bucket agora mesmo (uma consulta que só LÊ)."
                doesNotProve="Não prova permissão de ESCRITA — o envio de um documento de verdade pode ainda falhar por falta dela."
                dirty={storageDirty}
                configured={state.data.documentStorage.secretAccessKey === 'set' && state.data.documentStorage.bucket != null}
                notConfiguredHint="Salve servidor, região, bucket e credenciais antes de testar."
                run={() => api.integrations.testDocumentStorage()}
              />
            </section>
          )}

          {(state.data.geo || state.data.documentStorage) && <IntegrationsLatencyNotice />}
        </>
      )}
    </Page>
  );
}
