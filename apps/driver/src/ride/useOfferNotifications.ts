import { useEffect, useState } from 'react';
import { router, usePathname } from 'expo-router';
import { getCurrentOffer, subscribeCurrentOffer } from './driverRideClient';
import { createOfferRouter } from './offerRouter';

/**
 * M5/F06 (`docs/plano-m5.md` §4.2/C10) — `offer.created` leva o motorista para `/oferta` de QUALQUER
 * tela logada, não só quando a própria tela de oferta já está aberta escutando. Montado uma vez em
 * `app/(app)/_layout.tsx` (todas as rotas do produto) — antes disto só `oferta.tsx` escutava
 * `subscribeCurrentOffer`, e só para a PRÓPRIA revogação, nunca para uma oferta chegando com o app em
 * outra tela.
 *
 * `subscribeOffers` (http) ouve o aviso do tempo real e também consulta `GET /v1/driver/offers/current` sem parar
 * (`ride-http-adapter.ts`) — é essa consulta, de qualquer tela montada, que cobre "voltar ao app ou
 * reconectar": a próxima rodada detecta a oferta pendente sozinha, sem precisar de um gatilho à parte
 * no `auth.ok` do socket.
 *
 * As regras de quando abrir estão em `offerRouter.ts`. Nunca navega em duplicidade (já em `/oferta`) nem durante uma corrida ativa (`/corrida` — o despacho
 * real nunca deveria mandar oferta nesse estado, mas o app não confia só nisso). `pathname` não entra
 * nas dependências da assinatura: assina UMA VEZ por sessão logada, não a cada troca de rota —
 * resubscrever trocaria de poller a cada navegação, sem motivo.
 */
export function useOfferNotifications(enabled: boolean): void {
  const pathname = usePathname();
  const [offerRouter] = useState(() =>
    createOfferRouter({ shownOfferId: () => getCurrentOffer()?.offerId ?? null, open: () => router.navigate('/oferta') }),
  );

  useEffect(() => {
    offerRouter.onPath(pathname);
  }, [offerRouter, pathname]);

  useEffect(() => {
    if (!enabled) return undefined;
    return subscribeCurrentOffer(offerRouter.onEvent);
  }, [enabled, offerRouter]);
}
