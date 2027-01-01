/**
 * O ÚNICO cliente de GEOGRAFIA E COTAÇÃO do passageiro: busca de endereço pelo servidor (N6), ponto do pino (`reverse`),
 * área atendida, categorias ligadas e a cotação assinada (`createQuotes`, `getQuote`). Nenhuma tela monta o próprio cliente.
 *
 * O modo (`mock` ou `http`) é decidido por TROCA DE MÓDULO no `metro.config.js`, junto com o da corrida: ver `./mode.ts`.
 *
 * Gancho de prova (só `__DEV__` no web e só no modo `mock`): `window.__vuumboraGeo` expõe o `control` do mock e
 * `failNextOn(operação, código)`, que recusa a PRÓXIMA chamada daquela operação com o erro do catálogo.
 */
import { Platform } from 'react-native';
import { createGeoClient, type DevEtaScenario, type DevGeoFailure, type GeoClient, type GeoOperation } from './mode';

export type { DevEtaScenario, DevGeoFailure, GeoOperation } from './mode';

export const DEV_ETA_SCENARIOS: readonly DevEtaScenario[] = ['alta', 'baixa', 'nenhuma'];

const client: GeoClient = createGeoClient();

export const { geoPort, quotePort, savedPlacesPort, mode: geoMode } = client;

/** Só `__DEV__` e modo `mock`: as PRÓXIMAS `times` chamadas desta operação falham com o código do catálogo (ou sem rede). */
export function devFailNextGeo(operation: GeoOperation, failure: DevGeoFailure, times = 1): void {
  client.dev?.failNextOn(operation, failure, times);
}

/** Só `__DEV__` e modo `mock` (chamado por `useDevGeoParams` a partir de `?devEta=`). */
export function devSetEtaScenario(scenario: DevEtaScenario | undefined): void {
  client.dev?.setEtaScenario(scenario);
}

if (__DEV__ && Platform.OS === 'web' && client.dev) {
  const hooks = globalThis as { __vuumboraGeo?: Pick<NonNullable<GeoClient['dev']>, 'control' | 'failNextOn'> };
  hooks.__vuumboraGeo = { control: client.dev.control, failNextOn: client.dev.failNextOn };
}
