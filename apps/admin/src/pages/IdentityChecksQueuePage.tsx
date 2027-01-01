import { memo } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, ScanFace } from 'lucide-react';
import { useIdentityChecks } from '../hooks/useIdentityChecks';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { IdentityCheckReasonBadge } from '../components/identity/IdentityCheckReasonBadge';
import { formatRelativeHours } from '../lib/documentFormat';
import type { AdminIdentityCheckSummary } from '../api';

/**
 * Fila de conferência de selfie (`docs/contrato-foto-motorista.md`, "Painel"): a cada selfie enviada —
 * de rotina ou por aviso de passageiro — alguém da equipe compara contra a foto aprovada. Sem paginação
 * (contrato: até 50, fila curta por natureza); a ordem é a do servidor (aviso de passageiro primeiro,
 * depois a mais antiga) e a tela não reordena.
 */
export function IdentityChecksQueuePage() {
  const { items, loading, refreshing, error, errorKind, reload } = useIdentityChecks();
  const empty = !loading && !error && items.length === 0;

  return (
    <Page
      width="list"
      header={
        <PageHeader
          icon={ScanFace}
          title="Conferir selfies"
          description="Compare a selfie de conferência com a foto aprovada e confirme se é a mesma pessoa."
          actions={
            <button
              type="button"
              onClick={() => void reload()}
              disabled={loading || refreshing}
              className="flex min-h-11 items-center gap-2 rounded-pill border border-border px-4 py-2.5 text-small font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw className={refreshing ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden="true" />
              Atualizar
            </button>
          }
        />
      }
    >
      {loading ? <LoadingState label="Carregando conferências…" /> : null}
      {!loading && error ? <ErrorState message={error} {...(errorKind !== 'forbidden' ? { onRetry: () => void reload() } : {})} /> : null}
      {empty ? <EmptyState title="Nenhuma selfie esperando conferência" hint="Quando um motorista enviar uma selfie, ela aparece aqui." /> : null}

      {!loading && !error && items.length > 0 ? (
        <div className="relative overflow-x-auto rounded-xxl border border-border bg-surface">
          <table className="w-full text-left text-small">
            <caption className="sr-only">Selfies esperando conferência, aviso de passageiro primeiro, depois a mais antiga</caption>
            <thead>
              <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                <th scope="col" className="px-4 py-3">
                  Motorista
                </th>
                <th scope="col" className="px-4 py-3">
                  Motivo
                </th>
                <th scope="col" className="px-4 py-3">
                  Espera
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <QueueRow key={item.checkId} item={item} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Page>
  );
}

const QueueRow = memo(function QueueRow({ item }: { readonly item: AdminIdentityCheckSummary }) {
  const highlighted = item.reason === 'passenger_report';
  return (
    <tr
      className={
        highlighted
          ? 'border-b border-border bg-danger/5 shadow-[inset_4px_0_0_var(--color-danger)] last:border-0'
          : 'border-b border-border last:border-0'
      }
    >
      <td className="px-4 py-3 align-middle">
        <Link
          to={`/identity-checks/${encodeURIComponent(item.checkId)}`}
          className="inline-flex min-h-11 items-center rounded-sm text-body font-semibold text-text underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
        >
          {item.driverName}
        </Link>
      </td>
      <td className="px-4 py-3 align-middle">
        <IdentityCheckReasonBadge reason={item.reason} />
      </td>
      <td className="px-4 py-3 align-middle text-text-secondary">{formatRelativeHours(item.submittedAt)}</td>
    </tr>
  );
});
