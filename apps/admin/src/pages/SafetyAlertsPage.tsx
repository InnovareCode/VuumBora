import { memo } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, ShieldAlert, Siren } from 'lucide-react';
import { useSafetyAlerts } from '../hooks/useSafetyAlerts';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { formatDateTime, formatShortId } from '../lib/format';
import type { AdminSafetyAlertSummary } from '../api';

const RAISED_BY_LABEL: Readonly<Record<AdminSafetyAlertSummary['raisedByRole'], string>> = {
  passenger: 'Passageiro',
  driver: 'Motorista',
};

/** Selo por `kind` (docs/contrato-foto-motorista.md): SOS continua vermelho; "outra pessoa" tem ícone e texto próprios. */
function AlertKindPill({ kind }: { readonly kind: AdminSafetyAlertSummary['kind'] }) {
  if (kind === 'driver_mismatch') {
    return (
      <span className="inline-flex w-fit items-center gap-1.5 rounded-pill bg-danger-fill px-2.5 py-1 text-caption font-bold text-white">
        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
        Não é o motorista da foto
      </span>
    );
  }
  return (
    <span className="inline-flex w-fit items-center gap-1.5 rounded-pill bg-danger-fill px-2.5 py-1 text-caption font-bold text-white">
      <Siren className="h-3.5 w-3.5" aria-hidden="true" />
      SOS
    </span>
  );
}

/**
 * Quadro `ops.sos` (§8/C15 + docs/contrato-foto-motorista.md): todo acionamento de SOS e todo aviso de
 * "não é o motorista da foto" caem aqui. Os dois nascem no servidor — sem esta tela, a operação não
 * fica sabendo. Mais recente primeiro, paginado por cursor (a tabela cresce sem teto, nunca "tudo de
 * uma vez").
 */
export function SafetyAlertsPage() {
  const { items, loading, loadingMore, refreshing, error, errorKind, nextCursor, reload, loadMore } = useSafetyAlerts();
  const empty = !loading && !error && items.length === 0;

  return (
    <Page
      width="list"
      header={
        <PageHeader
          icon={Siren}
          title="Alertas de segurança"
          description="Acionamentos de SOS e avisos de que o motorista não bate com a foto aprovada, do mais recente para o mais antigo."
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
      {loading ? <LoadingState label="Carregando alertas…" /> : null}
      {!loading && error ? <ErrorState message={error} {...(errorKind !== 'forbidden' ? { onRetry: () => void reload() } : {})} /> : null}
      {empty ? <EmptyState title="Nenhum alerta de segurança" hint="Quando alguém acionar o SOS ou avisar que o motorista não bate com a foto, aparece aqui." /> : null}

      {!loading && !error && items.length > 0 ? (
        <div>
          <div className="relative overflow-x-auto rounded-xxl border border-border bg-surface">
            <table className="w-full text-left text-small">
              <caption className="sr-only">Alertas de segurança, do mais recente para o mais antigo</caption>
              <thead>
                <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                  <th scope="col" className="px-4 py-3">
                    Alerta
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Corrida
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Acionado por
                  </th>
                  <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                    Localização
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <AlertRow key={item.alertId} item={item} />
                ))}
              </tbody>
            </table>
          </div>

          {nextCursor ? (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="min-h-11 rounded-pill border border-border px-5 py-2.5 text-small font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loadingMore ? 'Carregando…' : 'Carregar mais'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </Page>
  );
}

const AlertRow = memo(function AlertRow({ item }: { readonly item: AdminSafetyAlertSummary }) {
  return (
    // Faixa à esquerda (mesmo padrão da linha "vencida" da fila de documentos): TODO alerta aqui é
    // urgência, não só uma condição de alguns — por isso o destaque é da linha inteira, sempre.
    <tr className="border-b border-border bg-danger/5 last:border-0">
      <td className="px-4 pb-3 pt-1 align-top shadow-[inset_4px_0_0_var(--color-danger)]">
        <AlertKindPill kind={item.kind} />
        <p className="-mt-0 pt-1 text-caption text-text-secondary">{formatDateTime(item.createdAt)}</p>
      </td>
      <td className="px-4 py-3 align-top">
        <Link
          to={`/trips/${encodeURIComponent(item.tripId)}`}
          className="inline-flex min-h-11 items-center rounded-sm text-body font-semibold text-text underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
          title={item.tripId}
        >
          <span className="font-mono">{formatShortId(item.tripId)}</span>
        </Link>
      </td>
      <td className="px-4 py-3 align-top text-text-secondary">
        {RAISED_BY_LABEL[item.raisedByRole]}
        <p className="font-mono text-caption">{formatShortId(item.raisedById)}</p>
      </td>
      <td className="hidden px-4 py-3 align-top text-text-secondary sm:table-cell">
        {item.point ? `${item.point.latitude.toFixed(5)}, ${item.point.longitude.toFixed(5)}` : 'Sem localização'}
      </td>
    </tr>
  );
});
