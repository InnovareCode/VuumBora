import type { DriverTripHistoryEntry, DriverTripHistoryPort } from '@vuumbora/api-client/driver';
import type { ApiError } from '@vuumbora/api-client';

export type TripLookup =
  | { readonly kind: 'found'; readonly entry: DriverTripHistoryEntry; readonly fromMock: boolean }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'error'; readonly error: ApiError };

const PAGE_LIMIT = 50;
/** Teto de páginas: 500 corridas. Além disso a tela manda voltar à lista, em vez de varrer o histórico inteiro. */
const MAX_PAGES = 10;

/**
 * Procura uma corrida no histórico do próprio motorista. O servidor não tem rota de UMA corrida encerrada com ganho e
 * horário (`GET /v1/driver/trips/:id` devolve a situação, não o histórico), então quem abre o detalhe sem passar pela
 * lista (link, página recarregada) lê o histórico página a página.
 */
export async function findTripInHistory(port: DriverTripHistoryPort, tripId: string): Promise<TripLookup> {
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await port.history({ limit: PAGE_LIMIT, ...(cursor !== undefined ? { cursor } : {}) });
    if (!result.ok) return { kind: 'error', error: result.error };
    const entry = result.data.items.find((item) => item.tripId === tripId);
    if (entry) return { kind: 'found', entry, fromMock: result.origin === 'mock' };
    cursor = result.data.nextCursor;
    if (cursor === undefined) break;
  }
  return { kind: 'not_found' };
}
