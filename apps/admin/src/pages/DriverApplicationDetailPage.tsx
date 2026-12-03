import { useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { X } from 'lucide-react';
import { useDriverApplicationDetail } from '../hooks/useDriverApplicationDetail';
import { useAuth } from '../context/AuthContext';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { StatusPill } from '../components/StatusPill';
import { CopyButton } from '../components/CopyButton';
import { DecisionActions } from '../components/DecisionActions';
import { DecisionRecord } from '../components/DecisionRecord';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { canDecideDriverApplications } from '../lib/permissions';
import { formatDateTime, formatTristate } from '../lib/format';

export function DriverApplicationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { admin } = useAuth();
  const { data, loading, error, reload } = useDriverApplicationDetail(id ?? '');
  // Sobrevive ao `reload()` (que zera `data` por um instante) — se não fosse
  // estado próprio da página, o aviso de conflito desapareceria e voltaria
  // junto com o loading, em vez de ficar visível até a pessoa fechar.
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  return (
    <Page
      width="detail"
      back={{ to: '/driver-applications', label: 'Voltar para a lista' }}
      header={
        <PageHeader
          title={data ? data.name : 'Candidatura de motorista'}
          badge={data && <StatusPill status={data.status} />}
          description={data && `Candidatura recebida em ${formatDateTime(data.createdAt)} · origem: ${data.source}`}
        />
      }
    >
      {conflictNotice && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-small text-text"
        >
          <span>{conflictNotice}</span>
          <button
            type="button"
            onClick={() => setConflictNotice(null)}
            aria-label="Fechar aviso"
            className="-my-2.5 -mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-text-muted outline-none transition-colors hover:text-text focus-visible:ring-2 focus-visible:ring-info"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {loading ? <LoadingState label="Carregando candidatura…" /> : null}
      {!loading && error ? <ErrorState message={error} onRetry={reload} /> : null}
      {!loading && !error && !data ? <EmptyState title="Candidatura não encontrada" /> : null}

      {!loading && !error && data ? (
        <>
          {data.status === 'pending' && canDecideDriverApplications(admin?.role) ? (
            <DecisionActions
              applicationId={data.id}
              applicantName={data.name}
              onDecided={() => {
                setConflictNotice(null);
                void reload();
              }}
              onConflict={() => {
                setConflictNotice(
                  'Esta candidatura já foi decidida (por você ou por outra pessoa) enquanto a confirmação estava em andamento. A situação atual está abaixo.',
                );
                void reload();
              }}
            />
          ) : null}

          {data.status !== 'pending' ? <DecisionRecord application={data} /> : null}

          <div className="rounded-xxl border border-border bg-surface p-6">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field label="E-mail">
                <CopyButton value={data.email} label="e-mail" />
              </Field>
              <Field label="Telefone">
                <CopyButton value={data.phone} label="telefone" />
              </Field>
              <Field label="Cidade">
                <span className="text-body text-text">{data.city}</span>
              </Field>
              <Field label="Estado">
                <span className="text-body text-text">{data.state}</span>
              </Field>
              <Field label="Já dirige por aplicativo">
                <span className="text-body text-text">{formatTristate(data.alreadyDrivesForApp)}</span>
              </Field>
              <Field label="Tem veículo próprio">
                <span className="text-body text-text">{formatTristate(data.hasOwnVehicle)}</span>
              </Field>
            </div>

            <p className="mt-6 border-t border-dashed border-border pt-4 text-small text-text-muted">
              Esta é a candidatura da etapa 1 (pré-cadastro, pelo site). Documento, veículo detalhado e endereço são
              coletados na etapa 2, dentro do app do motorista, depois da aprovação aqui.
            </p>
          </div>
        </>
      ) : null}
    </Page>
  );
}

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-caption font-semibold uppercase tracking-wide text-text-muted">{label}</span>
      {children}
    </div>
  );
}
