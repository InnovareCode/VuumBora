/**
 * Trabalho `expire_offer` (M5, fatia C5 — `docs/plano-m5.md` §2.2/§3.2 passo 4/N20/N21). Agendado por
 * `dispatch-job.ts` para o fim da RODADA (todas as ofertas dela vencem no mesmo instante) (via `enqueueOrRescheduleJob`, `jobs/queue.ts`): cada rodada NOVA
 * substitui o prazo da anterior, nunca convive com dois `expire_offer` pendentes LIVRES na mesma corrida (o
 * índice `jobs_one_free_pending_per_trip_kind`, 0038, só permite um).
 */
import type { PoolClient } from 'pg';
import { insertDispatchExclusion, lockTripById } from '../trips/repository.js';
import { enqueueJob } from '../jobs/index.js';
import type { ClaimedJob } from '../jobs/types.js';
import { expirePendingOffers, findDispatchSettings, findOfferById, hasPendingOfferForTrip, incrementMissedOffersAndMaybeForceOffline } from './repository.js';

export interface ExpireOfferJobDeps {
  readonly cityCode: string;
}

/** Fábrica igual a `createDispatchJobHandler` (mesmo padrão): a cidade fixa quem lê `dispatch_settings`. */
export function createExpireOfferJobHandler(deps: ExpireOfferJobDeps) {
  return async function handleExpireOfferJob(job: ClaimedJob, client: PoolClient): Promise<void> {
    const offerId = typeof job.payload['offerId'] === 'string' ? (job.payload['offerId'] as string) : null;
    if (!offerId) return; // trabalho mal formado — nada a fazer.

    const anchor = await findOfferById(client, offerId);
    if (!anchor) return;
    // Leitura SEM trava: se a rodada já se resolveu, sai sem disputar a corrida com um `dispatch` novo que pode estar nela.
    if (!(await hasPendingOfferForTrip(client, anchor.tripId))) return;

    // Corrida antes das ofertas: a mesma ordem do aceite e da recusa (`offer-service.ts`).
    const trip = await lockTripById(client, anchor.tripId);
    // Fora da busca, `applyTripTransition` já encerrou as ofertas.
    if (!trip || trip.status !== 'searching_driver') return;

    const driverIds = await expirePendingOffers(client, trip.id, anchor.id);
    if (driverIds.length === 0) return; // responderam entre a leitura e a trava.

    // Configuração editável pelo painel desde 03/12/2026 (antes: constante MISSED_OFFERS_THRESHOLD).
    const settings = await findDispatchSettings(client, deps.cityCode);
    for (const driverId of driverIds) {
      // §3.2 passo 1: motorista que deixou a oferta vencer sai da busca DESTA corrida.
      await insertDispatchExclusion(client, trip.id, driverId, 'expired');
      // N20: a sequência de "perdidas" só incrementa aqui — recusa dentro do prazo NÃO conta (offer-service.ts zera), nem
      // perder a corrida para outro motorista da rodada.
      await incrementMissedOffersAndMaybeForceOffline(client, driverId, settings.missedOffersThreshold);
    }
    if (!(await hasPendingOfferForTrip(client, trip.id))) await enqueueJob(client, { kind: 'dispatch', tripId: trip.id });
  };
}
