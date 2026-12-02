/**
 * `ClientFrame` cru → tipado, ou `null` para qualquer lixo (JSON inválido, `type` desconhecido, campo
 * faltando/do tipo errado). `null` nunca fecha a conexão por si só — quem chama decide (hoje: ignora e
 * segue, o protocolo não tem quadro de erro para o cliente).
 */
import type { ClientFrame } from './types.js';

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function parseClientFrame(raw: unknown): ClientFrame | null {
  let data: unknown;
  try {
    data = JSON.parse(typeof raw === 'string' ? raw : String(raw));
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const obj = data as Record<string, unknown>;
  switch (obj['type']) {
    case 'auth':
      return isNonEmptyString(obj['token']) ? { type: 'auth', token: obj['token'] } : null;
    case 'subscribe':
      return isNonEmptyString(obj['tripId']) ? { type: 'subscribe', tripId: obj['tripId'] } : null;
    case 'unsubscribe':
      return isNonEmptyString(obj['tripId']) ? { type: 'unsubscribe', tripId: obj['tripId'] } : null;
    default:
      return null;
  }
}
