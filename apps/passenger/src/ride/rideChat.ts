/** A conversa da corrida neste app: quem fala com o servidor, os textos prontos e os avisos. A tela é `createRideChat`. */
import { randomUUID } from 'expo-crypto';
import type { TripId } from '@vuumbora/domain';
import { createConversationController, TRIP_MESSAGE_MAX_LENGTH } from '@vuumbora/api-client/trip';
import { createRideChat } from '@vuumbora/ui';
import { clearChatNotification, setChatOnScreenCheck, showChatNotification } from '../notifications/chatNotifier';
import { passengerRide } from './passengerRideClient';

export const { RideChat, RideChatButton, useRideChatContext, openRideChat, isRideChatOnScreen } = createRideChat<TripId>({
  start: (tripId) => createConversationController({ port: passengerRide.messages, tripId, newId: randomUUID }),
  withWhom: 'motorista',
  hint: 'Combine o ponto de encontro por aqui. O código da corrida, diga só pessoalmente, ao entrar no carro.',
  quickReplies: [
    'Já estou no local',
    'Estou saindo, 2 minutos',
    'Pode aguardar um pouco?',
    'Onde você está?',
    'Obrigado!',
  ],
  maxLength: TRIP_MESSAGE_MAX_LENGTH,
  clearAlerts: () => void clearChatNotification().catch(() => undefined),
  onIncoming: (text, messageId) => void showChatNotification('Mensagem do motorista', text, messageId).catch(() => undefined),
});

setChatOnScreenCheck(isRideChatOnScreen);
