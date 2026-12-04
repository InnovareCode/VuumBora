import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import { createHttpRequester } from './client';
import { PLATFORM_FEE_ROLES, COMMISSION_BP_MAX, CANCELLATION_FEE_CENTS_MAX, type PlatformFeeDraft, type PlatformFeeListResult, type PlatformFeeRates, type PlatformFeeVersion } from './platformFeeTypes';
import { parsePlatformFeeListResponse, parsePlatformFeeVersion, type Parsed } from './platformFeeResponses';

/**
 * Comissão e taxa de cancelamento (F4) — leitura e publicação, só `dono`. Rota real confirmada com a
 * Vega: `GET/POST /v1/admin/settings/platform-fees`, mesmo padrão versionado da tarifa (ver `fare.ts`).
 */
export interface PlatformFeePort {
  /** Mais recente primeiro. `400 invalid_cursor`. */
  platformFees(input?: { readonly cursor?: string; readonly limit?: number }): Promise<Result<PlatformFeeListResult>>;
  /** Fecha a versão vigente e cria a nova. `400 invalid_body` · `403 forbidden` · `409 idempotency_key_reused`. */
  publish(input: PlatformFeeDraft, idempotencyKey: string): Promise<Result<PlatformFeeVersion>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta de comissão incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpPlatformFeeAdapter(baseUrl: string): PlatformFeePort {
  const request = createHttpRequester(baseUrl);
  return {
    async platformFees(input = {}) {
      const params = new URLSearchParams();
      if (input.cursor !== undefined) params.set('cursor', input.cursor);
      if (input.limit !== undefined) params.set('limit', String(input.limit));
      const query = params.toString();
      const result = await request<unknown>({ path: `/v1/admin/settings/platform-fees${query ? `?${query}` : ''}` });
      return finish(result, parsePlatformFeeListResponse);
    },
    async publish(input, idempotencyKey) {
      const result = await request<unknown>({
        path: '/v1/admin/settings/platform-fees',
        method: 'POST',
        body: { note: input.note, rates: input.rates, stepUp: input.stepUp },
        idempotencyKey,
      });
      return finish(result, parsePlatformFeeVersion);
    },
  };
}

export interface MockPlatformFeeOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const VALIDATION_STEP_UP: ApiError = { kind: 'validation', fields: { stepUp: 'Exigido.' } };
const INVALID_BODY: ApiError = { kind: 'validation', fields: { rates: 'Dados inválidos.' } };
const CATEGORY_SLUG_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
const MAX_CATEGORIES = 40;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isValidRates(value: unknown): value is PlatformFeeRates {
  if (typeof value !== 'object' || value === null) return false;
  const rates = value as Record<string, unknown>;
  return (
    typeof rates['categorySlug'] === 'string' &&
    CATEGORY_SLUG_PATTERN.test(rates['categorySlug']) &&
    isNonNegativeInteger(rates['commissionBp']) &&
    (rates['commissionBp'] as number) <= COMMISSION_BP_MAX &&
    isNonNegativeInteger(rates['cancellationFeeCents']) &&
    (rates['cancellationFeeCents'] as number) <= CANCELLATION_FEE_CENTS_MAX
  );
}

/** Ao menos uma categoria, sem slug repetido, até 40 categorias, e nota até 500 caracteres. */
function isValidDraft(draft: unknown): draft is Pick<PlatformFeeDraft, 'note' | 'rates'> {
  if (typeof draft !== 'object' || draft === null) return false;
  const value = draft as Record<string, unknown>;
  const rates = value['rates'];
  const note = value['note'];
  if (!Array.isArray(rates) || rates.length === 0 || rates.length > MAX_CATEGORIES) return false;
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) return false;
  if (!rates.every(isValidRates)) return false;
  return new Set((rates as PlatformFeeRates[]).map((r) => r.categorySlug)).size === rates.length;
}

/**
 * Mock explícito (nunca fallback silencioso), e NASCE VAZIO: a faixa 20-25% e a taxa de cancelamento
 * ainda não foram decididas pelo dono (`docs/decisoes-do-dono.md`) — diferente da tarifa, sem semente.
 * Versão nunca editada: publicar fecha a vigente e cria a próxima. Idempotência por fingerprint, mesmo
 * padrão de `fare.ts`.
 */
export function createMockPlatformFeeAdapter(options: MockPlatformFeeOptions): PlatformFeePort {
  const now = options.now ?? (() => Date.now());
  let counter = 0;
  const versions: PlatformFeeVersion[] = [];
  const idempotency = new Map<string, { readonly fingerprint: string; readonly result: Result<PlatformFeeVersion> }>();

  function denied(): boolean {
    return !PLATFORM_FEE_ROLES.includes((options.role() ?? 'suporte') as AdminRole);
  }

  return {
    async platformFees(input = {}) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const limit = input.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return { ok: false, error: { kind: 'validation', fields: { limit: 'Inválido.' } } };
      const newestFirst = [...versions].reverse();
      let start = 0;
      if (input.cursor !== undefined) {
        const at = newestFirst.findIndex((v) => v.feeVersionId === input.cursor);
        if (at === -1) return { ok: false, error: { kind: 'validation', fields: { cursor: 'Cursor inválido.' } } };
        start = at + 1;
      }
      const items = newestFirst.slice(start, start + limit);
      const nextCursor = start + limit < newestFirst.length ? items[items.length - 1]?.feeVersionId ?? null : null;
      return { ok: true, data: { items, nextCursor }, origin: 'mock' };
    },

    async publish(input, idempotencyKey) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      if (!idempotencyKey) return { ok: false, error: { kind: 'unknown', message: 'Informe o cabeçalho Idempotency-Key.' } };
      if (!input.stepUp?.password || !input.stepUp?.code) return { ok: false, error: VALIDATION_STEP_UP };
      if (!isValidDraft(input)) return { ok: false, error: INVALID_BODY };

      const fingerprint = JSON.stringify({ note: input.note, rates: input.rates });
      const cached = idempotency.get(idempotencyKey);
      if (cached) return cached.fingerprint === fingerprint ? cached.result : { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } };

      const nowMs = now();
      const nowIso = new Date(nowMs).toISOString();
      const current = versions[versions.length - 1];
      if (current && current.validTo === undefined) versions[versions.length - 1] = { ...current, validTo: nowIso };
      const created: PlatformFeeVersion = {
        feeVersionId: `platform-fee-mock-${++counter}`,
        validFrom: nowIso,
        ...(input.note !== undefined ? { note: input.note } : {}),
        rates: input.rates.map((r) => ({ ...r })),
      };
      versions.push(created);
      const result: Result<PlatformFeeVersion> = { ok: true, data: created, origin: 'mock' };
      idempotency.set(idempotencyKey, { fingerprint, result });
      return result;
    },
  };
}
