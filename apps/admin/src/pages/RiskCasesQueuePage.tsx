import { memo, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, ShieldAlert } from 'lucide-react';
import { useRiskCaseQueue } from '../hooks/useRiskCaseQueue';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { RiskPriorityBadge } from '../components/risk/RiskPriorityBadge';
import { RiskStatusBadge } from '../components/risk/RiskStatusBadge';
import { OpenRiskCaseDialog } from '../components/risk/OpenRiskCaseDialog';
import {
  RISK_CASE_PRIORITIES,
  RISK_CASE_PRIORITY_LABEL,
  RISK_CASE_STATUSES,
  RISK_CASE_STATUS_LABEL,
  RISK_SUBJECT_KINDS,
  RISK_SUBJECT_KIND_LABEL,
  type RiskCasePriority,
  type RiskCaseQueueItem,
  type RiskCaseStatus,
  type RiskSubjectKind,
} from '../api';
import { formatDateTime, formatShortId } from '../lib/format';

/**
 * Fila de casos do antifraude (A2, `docs/arquitetura-antifraude-e-fila-lgpd.md` §A6). Sem nome nem
 * e-mail aqui — só o detalhe mostra (regra do briefing): a lista identifica o sujeito só pelo tipo e
 * pelo ID da conta, igual a `PrivacyRequestsQueuePage`/`DocumentReviewQueuePage`. Prioridade ALTA tem
 * selo bem visível (`RiskPriorityBadge`), para quem abre a tela achar o caso urgente sem precisar filtrar.
 */
export function RiskCasesQueuePage() {
  const [status, setStatus] = useState<RiskCaseStatus | 'all'>('all');
  const [priority, setPriority] = useState<RiskCasePriority | 'all'>('all');
  const [subjectKind, setSubjectKind] = useState<RiskSubjectKind | 'all'>('all');
  const [openCaseDialog, setOpenCaseDialog] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const idPrefix = useId();

  const filter = useMemo(
    () => ({
      ...(status === 'all' ? {} : { status }),
      ...(priority === 'all' ? {} : { priority }),
      ...(subjectKind === 'all' ? {} : { subjectKind }),
    }),
    [status, priority, subjectKind],
  );
  const { items, loading, loadingMore, error, errorKind, nextCursor, reload, loadMore } = useRiskCaseQueue(filter);
  const empty = !loading && !error && items.length === 0;

  return (
    <Page
      width="list"
      header={
        <PageHeader
          icon={ShieldAlert}
          title="Segurança — Casos"
          description="Casos abertos pela varredura do antifraude: sinais, contenções e a decisão de cada um."
          actions={
            <button
              type="button"
              onClick={() => setOpenCaseDialog(true)}
              className="flex min-h-11 w-fit shrink-0 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Abrir caso à mão
            </button>
          }
        />
      }
      toolbar={
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label htmlFor={`${idPrefix}-status`} className="sr-only">
              Filtrar por situação
            </label>
            <select
              id={`${idPrefix}-status`}
              value={status}
              onChange={(e) => setStatus(e.target.value as RiskCaseStatus | 'all')}
              className="h-11 rounded-pill border border-border-control bg-input px-4 text-small font-semibold text-text outline-none focus-visible:ring-2 focus-visible:ring-info"
            >
              <option value="all">Todas as situações</option>
              {RISK_CASE_STATUSES.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {RISK_CASE_STATUS_LABEL[candidate]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={`${idPrefix}-priority`} className="sr-only">
              Filtrar por prioridade
            </label>
            <select
              id={`${idPrefix}-priority`}
              value={priority}
              onChange={(e) => setPriority(e.target.value as RiskCasePriority | 'all')}
              className="h-11 rounded-pill border border-border-control bg-input px-4 text-small font-semibold text-text outline-none focus-visible:ring-2 focus-visible:ring-info"
            >
              <option value="all">Todas as prioridades</option>
              {RISK_CASE_PRIORITIES.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {RISK_CASE_PRIORITY_LABEL[candidate]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={`${idPrefix}-subject`} className="sr-only">
              Filtrar por tipo de sujeito
            </label>
            <select
              id={`${idPrefix}-subject`}
              value={subjectKind}
              onChange={(e) => setSubjectKind(e.target.value as RiskSubjectKind | 'all')}
              className="h-11 rounded-pill border border-border-control bg-input px-4 text-small font-semibold text-text outline-none focus-visible:ring-2 focus-visible:ring-info"
            >
              <option value="all">Passageiro e motorista</option>
              {RISK_SUBJECT_KINDS.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {RISK_SUBJECT_KIND_LABEL[candidate]}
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

      {loading ? <LoadingState label="Carregando casos…" /> : null}
      {!loading && error ? <ErrorState message={error} {...(errorKind !== 'forbidden' ? { onRetry: () => void reload() } : {})} /> : null}
      {empty ? <EmptyState title="Nenhum caso nesta combinação de filtros" hint="Troque o filtro para ver outros casos." /> : null}

      {!loading && !error && items.length > 0 ? (
        <>
          <div className="relative overflow-x-auto rounded-xxl border border-border bg-surface">
            <table className="w-full text-left text-small">
              <caption className="sr-only">Casos do antifraude</caption>
              <thead>
                <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                  <th scope="col" className="px-4 py-3">
                    Sujeito
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Situação
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Prioridade
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Sinais
                  </th>
                  <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                    Aberto em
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

      {openCaseDialog ? (
        <OpenRiskCaseDialog
          onOpened={(opened) => {
            setOpenCaseDialog(false);
            setNotice(`Caso aberto para ${RISK_SUBJECT_KIND_LABEL[opened.subjectKind]} ${formatShortId(opened.subjectAccountId)}.`);
            void reload();
          }}
          onClose={() => setOpenCaseDialog(false)}
        />
      ) : null}
    </Page>
  );
}

const QueueRow = memo(function QueueRow({ item }: { readonly item: RiskCaseQueueItem }) {
  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-4 pb-3 pt-1 align-top">
        <Link
          to={`/risk-cases/${encodeURIComponent(item.id)}`}
          className="inline-flex min-h-11 items-center rounded-sm text-body font-semibold text-text underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
        >
          {RISK_SUBJECT_KIND_LABEL[item.subjectKind]}
        </Link>
        <p className="-mt-2 text-caption text-text-secondary">{formatShortId(item.subjectAccountId)}</p>
      </td>
      <td className="px-4 py-3 align-top">
        <RiskStatusBadge status={item.status} />
      </td>
      <td className="px-4 py-3 align-top">
        <RiskPriorityBadge priority={item.priority} />
      </td>
      <td className="px-4 py-3 align-top text-text-secondary">
        {item.signalCount} {item.signalCount === 1 ? 'sinal' : 'sinais'}
        {item.lastSignalAt ? <span className="block text-caption text-text-muted">último em {formatDateTime(item.lastSignalAt)}</span> : null}
      </td>
      <td className="hidden px-4 py-3 align-top text-text-secondary sm:table-cell">{formatDateTime(item.openedAt)}</td>
    </tr>
  );
});
