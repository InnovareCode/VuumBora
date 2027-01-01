/**
 * Modo `http` da geografia e cotação: `preview` e `production` SEMPRE caem aqui; `development`, só com `VUUMBORA_RIDE=http`.
 * Mesma API e mesma sessão da corrida (`../ride/mode.http.ts`): a cotação criada aqui é a que `POST /v1/trips` consome.
 */
import Constants from 'expo-constants';
import { createPassengerGeoHttpAdapter, createSavedPlacesHttpAdapter } from '@vuumbora/api-client/passenger';
import { identity } from '../identity/identityClient';
import { rideModeConfig } from '../ride/mode.http';
import type { GeoClient } from './mode';

export function createGeoClient(): GeoClient {
  const config = rideModeConfig();
  if (config.mode !== 'http') throw new Error('src/geo/mode.http.ts: a corrida não está em modo http.');
  const appVersion = Constants.expoConfig?.version;
  if (typeof appVersion !== 'string' || appVersion.length === 0) {
    throw new Error('src/geo/mode.http.ts: expoConfig.version ausente. Defina "version" em apps/passenger/app.config.ts.');
  }
  const options = {
    baseUrl: config.baseUrl,
    appVersion,
    session: identity.session,
    ...(config.allowInsecureHttp !== undefined ? { allowInsecureHttp: config.allowInsecureHttp } : {}),
  };
  return { mode: 'http', ...createPassengerGeoHttpAdapter(options), savedPlacesPort: createSavedPlacesHttpAdapter(options) };
}
