import { useParams } from 'react-router-dom';
import { usePrivacyRequestDetail } from '../hooks/usePrivacyRequestDetail';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { PageSection } from '../components/layout/PageSection';
import { DueBadge } from '../components/privacy/DueBadge';
import { CopyButton } from '../components/CopyButton';
import {
  PRIVACY_REQUEST_STATUS_LABEL,
  PRIVACY_REQUEST_TYPE_LABEL,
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

/**
 * Detalhe de UM pedido da fila LGPD + a trilha completa (§B4). Cada visita a esta tela é uma
 * visualização auditada (`privacy_request.viewed`) — por isso ela nunca pré-carrega em segundo plano.
 * Fase L0: `subjectKind` é sempre "ainda sem vínculo" aqui; verificação de identidade e execução
 * (exportar/corrigir/excluir) são as fases seguintes — por isso não há botão de ação nesta tela ainda.
 */
export function PrivacyRequestDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { data, loading, error, errorKind, reload } = usePrivacyRequestDetail(id);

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
                  <dd className="mt-1 text-text-secondary">{SUBJECT_KIND_LABEL[data.subjectKind] ?? data.subjectKind}</dd>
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
                      <p className="text-small font-semibold text-text">
                        {event.toStatus
                          ? event.fromStatus
                            ? `${PRIVACY_REQUEST_STATUS_LABEL[event.fromStatus]} → ${PRIVACY_REQUEST_STATUS_LABEL[event.toStatus]}`
                            : PRIVACY_REQUEST_STATUS_LABEL[event.toStatus]
                          : event.kind}
                      </p>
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
    </Page>
  );
}
