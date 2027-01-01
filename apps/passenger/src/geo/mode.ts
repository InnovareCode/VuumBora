/**
 * Contrato de MODO da geografia e cotação + stub que o bundler nunca deveria carregar (mesmo desenho de `../ride/mode.ts`).
 *
 * `geoClient.ts` importa `./mode`, e o `metro.config.js` redireciona o pedido para `./mode.http` ou `./mode.mock`. A escolha
 * é a MESMA da corrida (`VUUMBORA_RIDE`), de propósito: cotação simulada com pedido real (ou o contrário) é recusada pelo
 * servidor, porque o `quoteId` de um não existe no outro.
 */
import type { FareQuotePort, GeoPort, GeoQuoteErrorCode, MockPassengerGeoControl, SavedPlacesPort } from '@vuumbora/api-client/passenger';

export type GeoOperation = 'search' | 'reverse' | 'nearbyDrivers' | 'serviceArea' | 'categories' | 'createQuotes' | 'getQuote';
export type DevGeoFailure = GeoQuoteErrorCode | 'network';
export type DevEtaScenario = 'alta' | 'baixa' | 'nenhuma';

export interface GeoClient {
  readonly mode: 'mock' | 'http';
  readonly geoPort: GeoPort;
  readonly quotePort: FareQuotePort;
  readonly savedPlacesPort: SavedPlacesPort;
  /** Cenários de captura: só existem no modo `mock`. */
  readonly dev?: {
    readonly control: MockPassengerGeoControl;
    readonly failNextOn: (operation: GeoOperation, failure: DevGeoFailure, times?: number) => void;
    readonly setEtaScenario: (scenario: DevEtaScenario | undefined) => void;
  };
}

export function createGeoClient(): GeoClient {
  throw new Error('src/geo/mode.ts foi carregado diretamente: o metro.config.js deveria ter redirecionado "./mode" para "./mode.http" ou "./mode.mock".');
}
