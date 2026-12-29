import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Gavel, ShieldOff, UserCheck } from 'lucide-react';
import { useRiskCaseDetail } from '../hooks/useRiskCaseDetail';
import { useApi } from '../context/ApiContext';
import { useAuth } from '../context/AuthContext';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { PageSection } from '../components/layout/PageSection';
import { RiskPriorityBadge } from '../components/risk/RiskPriorityBadge';
import { RiskStatusBadge } from '../components/risk/RiskStatusBadge';
import { ResolveRiskCaseDialog } from '../components/risk/ResolveRiskCaseDialog';
import { ReleaseRiskHoldDialog } from '../components/risk/ReleaseRiskHoldDialog';
import { CopyButton } from '../components/CopyButton';
import { createIdempotencyKey } from '../lib/idempotency';
import { riskActionConflictMessage } from '../lib/riskFeedback';
import {
  RISK_CASE_RESOLUTION_LABEL,
  RISK_HOLD_KIND_LABEL,
  RISK_HOLD_RELEASE_REASON_LABEL,
  RISK_SUBJECT_KIND_LABEL,
  errorMessage,
  type RiskCaseHold,
  type RiskCaseSignal,
} from '../api';
import { formatDateTime, formatShortId } from '../lib/format';

const SUBJECT_STATUS_LABEL: Record<string, string> = {
  active: 'Ativa',
  blocked: 'Bloqueada',
};

/**
 * Detalhe de UM caso do antifraude (§A6) — sujeito resumido, sinais, contenções e a decisão. Cada
 * visita a esta tela é uma visualização auditada (`risk_case.viewed`), por isso ela nunca pré-carrega
 * em segundo plano (mesmo cuidado de `PrivacyRequestDetailPage`).
 */
export function RiskCaseDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const api = useApi();
  const { admin } = useAuth();
  const { data, loading, error, errorKind, reload, revokeAccess } = useRiskCaseDetail(id);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [releaseHold, setReleaseHold] = useState<{ readonly id: string; readonly kind: RiskCaseHold['kind'] } | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);

  const assignedToMe = !!data && !!admin && data.assignedTo === admin.id;

  async function handleAssign() {
    if (!data || assigning) return;
    setAssigning(true);
    setAssignError(null);
    const result = await api.risk.assignCase(data.id, createIdempotencyKey());
    setAssigning(false);
    if (result.ok) {
      void reload();
      return;
    }
    if (result.error.kind === 'forbidden') {
      revokeAccess();
      return;
    }
    const conflictMessage = riskActionConflictMessage(result.error);
    if (conflictMessage) {
      setAssignError(conflictMessage);
      void reload();
      return;
    }
    setAssignError(errorMessage(result.error));
  }

  return (
    <Page
      width="detail"
      back={{ to: '/risk-cases', label: 'Voltar para a fila de casos' }}
      header={
        <PageHeader
          title={data ? RISK_SUBJECT_KIND_LABEL[data.subjectKind] : 'Caso'}
          badge={
            data && (
              <span className="flex flex-wrap items-center gap-2">
                <RiskStatusBadge status={data.status} />
                <RiskPriorityBadge priority={data.priority} />
              </span>
            )
          }
          description={
            data
              ? `Conta ${formatShortId(data.subjectAccountId)} · ${data.signalCount} ${data.signalCount === 1 ? 'sinal' : 'sinais'} · ${
                  data.assignedTo ? `Assumido por ${assignedToMe ? 'você' : formatShortId(data.assignedTo)}` : 'Sem responsável ainda'
                }`
              : undefined
          }
          actions={
            data && data.status !== 'resolved' ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleAssign()}
                  disabled={assigning}
                  className="flex min-h-11 w-fit shrink-0 items-center gap-2 rounded-pill border border-border-control px-5 py-2.5 text-small font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {assigning ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-text/30 border-t-text" aria-hidden="true" /> : <UserCheck className="h-4 w-4" aria-hidden="true" />}
                  {assigning ? 'Assumindo…' : assignedToMe ? 'Reassumir para mim' : 'Assumir caso'}
                </button>
                <button
                  type="button"
                  onClick={() => setResolveOpen(true)}
                  className="flex min-h-11 w-fit shrink-0 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
                >
                  <Gavel className="h-4 w-4" aria-hidden="true" />
                  Resolver caso
                </button>
              </>
            ) : undefined
          }
        />
      }
    >
      {assignError && (
        <p role="alert" className="mb-(--admin-gap-section) rounded-xl border border-danger/30 bg-danger-fill px-4 py-3 text-small text-text">
          {assignError}
        </p>
      )}

      {loading ? <LoadingState label="Carregando caso…" /> : null}
      {!loading && error ? <ErrorState message={error} {...(errorKind !== 'forbidden' && errorKind !== 'not_found' ? { onRetry: () => void reload() } : {})} /> : null}
      {!loading && !error && !data ? <EmptyState title="Caso não encontrado" /> : null}

      {!loading && !error && data ? (
        <div className="flex flex-col gap-(--admin-gap-section)">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <PageSection title="Sujeito">
              {data.subject ? (
                <dl className="flex flex-col gap-3 text-small">
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Nome e identificador</dt>
                    <dd className="mt-1 text-text-secondary">
                      {data.subject.fullName} · {data.subject.publicId}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">E-mail</dt>
                    <dd className="mt-1">
                      <CopyButton value={data.subject.email} label="e-mail do sujeito" />
                    </dd>
                  </div>
                  {data.subject.phone ? (
                    <div>
                      <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Telefone</dt>
                      <dd className="mt-1">
                        <CopyButton value={data.subject.phone} label="telefone do sujeito" />
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Situação da conta</dt>
                    <dd className="mt-1 text-text-secondary">
                      {SUBJECT_STATUS_LABEL[data.subject.status] ?? data.subject.status}
                      {data.subject.blockedAt ? ` — bloqueada em ${formatDateTime(data.subject.blockedAt)}` : ''}
                    </dd>
                  </div>
                  {data.subjectKind === 'driver' && data.subject.driverStatus ? (
                    <div>
                      <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Situação do motorista</dt>
                      <dd className="mt-1 text-text-secondary">
                        {data.subject.driverStatus}
                        {data.subject.suspendedAt ? ` — suspenso em ${formatDateTime(data.subject.suspendedAt)}` : ''}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              ) : (
                <EmptyState title="Conta não existe mais" hint="Foi excluída (ex.: pedido de LGPD) depois que este caso foi aberto." />
              )}
            </PageSection>

            <PageSection title="Decisão">
              {/* Código COMPLETO: quem atende a fila de privacidade precisa dele para ligar um pedido de revisão (art. 20). */}
              <div className="mb-3 text-small">
                <p className="text-caption font-semibold uppercase tracking-wide text-text-muted">Código do caso</p>
                <div className="mt-1">
                  <CopyButton value={data.id} label="código do caso" />
                </div>
              </div>
              {data.status === 'resolved' && data.resolution ? (
                <dl className="flex flex-col gap-3 text-small">
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Resolução</dt>
                    <dd className="mt-1 text-text-secondary">{RISK_CASE_RESOLUTION_LABEL[data.resolution]}</dd>
                  </div>
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Resolvido em</dt>
                    <dd className="mt-1 text-text-secondary">{data.resolvedAt ? formatDateTime(data.resolvedAt) : '—'}</dd>
                  </div>
                  {data.resolutionNote ? (
                    <div>
                      <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Nota</dt>
                      <dd className="mt-1 whitespace-pre-wrap text-text-secondary">{data.resolutionNote}</dd>
                    </div>
                  ) : null}
                </dl>
              ) : (
                <EmptyState title="Ainda sem decisão" hint="Resolva o caso para registrar a conclusão." />
              )}
            </PageSection>
          </div>

          <PageSection title={`Sinais (${data.signals.length})`}>
            {data.signals.length === 0 ? (
              <EmptyState title="Nenhum sinal registrado" />
            ) : (
              <ol className="flex flex-col gap-4">
                {data.signals.map((signal) => (
                  <SignalItem key={signal.id} signal={signal} />
                ))}
              </ol>
            )}
          </PageSection>

          <PageSection title={`Contenções (${data.holds.length})`}>
            {data.holds.length === 0 ? (
              <EmptyState title="Nenhuma contenção aplicada" hint="Nenhuma regra de contenção (hold) disparou para este caso." />
            ) : (
              <ol className="flex flex-col gap-4">
                {data.holds.map((hold) => (
                  <HoldItem key={hold.id} hold={hold} onRelease={() => setReleaseHold({ id: hold.id, kind: hold.kind })} />
                ))}
              </ol>
            )}
          </PageSection>
        </div>
      ) : null}

      {resolveOpen && data ? (
        <ResolveRiskCaseDialog
          caseId={data.id}
          subjectKind={data.subjectKind}
          expectedVersion={data.version}
          onResolved={() => {
            setResolveOpen(false);
            void reload();
          }}
          onForbidden={() => {
            setResolveOpen(false);
            revokeAccess();
          }}
          onConflict={() => void reload()}
          onClose={() => setResolveOpen(false)}
        />
      ) : null}

      {releaseHold ? (
        <ReleaseRiskHoldDialog
          holdId={releaseHold.id}
          holdKind={releaseHold.kind}
          onReleased={() => {
            setReleaseHold(null);
            void reload();
          }}
          onForbidden={() => {
            setReleaseHold(null);
            revokeAccess();
          }}
          onConflict={() => void reload()}
          onClose={() => setReleaseHold(null)}
        />
      ) : null}
    </Page>
  );
}

function evidenceText(value: unknown): string {
  if (Array.isArray(value)) return value.map((entry) => String(entry)).join(', ');
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function SignalItem({ signal }: { readonly signal: RiskCaseSignal }) {
  const evidenceEntries = Object.entries(signal.evidence);
  return (
    <li className="flex flex-col gap-2 border-l-2 border-border pl-4">
      <p className="text-small font-semibold text-text">{signal.ruleCode}</p>
      <p className="text-caption text-text-secondary">
        {formatDateTime(signal.windowStart)} até {formatDateTime(signal.windowEnd)}
      </p>
      <p className="text-caption text-text-secondary">
        Observado <strong className="font-semibold text-text">{signal.observedValue}</strong>, limiar aplicado {signal.thresholdApplied}
      </p>
      {evidenceEntries.length > 0 ? (
        <dl className="flex flex-col gap-1">
          {evidenceEntries.map(([key, value]) => (
            <div key={key} className="flex flex-wrap gap-1 text-caption text-text-muted">
              <dt className="font-semibold">{key}:</dt>
              <dd>{evidenceText(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </li>
  );
}

function HoldItem({ hold, onRelease }: { readonly hold: RiskCaseHold; readonly onRelease: () => void }) {
  const active = hold.releasedAt === null;
  return (
    <li className="flex flex-col gap-2 border-l-2 border-border pl-4">
      <p className="text-small font-semibold text-text">
        {RISK_HOLD_KIND_LABEL[hold.kind]}
        {active ? <span className="ml-2 rounded-pill bg-warning/15 px-2 py-0.5 text-caption font-bold text-warning">Vigente</span> : null}
      </p>
      <p className="text-caption text-text-secondary">Regra {hold.ruleCode}</p>
      <p className="text-caption text-text-secondary">
        De {formatDateTime(hold.startsAt)} até {formatDateTime(hold.expiresAt)}
      </p>
      {hold.releasedAt ? (
        <p className="text-caption text-text-secondary">
          Liberada em {formatDateTime(hold.releasedAt)}
          {hold.releaseReason ? ` — ${RISK_HOLD_RELEASE_REASON_LABEL[hold.releaseReason]}` : ''}
        </p>
      ) : (
        <button
          type="button"
          onClick={onRelease}
          className="flex min-h-9 w-fit items-center gap-1.5 rounded-pill border border-border-control px-3.5 py-1.5 text-caption font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info"
        >
          <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
          Liberar contenção
        </button>
      )}
    </li>
  );
}
