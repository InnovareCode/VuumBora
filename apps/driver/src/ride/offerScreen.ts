/**
 * Corrida nova com a tela apagada ou o celular bloqueado: acende a tela e abre o app por cima do bloqueio, como uma ligação
 * (pedido do dono, 01/01/2027). Parte nativa em `modules/offer-screen`, só Android; o iPhone não permite isso a nenhum app.
 */
import { requireOptionalNativeModule } from 'expo';

interface OfferScreenModule {
  present(channelId: string, tag: string, title: string, body: string): void;
  hold(active: boolean): void;
  unlock(): void;
}

export const offerScreen = requireOptionalNativeModule<OfferScreenModule>('OfferScreen');
