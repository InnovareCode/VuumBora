import { useEffect } from 'react';
import { subscribeCurrentOffer, syncAvailabilityFromServer } from './driverRideClient';

const CHECK_INTERVAL_MS = 20_000;
/** A oferta some da leitura um instante antes de o servidor contar a perda e desligar o motorista. */
const AFTER_OFFER_MS = 3_000;

/** Enquanto online, confere se o servidor ainda o considera online (`syncAvailabilityFromServer`). */
export function useAvailabilityWatch(online: boolean): void {
  useEffect(() => {
    if (!online) return undefined;
    let afterOffer: ReturnType<typeof setTimeout> | undefined;
    const check = () => void syncAvailabilityFromServer();
    const timer = setInterval(check, CHECK_INTERVAL_MS);
    const unsubscribe = subscribeCurrentOffer((event) => {
      if (event.type !== 'offer.revoked') return;
      clearTimeout(afterOffer);
      afterOffer = setTimeout(check, AFTER_OFFER_MS);
    });
    return () => {
      clearInterval(timer);
      clearTimeout(afterOffer);
      unsubscribe();
    };
  }, [online]);
}
