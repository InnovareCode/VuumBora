import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Ban, LockOpen, MapPin } from 'lucide-react';
import { useAdminTripDetail } from '../hooks/useAdminTripDetail';
import { useAuth } from '../context/AuthContext';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { PageSection } from '../components/layout/PageSection';
import { TripStatusPill, TRIP_STATUS_LABEL } from '../components/trips/TripStatusPill';
import { CancelTripDialog } from '../components/trips/CancelTripDialog';
import { BlockPassengerDialog } from '../components/passengers/BlockPassengerDialog';
import { UnblockPassengerDialog } from '../components/passengers/UnblockPassengerDialog';
import { CopyButton } from '../components/CopyButton';
import { canOperateTrips, type AdminCancelTripResult, type AdminTripEvent, type PassengerBlock, type PassengerUnblock, type TripStatus } from '../api';
import { formatDateTime, formatShortId } from '../lib/format';

/** Mesma régua do domínio (N18): admin cancela de qualquer fase NÃO terminal, não só `in_progress`. */
const CANCELLABLE_BY_ADMIN: readonly TripStatus[] = ['requested', 'searching_driver', 'driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'];

const ACTOR_LABEL: Record<AdminTripEvent['actorType'], string> = {
  passenger: 'Passageiro',
  driver: 'Motorista',
  system: 'Sistema',
  admin: 'Equipe de suporte',
};

/**
 * Detalhe de UMA corrida (C15): resumo, origem/destino e a linha do tempo completa de `trip_events`
 * (mais antigo primeiro, igual o servidor devolve). "Cancelar corrida" só aparece para quem tem o papel
 * (`dono`/`operacao`) E a corrida ainda está numa fase cancelável — some sozinho depois do cancelamento.
 */
export function TripDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { admin } = useAuth();
  const { data, loading, refreshing, error, errorKind, reload, revokeAccess } = useAdminTripDetail(id);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [passengerDialog, setPassengerDialog] = useState<'block' | 'unblock' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Mesma matriz de papel da rota de passageiro (dono/operacao) — ver o cabeçalho de
  // `services/passenger-moderation-service.ts`: operar sobre CONTA e sobre CORRIDA é a mesma função no painel.
  const canCancel = canOperateTrips(admin?.role);

  function afterCancelled(result: AdminCancelTripResult) {
    setCancelOpen(false);
    setNotice(`Corrida cancelada (${TRIP_STATUS_LABEL[result.status]}).`);
    void reload();
  }

  function afterBlocked(block: PassengerBlock) {
    setPassengerDialog(null);
    setNotice(block.cancelledTripId ? 'Passageiro bloqueado — a corrida dele foi cancelada.' : 'Passageiro bloqueado.');
    void reload();
  }

  function afterUnblocked(_unblock: PassengerUnblock) {
    setPassengerDialog(null);
    setNotice('Passageiro desbloqueado.');
  }

  return (
    <Page
      width="detail"
      back={{ to: '/trips', label: 'Voltar para corridas ao vivo' }}
      header={
        <PageHeader
          title={data ? `Corrida ${formatShortId(data.tripId)}` : 'Corrida'}
          badge={data && <TripStatusPill status={data.status} />}
          description={data ? `Pedida em ${formatDateTime(data.requestedAt)}` : undefined}
          actions={
            data && canCancel && CANCELLABLE_BY_ADMIN.includes(data.status) ? (
              <button
                type="button"
                onClick={() => setCancelOpen(true)}
                className="flex min-h-11 w-fit shrink-0 items-center gap-2 rounded-pill border border-danger/40 px-4 py-2.5 text-small font-bold text-danger outline-none transition-colors hover:bg-danger-fill hover:text-white focus-visible:ring-2 focus-visible:ring-info"
              >
                <Ban className="h-4 w-4" aria-hidden="true" />
                Cancelar corrida
              </button>
            ) : null
          }
        />
      }
    >
      {notice && (
        <p role="status" className="rounded-xl border border-success/40 bg-success/10 px-4 py-3 text-small text-text">
          {notice}
        </p>
      )}

      {loading ? <LoadingState label="Carregando corrida…" /> : null}
      {!loading && error ? <ErrorState message={error} {...(errorKind !== 'forbidden' && errorKind !== 'not_found' ? { onRetry: () => void reload() } : {})} /> : null}
      {!loading && !error && !data ? <EmptyState title="Corrida não encontrada" /> : null}

      {!loading && !error && data ? (
        <div aria-busy={refreshing || undefined} className="flex flex-col gap-(--admin-gap-section)">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <PageSection title="Pessoas">
              <dl className="flex flex-col gap-3 text-small">
                <div>
                  <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Passageiro</dt>
                  <dd className="mt-1">
                    <CopyButton value={data.passengerId} label="ID do passageiro" />
                  </dd>
                  {/* Sem lista de passageiros no painel ainda — este é o único lugar de onde a equipe já
                      sai com o ID em mãos para agir sobre a CONTA. Sem saber se ele já está bloqueado (a
                      corrida não traz esse dado), as duas ações ficam sempre disponíveis; o servidor decide. */}
                  {canCancel ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setPassengerDialog('block')}
                        className="flex min-h-11 items-center gap-2 rounded-pill border border-danger/40 px-4 text-caption font-bold text-danger outline-none transition-colors hover:bg-danger-fill hover:text-white focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
                      >
                        <Ban className="h-4 w-4" aria-hidden="true" />
                        Bloquear passageiro
                      </button>
                      <button
                        type="button"
                        onClick={() => setPassengerDialog('unblock')}
                        className="flex min-h-11 items-center gap-2 rounded-pill border border-border px-4 text-caption font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
                      >
                        <LockOpen className="h-4 w-4" aria-hidden="true" />
                        Desbloquear passageiro
                      </button>
                    </div>
                  ) : null}
                </div>
                <div>
                  <dt className="text-caption font-semibold uppercase tracking-wide text-text-muted">Motorista</dt>
                  <dd className="mt-1">
                    {data.driverId ? <CopyButton value={data.driverId} label="ID do motorista" /> : <span className="text-text-secondary">Ainda sem motorista atribuído</span>}
                  </dd>
                </div>
              </dl>
            </PageSection>

            <PageSection title="Rota">
              <div className="flex flex-col gap-3 text-small">
                <div className="flex gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-text">{data.origin.label}</p>
                    <p className="text-text-secondary">{data.origin.address}</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-text">{data.destination.label}</p>
                    <p className="text-text-secondary">{data.destination.address}</p>
                  </div>
                </div>
              </div>
            </PageSection>
          </div>

          {data.rating ? (
            <PageSection title="Avaliação do passageiro">
              <p className="text-small font-semibold text-text">
                {data.rating.stars} de 5 {data.rating.stars === 1 ? 'estrela' : 'estrelas'}
              </p>
              {data.rating.comment ? (
                <p className="mt-2 whitespace-pre-wrap text-small text-text-secondary [overflow-wrap:anywhere]">{data.rating.comment}</p>
              ) : (
                <p className="mt-2 text-small text-text-muted">Sem comentário.</p>
              )}
            </PageSection>
          ) : null}

          <PageSection title={`Linha do tempo (${data.events.length})`}>
            {data.events.length === 0 ? (
              <EmptyState title="Nenhum evento registrado" />
            ) : (
              <ol className="flex flex-col gap-4">
                {data.events.map((event, index) => (
                  <li key={`${event.createdAt}-${index}`} className="flex gap-3 border-l-2 border-border pl-4">
                    <div className="flex-1">
                      <p className="text-small font-semibold text-text">
                        {event.fromStatus ? `${TRIP_STATUS_LABEL[event.fromStatus]} → ${TRIP_STATUS_LABEL[event.toStatus]}` : TRIP_STATUS_LABEL[event.toStatus]}
                      </p>
                      <p className="text-caption text-text-secondary">
                        {formatDateTime(event.createdAt)} · {ACTOR_LABEL[event.actorType]}
                      </p>
                      {event.reason ? <p className="mt-1 text-caption text-text-secondary">Motivo: {event.reason}</p> : null}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </PageSection>
        </div>
      ) : null}

      {cancelOpen && data ? (
        <CancelTripDialog tripId={data.tripId} onCancelled={afterCancelled} onForbidden={revokeAccess} onClose={() => setCancelOpen(false)} />
      ) : null}

      {passengerDialog === 'block' && data ? (
        <BlockPassengerDialog passengerId={data.passengerId} onBlocked={afterBlocked} onForbidden={revokeAccess} onClose={() => setPassengerDialog(null)} />
      ) : null}
      {passengerDialog === 'unblock' && data ? (
        <UnblockPassengerDialog passengerId={data.passengerId} onUnblocked={afterUnblocked} onForbidden={revokeAccess} onClose={() => setPassengerDialog(null)} />
      ) : null}
    </Page>
  );
}
