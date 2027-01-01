/**
 * Modo `mock` da geografia e cotação: o padrão de `development`, sem API nem Mapbox de pé. Só entra no bundle quando o
 * `metro.config.js` apontar `./mode` para cá; nunca em `preview`/`production` (ver `./mode.ts`).
 *
 * **Tarifa de teste (N8):** em desenvolvimento a cotação de teste é aceita e a P06 mostra o selo "tarifa de teste".
 */
import { catalogError, NETWORK_FAILURE, type ApiError, type Result } from '@vuumbora/api-client';
import { createMockPassengerGeo, createMockSavedPlaces, GEO_QUOTE_ERRORS, type CategoryAvailability, type FareQuotePort, type GeoPort } from '@vuumbora/api-client/passenger';
import { MOCK_SAVED_PLACES } from '../data/mockPlaces';
import type { DevEtaScenario, DevGeoFailure, GeoClient, GeoOperation } from './mode';

/**
 * Atraso simulado por chamada: mantém as respostas assíncronas (a tela passa pelo "carregando"), mas curto. Medido na G6:
 * a ferramenta `tools/qualidade-tela` fotografa ~700 ms depois do `pushState`, e a rota leva ~500 ms para montar no
 * Metro de desenvolvimento — sobram ~250 ms depois de a tela aparecer. Com 350 ms, a P05, a busca e o pino saíam sempre
 * "carregando" na captura. O estado de carregamento tem captura própria (`?devLocal=carregando`).
 */
const MOCK_GEO_LATENCY_MS = 40;

const mock = createMockPassengerGeo({ delayMs: MOCK_GEO_LATENCY_MS, allowTestFares: __DEV__ });

const devFailures = new Map<GeoOperation, { readonly failure: DevGeoFailure; remaining: number }>();

function takeDevFailure(operation: GeoOperation): ApiError | undefined {
  if (!__DEV__) return undefined;
  const pending = devFailures.get(operation);
  if (pending === undefined) return undefined;
  pending.remaining -= 1;
  if (pending.remaining <= 0) devFailures.delete(operation);
  return pending.failure === 'network' ? NETWORK_FAILURE : catalogError(GEO_QUOTE_ERRORS, pending.failure);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function guarded<A extends readonly unknown[], T>(
  operation: GeoOperation,
  call: (...args: A) => Promise<Result<T>>,
): (...args: A) => Promise<Result<T>> {
  return async (...args: A) => {
    const forced = takeDevFailure(operation);
    if (forced) {
      await wait(MOCK_GEO_LATENCY_MS);
      return { ok: false, error: forced };
    }
    return call(...args);
  };
}

const geoPort: GeoPort = {
  search: guarded('search', mock.geoPort.search),
  reverse: guarded('reverse', mock.geoPort.reverse),
  nearbyDrivers: guarded('nearbyDrivers', mock.geoPort.nearbyDrivers),
  serviceArea: guarded('serviceArea', mock.geoPort.serviceArea),
  categories: guarded('categories', mock.geoPort.categories),
};

/**
 * SÓ `__DEV__`: este mock de baixo nível sempre devolve `availability: 'unknown'`/`pickupEtaRangeS: null` (ele não
 * simula despacho/supply, ver comentário em `createQuotes` do `geo-mock-adapter.ts`). A C5b real já calcula isso no
 * servidor (M5), mas a P05 precisa das QUATRO telas para prova — este override fica no app, não no contrato, e só
 * reescreve a RESPOSTA do mock (nunca o `packages/api-client`).
 */
const DEV_ETA_AVAILABILITY: Record<DevEtaScenario, CategoryAvailability> = { alta: 'high', baixa: 'low', nenhuma: 'none' };
const DEV_ETA_RANGE_S: Record<DevEtaScenario, { readonly min: number; readonly max: number } | null> = {
  alta: { min: 240, max: 420 }, // "chega em 4 a 7 min"
  baixa: { min: 720, max: 1200 }, // "chega em 12 a 20 min"
  nenhuma: null,
};
let devEtaScenario: DevEtaScenario | undefined;

/** Só `__DEV__` (chamado por `useDevGeoParams` a partir de `?devEta=`). */
function devSetEtaScenario(scenario: DevEtaScenario | undefined): void {
  if (!__DEV__) return;
  devEtaScenario = scenario;
}

async function createQuotesDev(...args: Parameters<FareQuotePort['createQuotes']>): ReturnType<FareQuotePort['createQuotes']> {
  const result = await guarded('createQuotes', mock.quotePort.createQuotes)(...args);
  if (!__DEV__ || !result.ok || !devEtaScenario) return result;
  const availability = DEV_ETA_AVAILABILITY[devEtaScenario];
  const pickupEtaRangeS = DEV_ETA_RANGE_S[devEtaScenario];
  return {
    ...result,
    data: {
      ...result.data,
      quotes: result.data.quotes.map((quote, index) => ({
        ...quote,
        availability,
        // 2ª categoria da lista: mesma disponibilidade, SEM faixa — prova o caso "categoria de nicho" (N23): dado
        // conhecido sem tempo estimado, tratado como normal (a linha some), não como erro.
        pickupEtaRangeS: index === 1 ? null : pickupEtaRangeS,
      })),
    },
  };
}

const quotePort: FareQuotePort = {
  createQuotes: createQuotesDev,
  getQuote: guarded('getQuote', mock.quotePort.getQuote),
};

/**
 * Só `__DEV__`: faz as PRÓXIMAS `times` chamadas desta operação falharem com o código do catálogo (ou sem rede).
 */
function devFailNextGeo(operation: GeoOperation, failure: DevGeoFailure, times = 1): void {
  if (!__DEV__) return;
  devFailures.set(operation, { failure, remaining: Math.max(1, times) });
}

/** Canário de texto: o CI confere que ele NÃO aparece no export de produção (`.github/workflows/ci.yml`). */
export const VUUMBORA_GEO_MOCK_CANARY = 'vuumbora-geo-mock-mode-canary';

export function createGeoClient(): GeoClient {
  if (__DEV__) console.log(`[geo] modo mock ativo (${VUUMBORA_GEO_MOCK_CANARY})`);
  const savedPlacesPort = createMockSavedPlaces(MOCK_SAVED_PLACES.map((place, index) => ({ id: `saved-${index}`, kind: (['home', 'work'] as const)[index] ?? 'favorite', place })));
  return { mode: 'mock', geoPort, quotePort, savedPlacesPort, dev: { control: mock.control, failNextOn: devFailNextGeo, setEtaScenario: devSetEtaScenario } };
}
