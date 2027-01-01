/**
 * Quando abrir `/oferta`. Uma oferta nova pode chegar enquanto a tela ainda mostra a ANTERIOR encerrada (os 2 s de
 * "não está mais disponível"): ela não pode ser descartada, senão o motorista a perde sem ver e ainda conta como
 * oferta não respondida. Aqui ela espera e abre assim que a tela anterior sai. E continua esperando até a tela tê-la
 * MOSTRADO de fato: abrir e fechar sem mostrar (rede que falhou na volta do segundo plano) abre de novo.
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
  /** Já mandou abrir e a rota ainda não mudou: sem isto, dois avisos seguidos empilhariam duas telas. */
  let opening = false;

  function openIfFree(): void {
    if (pendingOfferId && pendingOfferId === options.shownOfferId()) pendingOfferId = null;
    if (!pendingOfferId || opening || path === OFFER_PATH || path === TRIP_PATH) return;
    opening = true;
    options.open();
  }

  return {
    onEvent(event: OfferEvent): void {
      if (event.type === 'offer.created') pendingOfferId = event.offer.offerId;
      else if (event.offerId === pendingOfferId) {
        pendingOfferId = null;
        opening = false;
      }
      openIfFree();
    },
    onPath(next: string): void {
      if (next === OFFER_PATH) opening = false;
      path = next;
      openIfFree();
    },
  };
}
