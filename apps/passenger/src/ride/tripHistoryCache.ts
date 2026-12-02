import type { PassengerTripHistoryEntry } from '@vuumbora/api-client/passenger';

/**
 * Cache em memória das entradas de histórico já vistas (P11, C9b). Não é um store de app nem persiste:
 * só evita uma segunda chamada de rede para abrir o comprovante de uma viagem que a lista JÁ trouxe —
 * o contrato não tem `GET /v1/trips/:id` (só `history()` por página, acréscimo PP-12 item 3), então não
 * há como buscar UMA viagem de novo pelo `tripId` sozinho.
 *
 * Esvazia ao recarregar o app. Abrir `/historico-detalhe?id=` sem ter passado pela lista antes (deep
 * link, ou depois de um reload) cai em "viagem não encontrada" — mesmo comportamento que
 * `findMockTripHistoryEntry` já tinha para um `id` desconhecido, nunca um gap NOVO desta fatia.
 */
export interface CachedTripHistoryEntry {
  readonly entry: PassengerTripHistoryEntry;
  /** `origin==='mock'` da chamada `history()` que trouxe este item — o comprovante herda o MESMO selo da lista. */
  readonly fromMock: boolean;
}

const cache = new Map<string, CachedTripHistoryEntry>();

export function cacheTripHistoryEntries(entries: readonly PassengerTripHistoryEntry[], fromMock: boolean): void {
  for (const entry of entries) cache.set(entry.tripId, { entry, fromMock });
}

export function getCachedTripHistoryEntry(tripId: string | undefined): CachedTripHistoryEntry | undefined {
  if (tripId === undefined) return undefined;
  return cache.get(tripId);
}
