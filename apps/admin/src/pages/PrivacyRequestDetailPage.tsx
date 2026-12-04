import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Link2, ShieldCheck } from 'lucide-react';
import { usePrivacyRequestDetail } from '../hooks/usePrivacyRequestDetail';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { PageSection } from '../components/layout/PageSection';
import { DueBadge } from '../components/privacy/DueBadge';
import { LinkSubjectDialog } from '../components/privacy/LinkSubjectDialog';
import { VerifyIdentityDialog } from '../components/privacy/VerifyIdentityDialog';
import { CopyButton } from '../components/CopyButton';
import {
  CONCRETE_SUBJECT_KINDS,
  PRIVACY_IDENTITY_METHOD_LABEL,
  PRIVACY_IDENTITY_STATUS_LABEL,
  PRIVACY_REQUEST_STATUS_LABEL,
  PRIVACY_REQUEST_TYPE_LABEL,
  type ConcretePrivacySubjectKind,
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
 * aqui; exportar, corrigir e excluir dado continuam L2-L4, sem botão nesta tela.
 */
export function PrivacyRequestDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { data, loading, error, errorKind, reload, applyUpdate, revokeAccess } = usePrivacyRequestDetail(id);
  const [linkOpen, setLinkOpen] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);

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
    </Page>
  );
}
