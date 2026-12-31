/**
 * Porta de PUSH REMOTO (M5, fatia C13). Compartilhada pelos dois apps — nem `passenger`, nem `driver`:
 * o registro/remoção do token é idêntico nos dois, o conteúdo do push é decisão só do servidor.
 *
 *   const { port, control } = createMockDevicePushPort();
 *   await port.registerToken({ token, platform: 'android' });
 *   // ... no logout:
 *   await port.unregisterToken(token);
 */
export type { DevicePushPlatform, DevicePushPort, DevicesPushErrorCode, RegisterPushTokenInput } from './types';
export { DEVICES_PUSH_ERRORS } from './types';
export { createMockDevicePushPort } from './mock-adapter';
export type { MockDevicePushControl } from './mock-adapter';
/** C13: `DevicePushPort` contra a API real. */
export { createDevicePushHttpAdapter } from './http-adapter';
export type { DevicePushHttpOptions } from './http-adapter';
