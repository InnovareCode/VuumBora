/**
 * Adaptador `http` de `DevicePushPort` (M5, fatia C13): `PUT/DELETE /v1/devices/push-token`
 * (`apps/api/src/routes/devices-push-route.ts`). Mesmo transporte autenticado das demais portas por conta
 * (`http/authed-requester.ts`) — token do `SessionManager`, nunca guardado aqui.
 */
import { createAuthedRequester, type AuthedHttpOptions } from '../http/authed-requester';
import type { Result } from '../index';
import { fieldsOfCatalog } from '../server-error';
import { DEVICES_PUSH_ERRORS } from './types';
import type { DevicePushPort, RegisterPushTokenInput } from './types';

export type DevicePushHttpOptions = AuthedHttpOptions;

const FIELDS = fieldsOfCatalog(DEVICES_PUSH_ERRORS);

/** `200 { ok: true }` sem `data` relevante — mesmo sentinela de `location-http-adapter.ts`. */
function parseVoid(): true {
  return true;
}

export function createDevicePushHttpAdapter(options: DevicePushHttpOptions): DevicePushPort {
  const request = createAuthedRequester(options, 'createDevicePushHttpAdapter');
  return {
    async registerToken(input: RegisterPushTokenInput): Promise<Result<void>> {
      const result = await request({ method: 'PUT', path: '/v1/devices/push-token', body: { token: input.token, platform: input.platform }, fields: FIELDS, parse: parseVoid });
      return result.ok ? { ok: true, data: undefined, origin: result.origin } : result;
    },
    async unregisterToken(token: string): Promise<Result<void>> {
      const result = await request({ method: 'DELETE', path: '/v1/devices/push-token', body: { token }, fields: FIELDS, parse: parseVoid });
      return result.ok ? { ok: true, data: undefined, origin: result.origin } : result;
    },
  };
}
