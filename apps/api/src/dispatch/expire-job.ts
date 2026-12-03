/**
 * Trabalho `expire_offer` (M5, fatia C5 — `docs/plano-m5.md` §2.2/§3.2 passo 4/N20/N21). Agendado por
 * `dispatch-job.ts` para `offer.expiresAt` (via `enqueueOrRescheduleJob`, `jobs/queue.ts`): cada oferta NOVA
 * substitui o prazo da anterior, nunca convive com dois `expire_offer` pendentes LIVRES na mesma corrida (o
 * índice `jobs_one_free_pending_per_trip_kind`, 0038, só permite um).
 */
import type { PoolClient } from 'pg';
import { applyTripTransition, getTripById, insertDispatchExclusion } from '../trips/repository.js';
import { enqueueJob } from '../jobs/index.js';
import type { ClaimedJob } from '../jobs/types.js';
import { findDispatchSettings, incrementMissedOffersAndMaybeForceOffline, lockOfferById, markOfferExpired, markOfferRevoked } from './repository.js';

export interface ExpireOfferJobDeps {
  readonly cityCode: string;
}

/** Fábrica igual a `createDispatchJobHandler` (mesmo padrão): a cidade fixa quem lê `dispatch_settings`. */
export function createExpireOfferJobHandler(deps: ExpireOfferJobDeps) {
  return async function handleExpireOfferJob(job: ClaimedJob, client: PoolClient): Promise<void> {
    const offerId = typeof job.payload['offerId'] === 'string' ? (job.payload['offerId'] as string) : null;
    if (!offerId) return; // trabalho mal formado — nada a fazer.

    const offer = await lockOfferById(client, offerId);
    // Já resolvida por outro caminho (aceite, recusa, ou já expirada/revogada antes): idempotente, sem efeito.
    if (!offer || offer.status !== 'pending') return;

    const trip = await getTripById(client, offer.tripId);
    if (!trip) return; // nunca deveria acontecer (FK) — nada a fazer.

    if (trip.status !== 'searching_driver') {
      // A corrida saiu da busca por outro caminho (cancelamento, etc.) enquanto esta oferta ainda estava no
      // ar: §2.2 — "corrida cancelada/failed → revoked", não `expired`. Sem novo `dispatch` (a busca acabou).
      await markOfferRevoked(client, offer.id, 'cancelled');
      return;
    }

    await markOfferExpired(client, offer.id);
    // §3.2 passo 1: motorista que deixou a oferta vencer sai da busca DESTA corrida.
    await insertDispatchExclusion(client, trip.id, offer.driverId, 'expired');
    // N20: a sequência de "perdidas" só incrementa aqui — recusa dentro do prazo NÃO conta (offer-service.ts zera).
    // Configuração editável pelo painel desde 03/12/2026 (antes: constante MISSED_OFFERS_THRESHOLD).
    const settings = await findDispatchSettings(client, deps.cityCode);
    await incrementMissedOffersAndMaybeForceOffline(client, offer.driverId, settings.missedOffersThreshold);
    // Libera a vaga de "oferta vigente" e tenta o próximo candidato imediatamente.
    await applyTripTransition(client, { tripId: trip.id, from: ['searching_driver'], to: 'searching_driver', set: { current_offer_id: null } });
    await enqueueJob(client, { kind: 'dispatch', tripId: trip.id });
  };
}
