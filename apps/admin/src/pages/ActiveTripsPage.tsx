import { memo } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Radio } from 'lucide-react';
import { useActiveTrips } from '../hooks/useActiveTrips';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { TripStatusPill } from '../components/trips/TripStatusPill';
import { formatDateTime, formatShortId } from '../lib/format';
import type { AdminTripSummary } from '../api';

const CATEGORY_LABEL: Readonly<Record<string, string>> = {
  vuumbora: 'VuumBora',
  conforto: 'Conforto',
  motorista_mulher: 'Motorista mulher',
  pet: 'Pet',
  entrega: 'Entrega',
};

/**
 * Operação ao vivo (C15): toda corrida NÃO terminal agora, mais recente primeiro. Atualiza sozinha a
 * cada 15 s (`useActiveTrips`) — ninguém precisa ficar com o dedo no F5 para acompanhar a operação.
 */
export function ActiveTripsPage() {
  const { items, loading, refreshing, error, errorKind, reload } = useActiveTrips();
  const empty = !loading && !error && items.length === 0;

  return (
    <Page
      width="list"
      header={
        <PageHeader
          icon={Radio}
          title="Corridas ao vivo"
          description="Toda corrida em andamento agora. A lista se atualiza sozinha a cada 15 segundos."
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
      {loading ? <LoadingState label="Carregando corridas…" /> : null}
      {!loading && error ? <ErrorState message={error} {...(errorKind !== 'forbidden' ? { onRetry: () => void reload() } : {})} /> : null}
      {empty ? <EmptyState title="Nenhuma corrida em andamento" hint="Volte aqui quando houver uma corrida ativa." /> : null}

      {!loading && !error && items.length > 0 ? (
        <div className="relative overflow-x-auto rounded-xxl border border-border bg-surface">
          <table className="w-full text-left text-small">
            <caption className="sr-only">Corridas ativas, da mais recente para a mais antiga</caption>
            <thead>
              <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                <th scope="col" className="px-4 py-3">
                  Corrida
                </th>
                <th scope="col" className="px-4 py-3">
                  Situação
                </th>
                <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                  Categoria
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  Pedida em
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <TripRow key={item.tripId} item={item} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Page>
  );
}

const TripRow = memo(function TripRow({ item }: { readonly item: AdminTripSummary }) {
  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-4 pb-3 pt-1 align-top">
        <Link
          to={`/trips/${encodeURIComponent(item.tripId)}`}
          className="inline-flex min-h-11 items-center rounded-sm text-body font-semibold text-text underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
          title={item.tripId}
        >
          <span className="font-mono">{formatShortId(item.tripId)}</span>
        </Link>
        <p className="-mt-2 text-caption text-text-secondary">
          {item.driverId ? 'Com motorista atribuído' : 'Sem motorista atribuído ainda'}
        </p>
      </td>
      <td className="px-4 py-3 align-top">
        <TripStatusPill status={item.status} />
      </td>
      <td className="hidden px-4 py-3 align-top text-text-secondary sm:table-cell">{CATEGORY_LABEL[item.categoryId] ?? item.categoryId}</td>
      <td className="hidden px-4 py-3 align-top text-text-secondary md:table-cell">{formatDateTime(item.requestedAt)}</td>
    </tr>
  );
});
