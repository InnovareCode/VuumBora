/**
 * Uma leitura só da oferta para o app inteiro. Antes cada interessado (navegação, tela da oferta, disponibilidade) fazia a
 * própria consulta: a tela abria sem a oferta, buscava de novo e, se essa busca falhasse, desistia e a corrida sumia.
 */
import type { OfferEvent } from '@vuumbora/api-client/driver';
import type { RideOffer } from '@vuumbora/domain/driver';

type Listener = (event: OfferEvent) => void;

export function createOfferFeed(subscribeOffers: (onEvent: Listener) => () => void) {
  const listeners = new Set<Listener>();
  let pending: RideOffer | null = null;
  let stop: (() => void) | null = null;

  function onEvent(event: OfferEvent): void {
    if (event.type === 'offer.created') pending = event.offer;
    else if (pending?.offerId === event.offerId) pending = null;
    for (const listener of [...listeners]) listener(event);
  }

  return {
    /** A oferta que espera resposta agora, ou `null`. Só vale com alguém assinando. */
    pending: (): RideOffer | null => pending,
    /** Quem chega com uma oferta já esperando recebe o `offer.created` dela logo em seguida. */
    subscribe(listener: Listener): () => void {
      const entry: Listener = (event) => listener(event);
      const waiting = pending;
      listeners.add(entry);
      if (!stop) stop = subscribeOffers(onEvent);
      if (waiting) {
        void Promise.resolve().then(() => {
          if (listeners.has(entry) && pending?.offerId === waiting.offerId) entry({ type: 'offer.created', offer: waiting });
        });
      }
      return () => {
        if (!listeners.delete(entry) || listeners.size > 0) return;
        stop?.();
        stop = null;
        pending = null;
      };
    },
  };
}

export type OfferFeed = ReturnType<typeof createOfferFeed>;
