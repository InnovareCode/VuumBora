import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import { createHttpRequester } from './client';
import {
  INTEGRATIONS_ROLES,
  type AggregatedIntegrationsSettings,
  type ConnectionTestResult,
  type DocumentStorageSettings,
  type DocumentStorageSettingsPatchInput,
  type GeoSettings,
  type GeoSettingsPatchInput,
} from './integrationsTypes';
import {
  parseAggregatedIntegrationsResponse,
  parseConnectionTestResponse,
  parseDocumentStorageSettingsResponse,
  parseGeoSettingsResponse,
  type Parsed,
} from './integrationsResponses';

/**
 * Mapa (Mapbox, G3) e armazenamento de documentos (G4) — só `dono`. A LEITURA inicial usa a visão
 * agregada (`GET /v1/admin/settings`, pensada para esta tela ler as duas seções numa chamada só — ver
 * comentário em `admin-operations-settings-service.ts`); escrita e teste de conexão usam as rotas
 * individuais (`apps/api/src/routes/admin-operations-settings-route.ts`).
 */
export interface IntegrationsPort {
  /** Seção ausente no retorno = papel sem acesso a ela (nunca erro) — a tela trata como "sem permissão". */
  getAll(): Promise<Result<AggregatedIntegrationsSettings>>;
  /**
   * `422 geo_cache_locked`: licença do Mapbox, nunca aceito. `409 config_conflict`: outra sessão salvou
   * antes. Exige `stepUp` só quando `serverToken` está no corpo (contrato — ver `integrationsTypes.ts`).
   */
  saveGeo(patch: GeoSettingsPatchInput): Promise<Result<GeoSettings>>;
  /** Prova que o TOKEN salvo é aceito numa chamada real e barata — não prova orçamento nem cota. Limite: 10/hora. */
  testGeo(): Promise<Result<ConnectionTestResult>>;
  /** `409 config_conflict`; sempre exige `stepUp` (guarda a credencial do bucket). */
  saveDocumentStorage(patch: DocumentStorageSettingsPatchInput): Promise<Result<DocumentStorageSettings>>;
  /** Prova que a credencial alcança o bucket (`HeadObject`) — não prova permissão de ESCRITA. Limite: 10/hora. */
  testDocumentStorage(): Promise<Result<ConnectionTestResult>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta de integrações incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpIntegrationsAdapter(baseUrl: string): IntegrationsPort {
  const request = createHttpRequester(baseUrl);
  return {
    async getAll() {
      const result = await request<unknown>({ path: '/v1/admin/settings' });
      return finish(result, parseAggregatedIntegrationsResponse);
    },
    async saveGeo(patch) {
      const result = await request<unknown>({ path: '/v1/admin/settings/geo', method: 'POST', body: patch });
      return finish(result, parseGeoSettingsResponse);
    },
    async testGeo() {
      const result = await request<unknown>({ path: '/v1/admin/settings/geo/test', method: 'POST', body: {} });
      return finish(result, parseConnectionTestResponse);
    },
    async saveDocumentStorage(patch) {
      const result = await request<unknown>({ path: '/v1/admin/settings/document-storage', method: 'POST', body: patch });
      return finish(result, parseDocumentStorageSettingsResponse);
    },
    async testDocumentStorage() {
      const result = await request<unknown>({ path: '/v1/admin/settings/document-storage/test', method: 'POST', body: {} });
      return finish(result, parseConnectionTestResponse);
    },
  };
}

export interface MockIntegrationsOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const VALIDATION_STEP_UP: ApiError = { kind: 'validation', fields: { stepUp: 'Exigido.' } };

function seedGeo(nowIso: string): GeoSettings {
  return {
    serverToken: 'missing',
    timeoutMs: 4000,
    directionsProfile: 'driving-traffic',
    cacheTtlSeconds: 0,
    dailyBudget: { geocoding: 50_000, searchbox: 50_000, reverse: 50_000, directions: 50_000 },
    searchPerMinute: 600,
    searchPerDay: 50_000,
    reversePerMinute: 600,
    reversePerDay: 50_000,
    quotesPerMinute: 600,
    quotesPerDay: 100_000,
    quoteSupplyProbePerMinute: 300,
    matrixTimeoutMs: 2000,
    matrixPerMinute: 300,
    seededFromEnvAt: null,
    updatedAt: nowIso,
    updatedBy: null,
    configVersion: '1',
  };
}

function seedDocumentStorage(nowIso: string): DocumentStorageSettings {
  return {
    endpoint: null,
    region: null,
    bucket: null,
    accessKeyId: null,
    secretAccessKey: 'missing',
    forcePathStyle: false,
    seededFromEnvAt: null,
    updatedAt: nowIso,
    updatedBy: null,
    configVersion: '1',
  };
}

/**
 * Mock explícito. Simula o que é ESTADO (salvar, conflito de versão, cache travado, papel) — o mesmo
 * nível de `dispatchSettings.ts`/`category.ts`. O TESTE DE CONEXÃO não é simulado (rede/credencial real
 * não existem em modo demonstração): devolve aviso claro, nunca um "reachable: true" fictício — mesma
 * regra de honestidade por modo já aplicada ao `MockBadge`.
 */
export function createMockIntegrationsAdapter(options: MockIntegrationsOptions): IntegrationsPort {
  const now = options.now ?? (() => Date.now());
  let geo = seedGeo(new Date(now()).toISOString());
  let documentStorage = seedDocumentStorage(new Date(now()).toISOString());

  function isOwner(): boolean {
    return INTEGRATIONS_ROLES.includes((options.role() ?? 'suporte') as AdminRole);
  }

  function testUnavailable(): ApiError {
    return { kind: 'unknown', message: 'O teste de conexão só funciona com a API real (modo demonstração não chama o Mapbox nem o bucket).' };
  }

  return {
    async getAll() {
      // Seção ausente = sem permissão (nunca erro) — a visão agregada é aberta a qualquer admin logado.
      return { ok: true, data: isOwner() ? { geo, documentStorage } : {}, origin: 'mock' };
    },
    async saveGeo(patch) {
      if (!isOwner()) return { ok: false, error: FORBIDDEN };
      if (patch.expectedConfigVersion !== undefined && patch.expectedConfigVersion !== geo.configVersion) {
        return { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } };
      }
      if (patch.serverToken !== undefined && !patch.stepUp) return { ok: false, error: VALIDATION_STEP_UP };

      const { expectedConfigVersion: _ignored, stepUp: _stepUp, serverToken, ...numberFields } = patch;
      geo = {
        ...geo,
        ...(serverToken !== undefined ? { serverToken: 'set' as const } : {}),
        ...(numberFields.timeoutMs !== undefined ? { timeoutMs: numberFields.timeoutMs } : {}),
        ...(patch.directionsProfile !== undefined ? { directionsProfile: patch.directionsProfile } : {}),
        dailyBudget: {
          geocoding: numberFields.dailyBudgetGeocoding ?? geo.dailyBudget.geocoding,
          searchbox: numberFields.dailyBudgetSearchbox ?? geo.dailyBudget.searchbox,
          reverse: numberFields.dailyBudgetReverse ?? geo.dailyBudget.reverse,
          directions: numberFields.dailyBudgetDirections ?? geo.dailyBudget.directions,
        },
        searchPerMinute: numberFields.searchPerMinute ?? geo.searchPerMinute,
        searchPerDay: numberFields.searchPerDay ?? geo.searchPerDay,
        reversePerMinute: numberFields.reversePerMinute ?? geo.reversePerMinute,
        reversePerDay: numberFields.reversePerDay ?? geo.reversePerDay,
        quotesPerMinute: numberFields.quotesPerMinute ?? geo.quotesPerMinute,
        quotesPerDay: numberFields.quotesPerDay ?? geo.quotesPerDay,
        quoteSupplyProbePerMinute: numberFields.quoteSupplyProbePerMinute ?? geo.quoteSupplyProbePerMinute,
        matrixTimeoutMs: numberFields.matrixTimeoutMs ?? geo.matrixTimeoutMs,
        matrixPerMinute: numberFields.matrixPerMinute ?? geo.matrixPerMinute,
        updatedAt: new Date(now()).toISOString(),
        updatedBy: 'mock-dono',
        configVersion: String(Number(geo.configVersion) + 1),
      };
      return { ok: true, data: geo, origin: 'mock' };
    },
    async testGeo() {
      if (!isOwner()) return { ok: false, error: FORBIDDEN };
      return { ok: false, error: testUnavailable() };
    },
    async saveDocumentStorage(patch) {
      if (!isOwner()) return { ok: false, error: FORBIDDEN };
      if (patch.expectedConfigVersion !== undefined && patch.expectedConfigVersion !== documentStorage.configVersion) {
        return { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } };
      }
      if (!patch.stepUp) return { ok: false, error: VALIDATION_STEP_UP };

      documentStorage = {
        ...documentStorage,
        ...(patch.endpoint !== undefined ? { endpoint: patch.endpoint } : {}),
        ...(patch.region !== undefined ? { region: patch.region } : {}),
        ...(patch.bucket !== undefined ? { bucket: patch.bucket } : {}),
        ...(patch.accessKeyId !== undefined ? { accessKeyId: patch.accessKeyId } : {}),
        ...(patch.secretAccessKey !== undefined ? { secretAccessKey: 'set' as const } : {}),
        ...(patch.forcePathStyle !== undefined ? { forcePathStyle: patch.forcePathStyle } : {}),
        updatedAt: new Date(now()).toISOString(),
        updatedBy: 'mock-dono',
        configVersion: String(Number(documentStorage.configVersion) + 1),
      };
      return { ok: true, data: documentStorage, origin: 'mock' };
    },
    async testDocumentStorage() {
      if (!isOwner()) return { ok: false, error: FORBIDDEN };
      return { ok: false, error: testUnavailable() };
    },
  };
}
