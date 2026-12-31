/**
 * Quando abrir `/oferta`. Uma oferta nova pode chegar enquanto a tela ainda mostra a ANTERIOR encerrada (os 2 s de
 * "não está mais disponível"): ela não pode ser descartada, senão o motorista a perde sem ver e ainda conta como
 * oferta não respondida. Aqui ela espera e abre assim que a tela anterior sai.
 */
import type { OfferEvent } from '@vuumbora/api-client/driver';

const OFFER_PATH = '/oferta';
const TRIP_PATH = '/corrida';

export interface OfferRouterOptions {
  /** A oferta que a tela `/oferta` já mostrou: essa nunca reabre (o motorista pode tê-la recusado). */
  readonly shownOfferId: () => string | null;
  readonly open: () => void;
}

export function createOfferRouter(options: OfferRouterOptions) {
  let path = '';
  let pendingOfferId: string | null = null;

  function openIfFree(): void {
    if (!pendingOfferId || path === OFFER_PATH || path === TRIP_PATH) return;
    const offerId = pendingOfferId;
    pendingOfferId = null;
    if (offerId !== options.shownOfferId()) options.open();
  }

  return {
    onEvent(event: OfferEvent): void {
      if (event.type === 'offer.created') pendingOfferId = event.offer.offerId;
      else if (event.offerId === pendingOfferId) pendingOfferId = null;
      openIfFree();
    },
    onPath(next: string): void {
      path = next;
      openIfFree();
    },
  };
}
