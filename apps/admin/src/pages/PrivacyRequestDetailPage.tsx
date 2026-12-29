import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ExternalLink, Link2, Pencil, Send, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import { usePrivacyRequestDetail } from '../hooks/usePrivacyRequestDetail';
import { useAuth } from '../context/AuthContext';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { PageSection } from '../components/layout/PageSection';
import { DueBadge } from '../components/privacy/DueBadge';
import { LinkSubjectDialog } from '../components/privacy/LinkSubjectDialog';
import { LinkRiskCaseDialog } from '../components/privacy/LinkRiskCaseDialog';
import { VerifyIdentityDialog } from '../components/privacy/VerifyIdentityDialog';
import { CorrectSubjectDialog } from '../components/privacy/CorrectSubjectDialog';
import { SendExportDialog } from '../components/privacy/SendExportDialog';
import { DeleteSubjectDialog } from '../components/privacy/DeleteSubjectDialog';
import { CopyButton } from '../components/CopyButton';
import {
  CONCRETE_SUBJECT_KINDS,
  PRIVACY_CORRECTION_FIELD_LABEL,
  PRIVACY_DELETION_OUTCOME_LABEL,
  PRIVACY_IDENTITY_METHOD_LABEL,
  PRIVACY_IDENTITY_STATUS_LABEL,
  PRIVACY_REQUEST_STATUS_LABEL,
  PRIVACY_REQUEST_TYPE_LABEL,
  canExecutePrivacyRequest,
  canManageRiskCases,
  type ConcretePrivacySubjectKind,
  type CorrectPrivacySubjectResult,
  type FulfilPrivacyDeletionResult,
  type FulfilPrivacyExportResult,
  type PrivacyRequestEvent,
} from '../api';
import { formatDateTime } from '../lib/format';
import { formatCalendarDate } from '../lib/documentFormat';

const CHANNEL_LABEL: Record<string, string> = {
  email: 'E-mail (contato@vuumbora.com.br)',
  self_service: 'Exclusão pelo próprio app',
  app: 'Dentro do app',
  other: 'Outro',
};

const SUBJECT_KIND_LABEL: Record<string, string> = {
  account: 'Conta',
  driver_application: 'Candidatura de motorista',
  waitlist: 'Lista de espera',
  unidentified: 'Ainda sem vínculo',
};

const EVENT_ACTOR_LABEL: Record<PrivacyRequestEvent['actor'], string> = {
  admin: 'Equipe',
  system: 'Sistema',
};

/** Eventos de vínculo/identidade (fase L1) não têm `toStatus` — rótulo próprio, nunca o `kind` cru na tela. */
const EVENT_KIND_LABEL: Record<string, string> = {
  subject_linked: 'Titular vinculado ao pedido',
  identity_code_sent: 'Código de verificação enviado por e-mail',
  identity_verified: 'Identidade verificada',
  identity_failed: 'Verificação de identidade falhou',
  corrected: 'Dados do titular corrigidos',
  export_sent: 'Pacote de dados enviado',
  deletion_executed: 'Dado do titular eliminado',
  risk_case_linked: 'Vinculado ao caso do antifraude',
};

function eventTitle(event: PrivacyRequestEvent): string {
  if (event.toStatus) {
    return event.fromStatus ? `${PRIVACY_REQUEST_STATUS_LABEL[event.fromStatus]} → ${PRIVACY_REQUEST_STATUS_LABEL[event.toStatus]}` : PRIVACY_REQUEST_STATUS_LABEL[event.toStatus];
  }
  return EVENT_KIND_LABEL[event.kind] ?? event.kind;
}

const IDENTITY_PILL_CLASS: Record<string, string> = {
  pending: 'bg-elevated text-text-secondary',
  verified: 'bg-success/15 text-success',
  failed: 'bg-danger/15 text-danger',
  not_required: 'bg-elevated text-text-secondary',
};

function isConcreteSubject(subjectKind: string): boolean {
  return (CONCRETE_SUBJECT_KINDS as readonly string[]).includes(subjectKind);
}

/**
 * Detalhe de UM pedido da fila LGPD + a trilha completa (§B4). Cada visita a esta tela é uma
 * visualização auditada (`privacy_request.viewed`) — por isso ela nunca pré-carrega em segundo plano.
 * Fase L1: buscar/vincular o titular e verificar identidade (código por e-mail ou manual) já têm ação
 * aqui. Fase L3: corrigir nome/telefone da CONTA vinculada — só `dono` executa (`canExecutePrivacyRequest`),
 * mas o botão aparece (desabilitado, com o motivo certo) para `suporte` também, nunca escondido com uma
 * dica que minta sobre quem pode (PG-53). Fase L4: eliminar o sujeito vinculado — IRREVERSÍVEL, mesma
 * regra PG-53, só para pedido de ELIMINAÇÃO (`type === 'deletion'`). Fase L7: ligar o pedido de REVISÃO
 * (`type === 'automated_review'`, art. 20) ao caso do antifraude — `dono` e `suporte`, sem step-up.
 */
export function PrivacyRequestDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { admin } = useAuth();
  const { data, loading, error, errorKind, reload, applyUpdate, revokeAccess } = usePrivacyRequestDetail(id);
  const [linkOpen, setLinkOpen] = useState(false);
  const [riskCaseOpen, setRiskCaseOpen] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [correctOpen, setCorrectOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [riskCaseConflict, setRiskCaseConflict] = useState<string | null>(null);

  function afterExportSent(result: FulfilPrivacyExportResult) {
    setExportOpen(false);
    setNotice(
      result.emailSent
        ? `E-mail enviado com o pacote de dados. O link vale até ${formatDateTime(result.expiresAt)}.`
        : `O link foi criado, mas o e-mail não saiu — avise o titular por outro canal. Vale até ${formatDateTime(result.expiresAt)}.`,
    );
    void reload();
  }

  function afterDeleted(result: FulfilPrivacyDeletionResult) {
    setDeleteOpen(false);
    setNotice(`${PRIVACY_DELETION_OUTCOME_LABEL[result.outcome]}.`);
    void reload();
  }

  function afterCorrected(result: CorrectPrivacySubjectResult) {
    setCorrectOpen(false);
    if (result.fields.length === 0) {
      setNotice('Nenhum dado mudou — os valores informados já eram esses.');
    } else {
      const label = result.fields.map((field) => PRIVACY_CORRECTION_FIELD_LABEL[field]).join(' e ');
      setNotice(`${label.charAt(0).toUpperCase()}${label.slice(1)} corrigido${result.fields.length > 1 ? 's' : ''}.`);
    }
    void reload();
  }

  // Botão de correção aparece para QUEM vê o pedido (`data.subjectKind === 'account'`, acima), mas fica
  // DESABILITADO com o motivo real — nunca escondido com uma dica que minta sobre quem pode (PG-53). A
  // condição depende só da REGRA (identidade/papel), nunca do que o usuário "teria" escolhido.
  const identityNotVerified = data ? data.identityStatus !== 'verified' : false;
  const roleBlocked = !canExecutePrivacyRequest(admin?.role);
  const correctionDisabled = identityNotVerified || roleBlocked;
  const correctionHint = identityNotVerified
    ? 'Verifique a identidade do titular antes de corrigir os dados.'
    : roleBlocked
      ? 'Só o dono corrige nome e telefone do titular — quem administra a fila vê esta ação, mas não a executa.'
      : null;

  // Enviar pacote de dados (fase L2) só vale para pedido de ACESSO, só `dono`, com titular vinculado e
  // identidade verificada — mesma régua PG-53 da correção acima: o botão aparece DESABILITADO com o
  // motivo real, nunca escondido.
  const subjectNotLinked = data ? data.subjectKind === 'unidentified' : false;
  const exportDisabled = subjectNotLinked || identityNotVerified || roleBlocked;
  const exportHint = subjectNotLinked
    ? 'Vincule o pedido a um titular antes de enviar o pacote de dados.'
    : identityNotVerified
      ? 'Verifique a identidade do titular antes de enviar o pacote de dados.'
      : roleBlocked
        ? 'Só o dono envia o pacote de dados — quem administra a fila vê esta ação, mas não a executa.'
        : null;

  // Eliminar o sujeito vinculado (fase L4, IRREVERSÍVEL) só vale para pedido de ELIMINAÇÃO, mesma régua
  // PG-53 das duas acima: vínculo + identidade verificada + papel `dono`.
  const deletionDisabled = subjectNotLinked || identityNotVerified || roleBlocked;
  const deletionHint = subjectNotLinked
    ? 'Vincule o pedido a um titular antes de eliminar o dado.'
    : identityNotVerified
      ? 'Verifique a identidade do titular antes de eliminar o dado.'
      : roleBlocked
        ? 'Só o dono elimina o dado do titular — quem administra a fila vê esta ação, mas não a executa.'
        : null;

  return (
    <Page
      width="detail"
      back={{ to: '/privacy-requests', label: 'Voltar para a fila de privacidade' }}
      header={
        <PageHeader
          title={data ? data.protocol : 'Pedido'}
          badge={data && <DueBadge status={data.dueStatus} dueAt={data.dueAt} />}
          description={data ? `${PRIVACY_REQUEST_TYPE_LABEL[data.type]} · ${PRIVACY_REQUEST_STATUS_LABEL[data.status]}` : undefined}
        />
      }
    >
      {notice && (
        <p role="status" className="rounded-xl border border-success/40 bg-success/10 px-4 py-3 text-small text-text">
          {notice}
        </p>
      )}

      {riskCaseConflict && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger-fill px-4 py-3 text-small text-text">
          {riskCaseConflict}
        </p>
      )}

      {loading ? <LoadingState label="Carregando pedido…" /> : null}
      {!loading && error ? <ErrorState message={error} {...(errorKind !== 'forbidden' && errorKind !== 'not_found' ? { onRetry: () => void reload() } : {})} /> : null}
      {!loading && !error && !data ? <EmptyState title="Pedido não encontrado" /> : null}

      {!loading && !error && data ? (
        <div className="flex flex-col gap-(--admin-gap-section)">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <PageSection title="Quem pediu">
              <dl className="flex flex-col gap-3 text-small">
                <div>
                  <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">E-mail de quem pediu</dt>
                  <dd className="mt-1">
                    <CopyButton value={data.requesterEmail} label="e-mail de quem pediu" />
                  </dd>
                </div>
                <div>
                  <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Vínculo</dt>
                  <dd className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className="text-text-secondary">{SUBJECT_KIND_LABEL[data.subjectKind] ?? data.subjectKind}</span>
                    {data.subjectKind === 'unidentified' && (
                      <button
                        type="button"
                        onClick={() => setLinkOpen(true)}
                        className="flex min-h-9 items-center gap-1.5 rounded-pill bg-cta px-3.5 py-1.5 text-caption font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
                      >
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Buscar e vincular titular
                      </button>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Identidade</dt>
                  <dd className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className={`rounded-pill px-2.5 py-1 text-caption font-bold ${IDENTITY_PILL_CLASS[data.identityStatus] ?? 'bg-elevated text-text-secondary'}`}>
                      {PRIVACY_IDENTITY_STATUS_LABEL[data.identityStatus]}
                    </span>
                    {data.identityMethod && <span className="text-caption text-text-muted">{PRIVACY_IDENTITY_METHOD_LABEL[data.identityMethod]}</span>}
                    {isConcreteSubject(data.subjectKind) && data.identityStatus !== 'verified' && (
                      <button
                        type="button"
                        onClick={() => setVerifyOpen(true)}
                        className="flex min-h-9 items-center gap-1.5 rounded-pill bg-cta px-3.5 py-1.5 text-caption font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Verificar identidade
                      </button>
                    )}
                  </dd>
                </div>
                {data.subjectKind === 'account' ? (
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Dados do titular</dt>
                    <dd className="mt-1.5">
                      <button
                        type="button"
                        onClick={() => setCorrectOpen(true)}
                        disabled={correctionDisabled}
                        className="flex min-h-9 items-center gap-1.5 rounded-pill bg-cta px-3.5 py-1.5 text-caption font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Corrigir nome/telefone
                      </button>
                      {correctionHint && <p className="mt-1.5 text-caption text-text-muted">{correctionHint}</p>}
                    </dd>
                  </div>
                ) : null}
                {data.type === 'access' ? (
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Pacote de dados</dt>
                    <dd className="mt-1.5">
                      <button
                        type="button"
                        onClick={() => setExportOpen(true)}
                        disabled={exportDisabled}
                        className="flex min-h-9 items-center gap-1.5 rounded-pill bg-cta px-3.5 py-1.5 text-caption font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        Enviar pacote de dados
                      </button>
                      {exportHint && <p className="mt-1.5 text-caption text-text-muted">{exportHint}</p>}
                    </dd>
                  </div>
                ) : null}
                {data.type === 'deletion' ? (
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Eliminar dado do titular</dt>
                    <dd className="mt-1.5">
                      <button
                        type="button"
                        onClick={() => setDeleteOpen(true)}
                        disabled={deletionDisabled}
                        className="flex min-h-9 items-center gap-1.5 rounded-pill border border-danger/40 px-3.5 py-1.5 text-caption font-bold text-danger outline-none transition-colors hover:bg-danger-fill hover:text-white focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Eliminar dado do titular
                      </button>
                      {deletionHint && <p className="mt-1.5 text-caption text-text-muted">{deletionHint}</p>}
                    </dd>
                  </div>
                ) : null}
                {data.type === 'automated_review' ? (
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Caso do antifraude</dt>
                    <dd className="mt-1.5">
                      {data.riskCaseId ? (
                        <div className="flex flex-col items-start gap-1.5">
                          <CopyButton value={data.riskCaseId} label="código do caso" />
                          {canManageRiskCases(admin?.role) && (
                            <Link
                              to={`/risk-cases/${encodeURIComponent(data.riskCaseId)}`}
                              className="flex min-h-9 items-center gap-1.5 rounded-pill border border-border-control px-3.5 py-1.5 text-caption font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info"
                            >
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                              Abrir caso
                            </Link>
                          )}
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setRiskCaseConflict(null);
                              setRiskCaseOpen(true);
                            }}
                            disabled={data.subjectKind !== 'account'}
                            className="flex min-h-9 items-center gap-1.5 rounded-pill bg-cta px-3.5 py-1.5 text-caption font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                            Vincular ao caso
                          </button>
                          {data.subjectKind !== 'account' && <p className="mt-1.5 text-caption text-text-muted">Só pedido vinculado a uma conta pode ser ligado a um caso.</p>}
                        </>
                      )}
                    </dd>
                  </div>
                ) : null}
                {data.description ? (
                  <div>
                    <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Anotação</dt>
                    <dd className="mt-1 whitespace-pre-wrap text-text-secondary">{data.description}</dd>
                  </div>
                ) : null}
              </dl>
            </PageSection>

            <PageSection title="Canal e prazo">
              <dl className="flex flex-col gap-3 text-small">
                <div>
                  <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Canal</dt>
                  <dd className="mt-1 text-text-secondary">{CHANNEL_LABEL[data.channel] ?? data.channel}</dd>
                </div>
                <div>
                  <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Recebido em</dt>
                  {/* `receivedAt`/`dueAt` são DIAS (meia-noite UTC), não instantes — `formatCalendarDate`
                      evita o mesmo problema de fuso já corrigido em `DriverRegistrationPanel`/`expiresOn`. */}
                  <dd className="mt-1 text-text-secondary">{formatCalendarDate(data.receivedAt.slice(0, 10))}</dd>
                </div>
                <div>
                  <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Prazo aplicado</dt>
                  <dd className="mt-1 text-text-secondary">{data.deadlineDaysApplied} dias corridos, até {formatCalendarDate(data.dueAt.slice(0, 10))}</dd>
                </div>
              </dl>
            </PageSection>
          </div>

          <PageSection title={`Trilha (${data.events.length})`}>
            {data.events.length === 0 ? (
              <EmptyState title="Nenhum evento registrado" />
            ) : (
              <ol className="flex flex-col gap-4">
                {data.events.map((event, index) => (
                  <li key={`${event.createdAt}-${index}`} className="flex gap-3 border-l-2 border-border pl-4">
                    <div className="flex-1">
                      <p className="text-small font-semibold text-text">{eventTitle(event)}</p>
                      <p className="text-caption text-text-secondary">
                        {formatDateTime(event.createdAt)} · {EVENT_ACTOR_LABEL[event.actor]}
                      </p>
                      {event.note ? <p className="mt-1 text-caption text-text-secondary">{event.note}</p> : null}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </PageSection>
        </div>
      ) : null}

      {linkOpen && data ? (
        <LinkSubjectDialog
          requestId={data.id}
          expectedVersion={data.version}
          onLinked={(updated) => {
            setLinkOpen(false);
            applyUpdate(updated);
          }}
          onForbidden={() => {
            setLinkOpen(false);
            revokeAccess();
          }}
          onConflict={() => void reload()}
          onClose={() => setLinkOpen(false)}
        />
      ) : null}

      {riskCaseOpen && data ? (
        <LinkRiskCaseDialog
          requestId={data.id}
          expectedVersion={data.version}
          onLinked={(updated) => {
            setRiskCaseOpen(false);
            setNotice('Pedido vinculado ao caso do antifraude.');
            applyUpdate(updated);
          }}
          onForbidden={() => {
            setRiskCaseOpen(false);
            revokeAccess();
          }}
          onConflict={(message) => {
            setRiskCaseOpen(false);
            setRiskCaseConflict(message);
            void reload();
          }}
          onClose={() => setRiskCaseOpen(false)}
        />
      ) : null}

      {verifyOpen && data && isConcreteSubject(data.subjectKind) ? (
        <VerifyIdentityDialog
          requestId={data.id}
          subjectKind={data.subjectKind as ConcretePrivacySubjectKind}
          expectedVersion={data.version}
          onVerified={(updated) => {
            setVerifyOpen(false);
            applyUpdate(updated);
          }}
          onForbidden={() => {
            setVerifyOpen(false);
            revokeAccess();
          }}
          onConflict={() => void reload()}
          onClose={() => setVerifyOpen(false)}
        />
      ) : null}

      {correctOpen && data && data.subjectKind === 'account' ? (
        <CorrectSubjectDialog
          requestId={data.id}
          onCorrected={afterCorrected}
          onForbidden={() => {
            setCorrectOpen(false);
            revokeAccess();
          }}
          onConflict={() => void reload()}
          onClose={() => setCorrectOpen(false)}
        />
      ) : null}

      {exportOpen && data ? (
        <SendExportDialog
          requestId={data.id}
          onSent={afterExportSent}
          onForbidden={() => {
            setExportOpen(false);
            revokeAccess();
          }}
          onConflict={() => void reload()}
          onClose={() => setExportOpen(false)}
        />
      ) : null}

      {deleteOpen && data && isConcreteSubject(data.subjectKind) ? (
        <DeleteSubjectDialog
          requestId={data.id}
          subjectKind={data.subjectKind as ConcretePrivacySubjectKind}
          onDeleted={afterDeleted}
          onForbidden={() => {
            setDeleteOpen(false);
            revokeAccess();
          }}
          onConflict={() => void reload()}
          onClose={() => setDeleteOpen(false)}
        />
      ) : null}
    </Page>
  );
}
