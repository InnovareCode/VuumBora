/** A conversa da corrida neste app: quem fala com o servidor, os textos prontos e os avisos. A tela é `createRideChat`. */
import { randomUUID } from 'expo-crypto';
import type { TripId } from '@vuumbora/domain';
import { createConversationController, TRIP_MESSAGE_MAX_LENGTH } from '@vuumbora/api-client/trip';
import { createRideChat } from '@vuumbora/ui';
import { clearChatNotification, setChatOnScreenCheck, showChatNotification } from '../notifications/chatNotifier';
import { getDriverMessagePort } from './driverRideClient';

export const { RideChat, RideChatButton, useRideChatContext, openRideChat, isRideChatOnScreen } = createRideChat<TripId>({
  start: (tripId) => createConversationController({ port: getDriverMessagePort(), tripId, newId: randomUUID }),
  withWhom: 'passageiro',
  hint: 'Combine o ponto de encontro por aqui. Escreva só com o carro parado.',
  quickReplies: [
    'Estou a caminho',
    'Cheguei, estou no local',
    'Estou no trânsito, já chego',
    'Onde você está?',
    'Certo!',
  ],
  maxLength: TRIP_MESSAGE_MAX_LENGTH,
  clearAlerts: () => void clearChatNotification().catch(() => undefined),
  onIncoming: (text, messageId) => void showChatNotification('Mensagem do passageiro', text, messageId).catch(() => undefined),
});

setChatOnScreenCheck(isRideChatOnScreen);
