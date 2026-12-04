import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import { createHttpRequester } from './client';
import { computeFareCents } from '../lib/fareCalc';
import {
  FARE_ADMIN_ROLES,
  LAUNCH_FARE_CATEGORIES,
  type CategoryFareRates,
  type FareSimulationInput,
  type FareSimulationResult,
  type FareSimulationRow,
  type FareTableDraft,
  type FareTableListResult,
  type FareTableVersion,
  type PublishFareTableInput,
} from './fareTypes';
import { parseFareSimulationResponse, parseFareTableListResponse, parseFareTableVersion, type Parsed } from './fareResponses';

/**
 * Tarifa (G5) — leitura e publicação, só `dono`. Rota real no ar desde `7301c9f` (04/12), registrada em
 * `apps/api/src/app.ts`: `GET/POST /v1/admin/fare-tables` e `POST /v1/admin/fare-tables/simulate`, nos
 * caminhos já documentados em `docs/plano-m3-m4.md` §K0. O adaptador `http` usa esses mesmos caminhos;
 * basta `VITE_API_MODE=http` apontar para essa API.
 */
export interface FarePort {
  /** Mais recente primeiro. `400 invalid_cursor`. */
  fareTables(input?: { readonly cursor?: string; readonly limit?: number }): Promise<Result<FareTableListResult>>;
  /** Fecha a versão vigente e cria a nova. `400 invalid_body` · `403 forbidden` · `409 idempotency_key_reused`. */
  publish(input: PublishFareTableInput, idempotencyKey: string): Promise<Result<FareTableVersion>>;
  /** Não grava nada. `400 invalid_body`. */
  simulate(input: FareSimulationInput): Promise<Result<FareSimulationResult>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta de tarifa incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpFareAdapter(baseUrl: string): FarePort {
  const request = createHttpRequester(baseUrl);
  return {
    async fareTables(input = {}) {
      const params = new URLSearchParams();
      if (input.cursor !== undefined) params.set('cursor', input.cursor);
      if (input.limit !== undefined) params.set('limit', String(input.limit));
      const query = params.toString();
      const result = await request<unknown>({ path: `/v1/admin/fare-tables${query ? `?${query}` : ''}` });
      return finish(result, parseFareTableListResponse);
    },
    async publish(input, idempotencyKey) {
      const result = await request<unknown>({
        path: '/v1/admin/fare-tables',
        method: 'POST',
        body: { ...input.draft, stepUp: input.stepUp },
        idempotencyKey,
      });
      return finish(result, parseFareTableVersion);
    },
    async simulate(input) {
      const result = await request<unknown>({ path: '/v1/admin/fare-tables/simulate', method: 'POST', body: input });
      return finish(result, parseFareSimulationResponse);
    },
  };
}

export interface MockFareOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const VALIDATION_STEP_UP: ApiError = { kind: 'validation', fields: { stepUp: 'Exigido.' } };
const INVALID_BODY: ApiError = { kind: 'validation', fields: { categories: 'Dados inválidos.' } };
const KNOWN_SLUGS = new Set(LAUNCH_FARE_CATEGORIES.map((c) => c.slug));
const MAX_ROUTES = 50;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

/** Semente: a mesma tarifa de TESTE do mock/migração 0026 ("não é proposta de preço e não cota em
 * produção") — existe hoje, e a primeira publicação REAL (sempre `isTest: false`) a fecha. */
function seedTestVersion(nowMs: number): FareTableVersion {
  return {
    fareVersionId: 'fare-mock-seed-test',
    isTest: true,
    validFrom: new Date(nowMs).toISOString(),
    note: 'Tarifa de TESTE semeada (não é proposta de preço e não cota em produção).',
    categories: [
      { categorySlug: 'vuumbora', baseCents: 400, perKmCents: 150, perMinuteCents: 25, minimumFareCents: 800 },
      { categorySlug: 'conforto', baseCents: 550, perKmCents: 210, perMinuteCents: 35, minimumFareCents: 1100 },
    ],
  };
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isValidRates(value: unknown): value is CategoryFareRates {
  if (typeof value !== 'object' || value === null) return false;
  const rates = value as Record<string, unknown>;
  return (
    typeof rates['categorySlug'] === 'string' &&
    KNOWN_SLUGS.has(rates['categorySlug']) &&
    isNonNegativeInteger(rates['baseCents']) &&
    isNonNegativeInteger(rates['perKmCents']) &&
    isNonNegativeInteger(rates['perMinuteCents']) &&
    isNonNegativeInteger(rates['minimumFareCents']) &&
    (rates['minimumFareCents'] as number) >= 1
  );
}

/** Ao menos uma categoria conhecida, sem slug repetido, e nota até 500 caracteres. */
function isValidDraft(draft: unknown): draft is FareTableDraft {
  if (typeof draft !== 'object' || draft === null) return false;
  const value = draft as Record<string, unknown>;
  const categories = value['categories'];
  const note = value['note'];
  if (value['isTest'] !== false || !Array.isArray(categories) || categories.length === 0) return false;
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) return false;
  if (!categories.every(isValidRates)) return false;
  return new Set((categories as CategoryFareRates[]).map((r) => r.categorySlug)).size === categories.length;
}

/**
 * Mock explícito (nunca fallback silencioso). Versão nunca editada: publicar fecha a vigente (N8) e
 * cria a próxima. Mesma idempotência por fingerprint do pacote K0 (`createMockFareAdmin`): mesma chave
 * e mesmo corpo devolvem a MESMA versão; corpo diferente é `409 idempotency_key_reused`.
 */
export function createMockFareAdapter(options: MockFareOptions): FarePort {
  const now = options.now ?? (() => Date.now());
  let counter = 0;
  const versions: FareTableVersion[] = [seedTestVersion(now())];
  const idempotency = new Map<string, { readonly fingerprint: string; readonly result: Result<FareTableVersion> }>();

  function denied(): boolean {
    return !FARE_ADMIN_ROLES.includes((options.role() ?? 'suporte') as AdminRole);
  }

  function simulateCategory(rates: CategoryFareRates, route: { readonly distanceM: number; readonly durationS: number }, routeIndex: number): FareSimulationRow {
    const { totalCents } = computeFareCents(rates, route);
    const platform = (percent: number) => totalCents - Math.round(totalCents * (percent / 100));
    return { routeIndex, categorySlug: rates.categorySlug, passengerPriceCents: totalCents, driverEarningsCents: { fee20: platform(20), fee25: platform(25) } };
  }

  return {
    async fareTables(input = {}) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const limit = input.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return { ok: false, error: { kind: 'validation', fields: { limit: 'Inválido.' } } };
      const newestFirst = [...versions].reverse();
      let start = 0;
      if (input.cursor !== undefined) {
        const at = newestFirst.findIndex((v) => v.fareVersionId === input.cursor);
        if (at === -1) return { ok: false, error: { kind: 'validation', fields: { cursor: 'Cursor inválido.' } } };
        start = at + 1;
      }
      const items = newestFirst.slice(start, start + limit);
      const nextCursor = start + limit < newestFirst.length ? items[items.length - 1]?.fareVersionId ?? null : null;
      return { ok: true, data: { items, nextCursor }, origin: 'mock' };
    },

    async publish(input, idempotencyKey) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      if (!idempotencyKey) return { ok: false, error: { kind: 'unknown', message: 'Informe o cabeçalho Idempotency-Key.' } };
      if (!input.stepUp?.password || !input.stepUp?.code) return { ok: false, error: VALIDATION_STEP_UP };
      if (!isValidDraft(input.draft)) return { ok: false, error: INVALID_BODY };

      const fingerprint = JSON.stringify(input.draft);
      const cached = idempotency.get(idempotencyKey);
      if (cached) return cached.fingerprint === fingerprint ? cached.result : { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } };

      const nowMs = now();
      const nowIso = new Date(nowMs).toISOString();
      const current = versions[versions.length - 1];
      if (current && current.validTo === undefined) versions[versions.length - 1] = { ...current, validTo: nowIso };
      const created: FareTableVersion = {
        fareVersionId: `fare-mock-${++counter}`,
        isTest: false,
        validFrom: nowIso,
        ...(input.draft.note !== undefined ? { note: input.draft.note } : {}),
        categories: input.draft.categories.map((r) => ({ ...r })),
      };
      versions.push(created);
      const result: Result<FareTableVersion> = { ok: true, data: created, origin: 'mock' };
      idempotency.set(idempotencyKey, { fingerprint, result });
      return result;
    },

    async simulate(input) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      if (!isValidDraft(input.versionDraft) || !Array.isArray(input.routes) || input.routes.length === 0 || input.routes.length > MAX_ROUTES) {
        return { ok: false, error: INVALID_BODY };
      }
      for (const route of input.routes) {
        if (!isNonNegativeInteger(route.distanceM) || !isNonNegativeInteger(route.durationS)) return { ok: false, error: INVALID_BODY };
      }
      const rows: FareSimulationRow[] = [];
      input.routes.forEach((route, routeIndex) => {
        for (const rates of input.versionDraft.categories) rows.push(simulateCategory(rates, route, routeIndex));
      });
      return { ok: true, data: { rows }, origin: 'mock' };
    },
  };
}
