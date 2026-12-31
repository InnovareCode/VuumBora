/**
 * Trabalho `search_timeout` (M5, fatia C5 — `docs/plano-m5.md` §3.2 passo 5, N14): a busca que nunca achou
 * motorista vira `failed`/`no_driver_found`. Agendado por `trips/**` (pedido e devolução do motorista) —
 * aqui só o DESFECHO; quem enfileira já é do C4, fora desta zona.
 */
import type { PoolClient } from 'pg';
import { applyTripTransition, getTripById, insertTripEvent } from '../trips/repository.js';
import type { ClaimedJob } from '../jobs/types.js';
import { notifyPassengerRideEnded } from '../services/push-notification-service.js';
import { lockOfferById, markOfferRevoked } from './repository.js';

export async function handleSearchTimeoutJob(job: ClaimedJob, client: PoolClient): Promise<void> {
  const tripId = job.tripId;
  if (!tripId) return;

  const trip = await getTripById(client, tripId);
  // Trabalho atrasado/repetido é inofensivo: a corrida já saiu de `searching_driver` por outro caminho
  // (aceite, cancelamento) — nada a fazer (mesmo padrão de `dispatch-job.ts`).
  if (!trip || trip.status !== 'searching_driver') return;

  // Rara coincidência (oferta vigente bem no instante do teto, §2.2): revoga em vez de deixá-la orfanzinha —
  // "corrida cancelada/failed → revoked". Sem isto, I2 seguraria a vaga do motorista por até 15 s a mais.
  const result = await client.query<{ id: string }>(`SELECT id FROM trip_offers WHERE trip_id = $1 AND status = 'pending'`, [tripId]);
  const pendingOfferId = result.rows[0]?.id;
  if (pendingOfferId) {
    const offer = await lockOfferById(client, pendingOfferId);
    if (offer && offer.status === 'pending') await markOfferRevoked(client, offer.id, 'cancelled');
  }

  const updated = await applyTripTransition(client, { tripId: trip.id, from: ['searching_driver'], to: 'failed', set: { failure_reason: 'no_driver_found' } });
  if (!updated) return; // concorrência: outro caminho já tirou a corrida de `searching_driver` entre a leitura e aqui.
  await insertTripEvent(client, { tripId: trip.id, fromStatus: 'searching_driver', toStatus: 'failed', actorType: 'system', actorId: null, reason: 'no_driver_found' });

  // M5 C13 (push remoto): best-effort, nunca bloqueia este trabalho — ver cabeçalho de
  // `services/push-notification-service.ts`.
  notifyPassengerRideEnded(trip.passengerId, trip.id, 'no_driver_found');
}
