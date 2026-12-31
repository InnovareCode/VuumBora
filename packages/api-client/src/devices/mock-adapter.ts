/**
 * Mock de `DevicePushPort` (M5, fatia C13) — guarda o token em memória, para a tela de desenvolvimento ou
 * teste poder conferir "o app registrou o token" sem precisar de servidor nem de Firebase de verdade.
 */
import { succeed } from '../trip/result';
import type { DevicePushPlatform, DevicePushPort, RegisterPushTokenInput } from './types';

export interface MockDevicePushControl {
  /** O token registrado agora (`undefined` se nunca registrou, ou se já foi apagado). */
  readonly current: () => { readonly token: string; readonly platform: DevicePushPlatform } | undefined;
}

export function createMockDevicePushPort(): { readonly port: DevicePushPort; readonly control: MockDevicePushControl } {
  let registered: { token: string; platform: DevicePushPlatform } | undefined;

  const port: DevicePushPort = {
    async registerToken(input: RegisterPushTokenInput) {
      registered = { token: input.token, platform: input.platform };
      return succeed(undefined);
    },
    async unregisterToken(token: string) {
      if (registered?.token === token) registered = undefined;
      return succeed(undefined);
    },
  };

  return { port, control: { current: () => registered } };
}
