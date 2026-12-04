import type { AdminRole } from './types';

/**
 * Despacho por cidade (G5, `docs/arquitetura-configuracao-painel.md` §2.2) —
 * `GET/POST /v1/admin/settings/dispatch/:city`
 * (`apps/api/src/routes/admin-operations-settings-route.ts`).
 *
 * ESPELHO manual do contrato, mesmo motivo de `safetyAlertTypes.ts`/`adminTripTypes.ts` (o admin não
 * importa `@vuumbora/api-client` em runtime). `requireOperationsAccess` é um `preHandler` PRÓPRIO deste
 * arquivo de rota — mesmos VALORES de `ADMIN_TRIP_ROLES`, mas por coincidência (arquivos diferentes), não
 * por ser a mesma função; por isso este array é seu, não um reexport (mesma distinção que
 * `SAFETY_ALERT_ROLES`/`ADMIN_TRIP_ROLES` fazem para o caso oposto).
 *
 * Sem reautenticação: dono e operação escrevem despacho sem step-up (nenhum campo é segredo nem
 * liga/desliga cobrança — diferente de categorias).
 */
export const DISPATCH_SETTINGS_ROLES: readonly AdminRole[] = ['dono', 'operacao'];

/** `configVersion`/`cityCode` nunca vêm do corpo; o resto é o mesmo nome de campo da `0039`, em camelCase. */
export interface AdminDispatchSettings {
  readonly cityCode: string;
  readonly offerTtlSeconds: number;
  readonly searchTimeoutSeconds: number;
  readonly initialRadiusKm: number;
  readonly maxRadiusKm: number;
  readonly supplyRadiusKm: number;
  readonly supplyHighMinDrivers: number;
  readonly supplyEtaRangeWidthS: number;
  readonly favoriteMaxEtaS: number;
  readonly favoriteMaxMultiple: number;
  readonly missedOffersThreshold: number;
  readonly candidateLimit: number;
  readonly quoteTtlSeconds: number;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  /** Inteiro opaco (string, nunca `bigint` — JSON não tem esse tipo). Volta igual em `expectedConfigVersion`. */
  readonly configVersion: string;
}

/** Nomes de campo editáveis — a MESMA chave que a rota aceita no corpo e devolve em `validation_failed.fields`. */
export const DISPATCH_SETTINGS_FIELDS = [
  'offerTtlSeconds',
  'searchTimeoutSeconds',
  'initialRadiusKm',
  'maxRadiusKm',
  'supplyRadiusKm',
  'supplyHighMinDrivers',
  'supplyEtaRangeWidthS',
  'favoriteMaxEtaS',
  'favoriteMaxMultiple',
  'missedOffersThreshold',
  'candidateLimit',
  'quoteTtlSeconds',
] as const;
export type DispatchSettingsField = (typeof DISPATCH_SETTINGS_FIELDS)[number];

export type DispatchSettingsPatchInput = { readonly [K in DispatchSettingsField]?: number } & {
  readonly expectedConfigVersion?: string;
};
