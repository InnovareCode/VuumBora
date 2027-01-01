/**
 * Trabalho `dispatch` (M5, fatia C5 — `docs/plano-m5.md` §3.2/§3.3/§3.4). Roda DENTRO da transação que o
 * `claimAndRun` (`jobs/queue.ts`) já abriu para reivindicar o trabalho — por isso cada passo lê o estado
 * mais atual da corrida a cada chamada, em vez de confiar em algo computado numa vez anterior.
 *
 * **Simplificação CONSCIENTE sobre o §3.2 passo 2 (registrar no handoff):** o plano descreve guardar a fila
 * ordenada por 20 s para a oferta seguinte não chamar a Matrix de novo. Não implementei esse cache: cada
 * execução deste trabalho recalcula candidatos e estimativa do zero. Trade-off aceito: mais uma chamada à
 * Matrix por oferta recusada/expirada (dentro do orçamento por minuto, `MatrixMinuteBudget`) em troca de um
 * trabalho SEMPRE autossuficiente — não depende de um payload específico ter sobrevivido entre trabalhos
 * diferentes, o que elimina de propósito a classe de bug "fila guardada ficou presa/desatualizada". Pode
 * virar uma otimização pura depois, sem mudar comportamento.
 *
 * Cada execução abre uma RODADA (0064): a corrida vai aos `offer_batch_size` mais próximos ao mesmo tempo. A rodada seguinte
 * só sai quando esta acaba sem aceite (todos recusaram ou o prazo venceu).
 */
import type { PoolClient } from 'pg';
import { getTripById, lockTripById } from '../trips/repository.js';
import type { ClaimedJob } from '../jobs/types.js';
import { enqueueJob, enqueueOrRescheduleJob } from '../jobs/index.js';
import { notifyDriverNewOffer } from '../services/push-notification-service.js';
import { fetchPickupEstimates, haversineEstimate, type MatrixClientOptions, type MatrixEstimate } from './matrix.js';
import {
  findCandidates,
  findDispatchSettings,
  findFavoriteCandidate,
  findFavoriteDriverId,
  findOfferPolicy,
  findSearchStartedAt,
  hasPendingOfferForTrip,
  insertOffer,
  listExcludedDriverIds,
  type CandidateRow,
} from './repository.js';
import type { TripOfferRow } from './types.js';

/** Reagendar em 5 s (§3.2 passo 5: "sem candidato, reagenda dispatch em 5s"). */
const NO_CANDIDATE_RETRY_MS = 5_000;

export interface DispatchJobDeps {
  readonly cityCode: string;
  /** `null` = sem token do Mapbox configurado (`lib/geo-config.ts`): toda estimativa cai para haversine. */
  readonly matrix: MatrixClientOptions | null;
}

async function estimateAll(origin: { readonly lat: number; readonly lng: number }, points: readonly { readonly lat: number; readonly lng: number }[], matrix: MatrixClientOptions | null): Promise<readonly MatrixEstimate[]> {
  if (points.length === 0) return [];
  if (!matrix) return points.map((p) => haversineEstimate(origin, p));
  return fetchPickupEstimates(origin, points, matrix);
}

function radiusForElapsed(elapsedS: number, settings: { readonly initialRadiusKm: number; readonly maxRadiusKm: number; readonly searchTimeoutSeconds: number }): number {
  const progress = Math.min(1, Math.max(0, elapsedS / settings.searchTimeoutSeconds));
  return settings.initialRadiusKm + (settings.maxRadiusKm - settings.initialRadiusKm) * progress;
}

export function createDispatchJobHandler(deps: DispatchJobDeps) {
  return async function handleDispatchJob(job: ClaimedJob, client: PoolClient): Promise<void> {
    const tripId = job.tripId;
    if (!tripId) return; // trabalho mal formado (nunca deveria ser enfileirado sem corrida) — nada a fazer.

    const trip = await getTripById(client, tripId);
    // Trabalho repetido/atrasado é inofensivo (§3.2 passo 4): a corrida já saiu de `searching_driver`, ou já
    // tem oferta pendente (outro `dispatch` venceu primeiro).
    if (!trip || trip.status !== 'searching_driver') return;
    if (await hasPendingOfferForTrip(client, trip.id)) return;

    const settings = await findDispatchSettings(client, deps.cityCode);
    const excludedIds = await listExcludedDriverIds(client, trip.id);
    const searchStartedAt = (await findSearchStartedAt(client, trip.id)) ?? trip.requestedAt;
    const elapsedS = Math.max(0, (Date.now() - searchStartedAt.getTime()) / 1000);
    const radiusKm = radiusForElapsed(elapsedS, settings);
    const origin = { lat: trip.origin.lat, lng: trip.origin.lng };

    // §3.3: o favorito só entra na jogada se o pedido pediu (preferFavorite) e o passageiro TEM favorito.
    let favorite: CandidateRow | null = null;
    if (trip.preferFavorite) {
      const favoriteDriverId = await findFavoriteDriverId(client, trip.passengerId);
      if (favoriteDriverId && !excludedIds.includes(favoriteDriverId)) {
        favorite = await findFavoriteCandidate(client, { tripId: trip.id, passengerId: trip.passengerId, categorySlug: trip.categorySlug, excludeDriverIds: excludedIds });
      }
    }

    const normalExclusion = favorite ? [...excludedIds, favorite.driverId] : excludedIds;
    const normalCandidates = await findCandidates(client, {
      tripId: trip.id,
      categorySlug: trip.categorySlug,
      originLat: origin.lat,
      originLng: origin.lng,
      radiusKm,
      excludeDriverIds: normalExclusion,
      limit: settings.candidateLimit,
    });

    if (!favorite && normalCandidates.length === 0) {
      // Nenhum candidato agora: `search_timeout` (já agendado desde o pedido/devolução) é quem encerra a
      // busca se isto persistir até o teto — aqui só tentamos de novo.
      await enqueueJob(client, { kind: 'dispatch', tripId: trip.id, runAt: new Date(Date.now() + NO_CANDIDATE_RETRY_MS) });
      return;
    }

    // UMA chamada à Matrix para favorito + fila normal juntos (§3.2 passo 2) — nunca uma por candidato.
    const points = [...(favorite ? [favorite] : []), ...normalCandidates].map((c) => ({ lat: c.lat, lng: c.lng }));
    const estimates = await estimateAll(origin, points, deps.matrix);
    let cursor = 0;
    const favoriteEstimate = favorite ? estimates[cursor++] : undefined;
    const normalWithEta = normalCandidates.map((candidate, i) => ({ candidate, estimate: estimates[cursor + i]! }));
    normalWithEta.sort((a, b) => a.estimate.durationS - b.estimate.durationS || a.candidate.onlineSince.getTime() - b.candidate.onlineSince.getTime());

    // Favorito que qualifica recebe sozinho, antes de todo mundo (§3.3). Senão, a rodada vai aos mais próximos de uma vez.
    let round: readonly { readonly driverId: string; readonly isFavorite: boolean }[] = [];
    if (favorite && favoriteEstimate) {
      const nearestEtaS = normalWithEta[0]?.estimate.durationS;
      const withinWindow = favoriteEstimate.durationS <= settings.favoriteMaxEtaS;
      const withinMultiple = nearestEtaS === undefined || favoriteEstimate.durationS <= settings.favoriteMaxMultiple * nearestEtaS;
      if (withinWindow && withinMultiple) round = [{ driverId: favorite.driverId, isFavorite: true }];
    }
    if (round.length === 0) {
      const { batchSize } = await findOfferPolicy(client, deps.cityCode);
      round = normalWithEta
        .slice(0, batchSize)
        .map(({ candidate }) => ({ driverId: candidate.driverId, isFavorite: false }))
        // Ordem fixa: duas corridas escolhendo os mesmos motoristas em ordens diferentes travariam uma à outra (deadlock).
        .sort((a, b) => (a.driverId < b.driverId ? -1 : 1));
    }
    if (round.length === 0) {
      // Só o favorito existia e não qualificou (§3.3: "custo zero, segue a fila normal", mas a fila normal está vazia).
      await enqueueJob(client, { kind: 'dispatch', tripId: trip.id, runAt: new Date(Date.now() + NO_CANDIDATE_RETRY_MS) });
      return;
    }

    // Transação CURTA (§3.2 passo 4, texto do plano: "SELECT ... FOR UPDATE na corrida"): trava de verdade
    // só agora, bem perto do INSERT — os passos 1-3 (candidatos, Matrix, ordenação) rodam sem reter lock
    // nenhum em `trips`, exatamente como o plano separa "fora de transação" de "transação curta".
    const locked = await lockTripById(client, trip.id);
    if (!locked || locked.status !== 'searching_driver') return;
    if (await hasPendingOfferForTrip(client, trip.id)) return;

    const offers: TripOfferRow[] = [];
    for (const { driverId, isFavorite } of round) {
      const result = await insertOffer(client, { tripId: trip.id, driverId, isFavorite, ttlSeconds: settings.offerTtlSeconds });
      // I2: outra corrida ofereceu a ele primeiro. Não é exclusão (ele fica livre em segundos): esta rodada segue sem ele.
      if (result.kind === 'ok') offers.push(result.offer);
    }
    const first = offers[0];
    if (!first) {
      await enqueueJob(client, { kind: 'dispatch', tripId: trip.id });
      return;
    }

    // Toda a rodada nasce na mesma transação, então vence no mesmo instante: um trabalho só encerra todas.
    await enqueueOrRescheduleJob(client, { kind: 'expire_offer', tripId: trip.id, payload: { offerId: first.id }, runAt: first.expiresAt });

    // M5 C13 (push remoto): best-effort, nunca bloqueia nem derruba este trabalho — ver cabeçalho de
    // `services/push-notification-service.ts`. Validade do push == validade da oferta (aceite).
    const offerTtlSeconds = Math.max(0, (first.expiresAt.getTime() - Date.now()) / 1000);
    for (const offer of offers) notifyDriverNewOffer(offer.driverId, offer.id, offerTtlSeconds);
  };
}
