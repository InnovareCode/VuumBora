import type { AdminRole } from './types';

/**
 * Mapa (Mapbox, G3) e armazenamento de documentos (G4) — `docs/arquitetura-configuracao-painel.md`.
 * `GET/POST /v1/admin/settings/geo`, `GET/POST /v1/admin/settings/document-storage` e a visão agregada
 * `GET /v1/admin/settings` (`apps/api/src/routes/admin-operations-settings-route.ts`). ESPELHO manual do
 * contrato, mesmo motivo de `dispatchSettingsTypes.ts`/`categoryTypes.ts`.
 *
 * Só `dono` lê e escreve as duas seções — `requireOwner`, preHandler PRÓPRIO deste arquivo de rota
 * (mesma distinção já registrada para despacho/categorias: não é reexport de outro array de papéis).
 */
export const INTEGRATIONS_ROLES: readonly AdminRole[] = ['dono'];

/** Estado de um campo secreto: nunca o valor. `unreadable` = a chave de cifra do servidor mudou depois de salvo. */
export type SecretState = 'set' | 'missing' | 'unreadable';

export type DirectionsProfile = 'driving-traffic' | 'driving';

export const DIRECTIONS_PROFILES: readonly DirectionsProfile[] = ['driving-traffic', 'driving'];

export interface GeoSettings {
  readonly serverToken: SecretState;
  readonly timeoutMs: number;
  readonly directionsProfile: DirectionsProfile;
  /** Travada em 0: a licença do Mapbox (§2.10.1) proíbe guardar resultado de rota — a tela não deixa editar. */
  readonly cacheTtlSeconds: number;
  readonly dailyBudget: {
    readonly geocoding: number;
    readonly searchbox: number;
    readonly reverse: number;
    readonly directions: number;
  };
  readonly searchPerMinute: number;
  readonly searchPerDay: number;
  readonly reversePerMinute: number;
  readonly reversePerDay: number;
  readonly quotesPerMinute: number;
  readonly quotesPerDay: number;
  readonly quoteSupplyProbePerMinute: number;
  readonly matrixTimeoutMs: number;
  readonly matrixPerMinute: number;
  readonly seededFromEnvAt: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  /** Inteiro opaco (string, nunca `bigint`). Volta igual em `expectedConfigVersion`. */
  readonly configVersion: string;
}

/** Campos numéricos editáveis — mesma chave que a rota aceita no corpo. `cacheTtlSeconds` fica de fora: a tela nunca manda. */
export const GEO_NUMBER_FIELDS = [
  'timeoutMs',
  'dailyBudgetGeocoding',
  'dailyBudgetSearchbox',
  'dailyBudgetReverse',
  'dailyBudgetDirections',
  'searchPerMinute',
  'searchPerDay',
  'reversePerMinute',
  'reversePerDay',
  'quotesPerMinute',
  'quotesPerDay',
  'quoteSupplyProbePerMinute',
  'matrixTimeoutMs',
  'matrixPerMinute',
] as const;
export type GeoNumberField = (typeof GEO_NUMBER_FIELDS)[number];

export type GeoSettingsPatchInput = { readonly [K in GeoNumberField]?: number } & {
  /** `undefined` = mantém o token salvo (removê-lo não existe: é sempre uma troca por outro válido). */
  readonly serverToken?: string;
  readonly directionsProfile?: DirectionsProfile;
  readonly expectedConfigVersion?: string;
  /** Exigido pelo servidor só quando `serverToken` está presente — a tela só abre o diálogo nesse caso. */
  readonly stepUp?: { readonly password: string; readonly code: string };
};

export interface DocumentStorageSettings {
  readonly endpoint: string | null;
  readonly region: string | null;
  readonly bucket: string | null;
  readonly accessKeyId: string | null;
  readonly secretAccessKey: SecretState;
  readonly forcePathStyle: boolean;
  readonly seededFromEnvAt: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  readonly configVersion: string;
}

export interface DocumentStorageSettingsPatchInput {
  readonly endpoint?: string;
  readonly region?: string;
  readonly bucket?: string;
  readonly accessKeyId?: string;
  readonly secretAccessKey?: string;
  readonly forcePathStyle?: boolean;
  readonly expectedConfigVersion?: string;
  /** Sempre exigido: qualquer escrita desta configuração guarda ou troca a credencial do bucket. */
  readonly stepUp: { readonly password: string; readonly code: string };
}

/** `undefined` numa chave = o papel não tem acesso àquela seção (NUNCA `null`) — espelha o comentário do serviço na API. */
export interface AggregatedIntegrationsSettings {
  readonly geo?: GeoSettings;
  readonly documentStorage?: DocumentStorageSettings;
}

/** `reachable: true` é tudo que `POST .../test` devolve em sucesso (200). */
export interface ConnectionTestResult {
  readonly reachable: true;
}
