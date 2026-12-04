import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import { createHttpRequester } from './client';
import { DISPATCH_SETTINGS_ROLES, type AdminDispatchSettings, type DispatchSettingsPatchInput } from './dispatchSettingsTypes';
import { parseDispatchSettingsResponse, type Parsed } from './dispatchSettingsResponses';

/**
 * Despacho por cidade (G5) — `GET/POST /v1/admin/settings/dispatch/:city`
 * (`apps/api/src/routes/admin-operations-settings-route.ts`). Papel `dono`/`operacao`; nenhuma
 * reautenticação (contrato — ver `dispatchSettingsTypes.ts`).
 */
export interface DispatchSettingsPort {
  /** `404 city_not_found`: a cidade ainda não tem linha de despacho (hoje só `natal` existe). */
  get(cityCode: string): Promise<Result<AdminDispatchSettings>>;
  /**
   * `409 config_conflict`: outra sessão salvou antes — releia e tente de novo, nunca sobrescreva calado.
   * `400 validation_failed` sem `fields` (código `validation_failed`, sem lista): combinação de valores
   * inválida (ex.: raio máximo menor que o inicial) — vira `kind: 'unknown'` com a mensagem do servidor.
   */
  save(cityCode: string, patch: DispatchSettingsPatchInput): Promise<Result<AdminDispatchSettings>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta de configuração de despacho incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish(result: Result<unknown>, parse: (raw: unknown) => Parsed<AdminDispatchSettings>): Result<AdminDispatchSettings> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpDispatchSettingsAdapter(baseUrl: string): DispatchSettingsPort {
  const request = createHttpRequester(baseUrl);
  return {
    async get(cityCode) {
      const result = await request<unknown>({ path: `/v1/admin/settings/dispatch/${encodeURIComponent(cityCode)}` });
      return finish(result, parseDispatchSettingsResponse);
    },
    async save(cityCode, patch) {
      const result = await request<unknown>({ path: `/v1/admin/settings/dispatch/${encodeURIComponent(cityCode)}`, method: 'POST', body: patch });
      return finish(result, parseDispatchSettingsResponse);
    },
  };
}

export interface MockDispatchSettingsOptions {
  /** Papel de quem chama, lido a CADA chamada — o 403 por papel aparece igual ao do servidor. */
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const CITY_NOT_FOUND: ApiError = { kind: 'not_found' };

function seedSettings(cityCode: string, nowIso: string): AdminDispatchSettings {
  return {
    cityCode,
    offerTtlSeconds: 15,
    searchTimeoutSeconds: 90,
    initialRadiusKm: 2,
    maxRadiusKm: 6,
    supplyRadiusKm: 4,
    supplyHighMinDrivers: 3,
    supplyEtaRangeWidthS: 180,
    favoriteMaxEtaS: 600,
    favoriteMaxMultiple: 2,
    missedOffersThreshold: 2,
    candidateLimit: 10,
    quoteTtlSeconds: 300,
    updatedAt: nowIso,
    updatedBy: null,
    configVersion: '1',
  };
}

/** Mock explícito (nunca fallback silencioso): só `natal` existe hoje, como no banco real (migração 0027/0039). */
export function createMockDispatchSettingsAdapter(options: MockDispatchSettingsOptions): DispatchSettingsPort {
  const now = options.now ?? (() => Date.now());
  const byCity = new Map<string, AdminDispatchSettings>([['natal', seedSettings('natal', new Date(now()).toISOString())]]);

  function denied(): boolean {
    return !DISPATCH_SETTINGS_ROLES.includes((options.role() ?? 'suporte') as AdminRole);
  }

  return {
    async get(cityCode) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const row = byCity.get(cityCode);
      if (!row) return { ok: false, error: CITY_NOT_FOUND };
      return { ok: true, data: row, origin: 'mock' };
    },
    async save(cityCode, patch) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const current = byCity.get(cityCode);
      if (!current) return { ok: false, error: CITY_NOT_FOUND };
      if (patch.expectedConfigVersion !== undefined && patch.expectedConfigVersion !== current.configVersion) {
        return { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } };
      }
      const { expectedConfigVersion: _ignored, ...fields } = patch;
      if (Object.keys(fields).length === 0) return { ok: false, error: { kind: 'validation', fields: {} } };
      const next: AdminDispatchSettings = {
        ...current,
        ...fields,
        updatedAt: new Date(now()).toISOString(),
        configVersion: String(Number(current.configVersion) + 1),
      };
      byCity.set(cityCode, next);
      return { ok: true, data: next, origin: 'mock' };
    },
  };
}
