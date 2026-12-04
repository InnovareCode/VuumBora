import { memo, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileLock2, Plus } from 'lucide-react';
import { usePrivacyQueue } from '../hooks/usePrivacyQueue';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { FilterTabs, filterTabId } from '../components/FilterTabs';
import { DueBadge } from '../components/privacy/DueBadge';
import { CreatePrivacyRequestDialog } from '../components/privacy/CreatePrivacyRequestDialog';
import { PRIVACY_REQUEST_STATUS_LABEL, PRIVACY_REQUEST_STATUSES, PRIVACY_REQUEST_TYPE_LABEL, type PrivacyRequestQueueItem, type PrivacyRequestStatus } from '../api';
import { formatCalendarDate } from '../lib/documentFormat';

type DueFilter = 'all' | 'overdue' | 'soon';

const DUE_TABS: ReadonlyArray<{ readonly value: DueFilter; readonly label: string; readonly empty: string }> = [
  { value: 'all', label: 'Todos os prazos', empty: 'Nenhum pedido nesta situação' },
  { value: 'overdue', label: 'Atrasados', empty: 'Nenhum pedido atrasado' },
  { value: 'soon', label: 'Vencem em breve', empty: 'Nenhum pedido vence nos próximos 3 dias' },
];

/**
 * Fila LGPD (L0, `docs/arquitetura-antifraude-e-fila-lgpd.md` §B). Mais recente primeiro (ordem do
 * servidor). Filtro por SITUAÇÃO (select — são 8 valores, não cabem em abas) e por VENCIMENTO (abas:
 * atrasado/vence em breve/todos) — o `due` que o servidor calcula, nunca o estado gravado.
 */
export function PrivacyRequestsQueuePage() {
  const [status, setStatus] = useState<PrivacyRequestStatus | 'all'>('all');
  const [due, setDue] = useState<DueFilter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const idPrefix = useId();
  const panelId = `${idPrefix}-panel`;

  const filter = useMemo(() => ({ ...(status === 'all' ? {} : { status }), ...(due === 'all' ? {} : { due }) }), [status, due]);
  const { items, loading, loadingMore, error, errorKind, nextCursor, reload, loadMore } = usePrivacyQueue(filter);
  const tab = DUE_TABS.find((candidate) => candidate.value === due) ?? DUE_TABS[0]!;
  const empty = !loading && !error && items.length === 0;

  return (
    <Page
      width="list"
      header={
        <PageHeader
          icon={FileLock2}
          title="Privacidade — Pedidos"
          description="Pedidos do titular recebidos por e-mail (LGPD, art. 18 e 20). Vínculo à conta e execução chegam em fases seguintes."
          actions={
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="flex min-h-11 w-fit shrink-0 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Registrar pedido
            </button>
          }
        />
      }
      toolbar={
        <div className="flex flex-wrap items-center gap-3">
          <FilterTabs label="Filtrar por vencimento" options={DUE_TABS} value={due} onChange={setDue} idPrefix={idPrefix} panelId={panelId} />

          <div>
            <label htmlFor={`${idPrefix}-status`} className="sr-only">
              Filtrar por situação
            </label>
            <select
              id={`${idPrefix}-status`}
              value={status}
              onChange={(e) => setStatus(e.target.value as PrivacyRequestStatus | 'all')}
              className="h-11 rounded-pill border border-border-control bg-input px-4 text-small font-semibold text-text outline-none focus-visible:ring-2 focus-visible:ring-info"
            >
              <option value="all">Todas as situações</option>
              {PRIVACY_REQUEST_STATUSES.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {PRIVACY_REQUEST_STATUS_LABEL[candidate]}
                </option>
              ))}
            </select>
          </div>
        </div>
      }
    >
      {notice && (
        <p role="status" className="mb-(--admin-gap-section) rounded-xl border border-success/40 bg-success/10 px-4 py-3 text-small text-text">
          {notice}
        </p>
      )}

      <div role="tabpanel" id={panelId} aria-labelledby={filterTabId(idPrefix, due)} tabIndex={loading || empty ? 0 : undefined} className="rounded-xxl">
        {loading ? <LoadingState label="Carregando pedidos…" /> : null}
        {!loading && error ? <ErrorState message={error} {...(errorKind !== 'forbidden' ? { onRetry: () => void reload() } : {})} /> : null}
        {empty ? <EmptyState title={tab.empty} hint="Troque o filtro, ou registre um pedido recebido por e-mail." /> : null}

        {!loading && !error && items.length > 0 ? (
          <>
            <div className="relative overflow-x-auto rounded-xxl border border-border bg-surface">
              <table className="w-full text-left text-small">
                <caption className="sr-only">Pedidos da fila LGPD, mais recente primeiro</caption>
                <thead>
                  <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                    <th scope="col" className="px-4 py-3">
                      Protocolo e tipo
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Situação
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Prazo
                    </th>
                    <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                      Recebido em
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <QueueRow key={item.id} item={item} />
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
          </>
        ) : null}
      </div>

      {createOpen ? (
        <CreatePrivacyRequestDialog
          onCreated={(created) => {
            setCreateOpen(false);
            setNotice(`Pedido ${created.protocol} registrado.`);
            void reload();
          }}
          onClose={() => setCreateOpen(false)}
        />
      ) : null}
    </Page>
  );
}

const QueueRow = memo(function QueueRow({ item }: { readonly item: PrivacyRequestQueueItem }) {
  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-4 pb-3 pt-1 align-top">
        <Link
          to={`/privacy-requests/${encodeURIComponent(item.id)}`}
          className="inline-flex min-h-11 items-center rounded-sm text-body font-semibold text-text underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
        >
          {item.protocol}
        </Link>
        <p className="-mt-2 text-caption text-text-secondary">{PRIVACY_REQUEST_TYPE_LABEL[item.type]}</p>
      </td>
      <td className="px-4 py-3 align-top">
        <span className="inline-flex min-h-11 items-center text-text-secondary">{PRIVACY_REQUEST_STATUS_LABEL[item.status]}</span>
      </td>
      <td className="px-4 py-3 align-top">
        <DueBadge status={item.dueStatus} dueAt={item.dueAt} />
      </td>
      <td className="hidden px-4 py-3 align-top text-text-secondary sm:table-cell">{formatCalendarDate(item.receivedAt.slice(0, 10))}</td>
    </tr>
  );
});
