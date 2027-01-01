/**
 * Tipos internos do despacho (M5, fatia C5 — `docs/plano-m5.md` §3). Mesma regra de `trips/types.ts`: nunca
 * importa `@vuumbora/api-client` (consumido pelos APPS, não pela API); o contrato campo a campo é
 * `packages/api-client/src/driver/types.ts` (`DriverOfferPort`, `RideOffer`).
 */

export interface DispatchSettingsRow {
  readonly offerTtlSeconds: number;
  readonly searchTimeoutSeconds: number;
  readonly initialRadiusKm: number;
  readonly maxRadiusKm: number;
  /**
   * C5b pós-auditoria (0035): raio usado só pela COTAÇÃO (`estimate-supply.ts`) — nunca `maxRadiusKm` (ver
   * comentário da migração 0035: isso exporia um alcance maior que o despacho real usa nos primeiros segundos).
   */
  readonly supplyRadiusKm: number;
  /** C5b (N23, 0034): candidatos dentro de `supplyRadiusKm` pra classificar `availability: 'high'` na cotação. */
  readonly supplyHighMinDrivers: number;
  /** C5b (N23, 0034): largura somada ao tempo do candidato mais próximo pra formar o máximo de `pickupEtaRangeS`. */
  readonly supplyEtaRangeWidthS: number;
  /**
   * Configuração editável pelo painel desde 03/12/2026 (`docs/arquitetura-configuracao-painel.md` §2.2,
   * migração 0039) — antes eram constantes no código (`dispatch-job.ts`/`expire-job.ts`/`quote-service.ts`).
   */
  /** §3.3: janela exclusiva do favorito só vale até N min até o embarque (antes: FAVORITE_MAX_ETA_S). */
  readonly favoriteMaxEtaS: number;
  /** §3.3: e só se não for mais que N vezes o candidato mais próximo da fila normal (antes: FAVORITE_MAX_MULTIPLE_OF_NEAREST). */
  readonly favoriteMaxMultiple: number;
  /** N20: ofertas perdidas em SEQUÊNCIA até forçar o motorista offline (antes: MISSED_OFFERS_THRESHOLD em `expire-job.ts`). */
  readonly missedOffersThreshold: number;
  /** Teto de candidatos buscados por rodada de despacho (antes: CANDIDATE_LIMIT em `dispatch-job.ts`). */
  readonly candidateLimit: number;
  /** N9: validade da cotação de preço (antes: QUOTE_TTL_SECONDS em `domain/geo-fare-rules.ts`). */
  readonly quoteTtlSeconds: number;
}

/** Motorista candidato (§3.2 passo 1): já filtrado por online, posição recente, categoria, exclusão e vaga livre. */
export interface CandidateDriverRow {
  readonly driverId: string;
  readonly lat: number;
  readonly lng: number;
  /** `driver_online_state.updated_at` — desempate "quem está há mais tempo sem corrida" (§3.2 passo 3). */
  readonly onlineSince: Date;
}

/** Um lugar na fila ordenada (§3.2 passo 2/3) — o que fica guardado em `jobs.payload` por até 20 s. */
export interface QueueEntry {
  readonly driverId: string;
  readonly isFavorite: boolean;
  /** Metros, estimativa ou Matrix — nunca arredondado aqui (a oferta arredonda ao montar `RideOffer`). */
  readonly pickupDistanceM: number;
  readonly pickupEtaS: number;
}

/** Forma de `jobs.payload` para o trabalho `dispatch` (JSONB — todo campo precisa sobreviver a `JSON.stringify`/`parse`). */
export interface DispatchJobPayload {
  readonly queue?: readonly QueueEntry[];
  /** ISO 8601 — quando a fila foi calculada; vencida (> `QUEUE_CACHE_MS`), passo 1/2 rodam de novo. */
  readonly queuedAt?: string;
}

/** Forma de `jobs.payload` para o trabalho `expire_offer` — sempre amarrado a UMA oferta específica. */
export interface ExpireOfferJobPayload {
  readonly offerId: string;
}

export type TripOfferStatus = 'pending' | 'accepted' | 'declined' | 'expired' | 'revoked';

export interface TripOfferRow {
  readonly id: string;
  readonly tripId: string;
  readonly driverId: string;
  readonly status: TripOfferStatus;
  readonly isFavorite: boolean;
  readonly declineReason: string | null;
  readonly revokedReason: 'cancelled' | 'expired' | 'taken' | null;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly respondedAt: Date | null;
}
