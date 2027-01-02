/**
 * Um aviso por mensagem, uma vez só. A mesma mensagem chega por dois caminhos (o app aberto e o push do servidor): quem
 * chegar primeiro avisa e o outro se cala. Puro, testado em `test/chatAlerts.test.mjs`.
 */
/** Etiqueta do aviso na barra do Android; o servidor monta a mesma (`notifyTripMessage`). */
export const CHAT_TAG = 'conversa';

export function chatNotificationId(messageId: string): string {
  return `${CHAT_TAG}-${messageId}`;
}

/** Aviso da conversa na barra? O posto pelo Firebase com o app fechado não traz os dados, só a etiqueta dentro do `identifier`. */
export function isChatIdentifier(identifier: string): boolean {
  return identifier.includes(CHAT_TAG);
}

const announced = new Set<string>();

/** `true` só para o primeiro que pedir para avisar desta mensagem. */
export function claimChatAlert(messageId: string): boolean {
  if (announced.has(messageId)) return false;
  announced.add(messageId);
  return true;
}
