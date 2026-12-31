/**
 * `DevicePushPort` (M5, fatia C13 — `docs/plano-m5.md` §12; decisão M5-3). Porta ÚNICA para os DOIS apps
 * (passageiro e motorista): o que ela faz é o mesmo nos dois — registrar/trocar/apagar o token do FCM
 * deste aparelho. Nenhuma regra de corrida aqui; quem decide o CONTEÚDO do push é só o servidor.
 */
import type { Result } from '../index';
import type { ErrorCatalog } from '../server-error';

export type DevicePushPlatform = 'android' | 'ios';

export interface RegisterPushTokenInput {
  readonly token: string;
  readonly platform: DevicePushPlatform;
}

export interface DevicePushPort {
  /**
   * Registra o token deste aparelho (idempotente: chamar de novo com o MESMO token é inofensivo — o
   * servidor faz UPSERT). Chamar sempre que o SO entrega um token novo (instalação, restauração, rotação
   * periódica do Firebase) e logo após o login.
   */
  registerToken(input: RegisterPushTokenInput): Promise<Result<void>>;
  /** Apaga o token deste aparelho — chamar ANTES de encerrar a sessão (logout). Idempotente. */
  unregisterToken(token: string): Promise<Result<void>>;
}

/** `PUT/DELETE /v1/devices/push-token` (`apps/api/src/routes/devices-push-route.ts`). */
export const DEVICES_PUSH_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  unauthorized: { status: 401, message: 'Sessão inválida ou expirada.' },
  rate_limited: { status: 429, message: 'Muitas requisições. Aguarde um pouco.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type DevicesPushErrorCode = keyof typeof DEVICES_PUSH_ERRORS;
