import type { DevicePushPlatform } from '@vuumbora/api-client/devices';

/**
 * `Platform.OS` para a `DevicePushPlatform` do contrato (M5, C13): só `android`/`ios` têm token nativo de
 * push. `web`, `windows` e `macos` não registram (o app nem tenta pedir o token nesses casos).
 */
export function devicePushPlatformOf(os: string): DevicePushPlatform | null {
  return os === 'android' || os === 'ios' ? os : null;
}
