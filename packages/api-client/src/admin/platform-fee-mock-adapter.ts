/**
 * Adaptador `mock` da comissão e taxa de cancelamento no painel (F4). Mesmo molde de
 * `fare-admin-mock-adapter.ts`: só o papel `dono` passa; versão nunca é editada (`createFeeTable` cria
 * outra e fecha a vigente); idempotência por `idempotencyKey` (mesmo corpo = mesma versão, corpo diferente
 * = `409 idempotency_key_reused`).
 *
 * `createFeeTable` EXIGE `stepUp` (o campo já é documentado como obrigatório em `PlatformFeeDraft`,
 * `./types.ts`) — publicar comissão é dinheiro, mesma régua da tarifa. Um mock que aceitasse publicação
 * sem step-up mascararia, num teste futuro, um formulário que esqueceu de coletar a reautenticação
 * (achado do Órion, 04/12).
 */
import type { CursorPage, Result } from '../index';
import { catalogError, NETWORK_FAILURE } from '../server-error';
import { failWith, succeed } from '../trip/result';
import { createIdempotencyCache, fingerprint } from '../trip/idempotency';
import {
  PLATFORM_FEE_ADMIN_ERRORS,
  canManagePlatformFees,
  type AdminRole,
  type PlatformFeeAdminErrorCode,
  type PlatformFeeAdminPort,
  type PlatformFeeDraft,
  type PlatformFeeRates,
  type PlatformFeeVersion,
} from './types';

export interface MockPlatformFeeOptions {
  /** Papel deste admin. Obrigatório: não há papel padrão. */
  readonly role: AdminRole;
  readonly clock?: () => number;
  readonly nextId?: () => string;
  /** Versões iniciais, mais antiga primeiro. Padrão: nenhuma (cidade sem comissão configurada). */
  readonly versions?: readonly PlatformFeeVersion[];
}

export interface MockPlatformFeeControl {
  failNext(code: PlatformFeeAdminErrorCode | 'network'): void;
  setRole(role: AdminRole): void;
}

export interface MockPlatformFee {
  readonly port: PlatformFeeAdminPort;
  readonly control: MockPlatformFeeControl;
}

const SLUG_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function isObjectBody(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isValidRates(value: unknown): value is PlatformFeeRates {
  if (!isObjectBody(value)) return false;
  const rates = value as Record<string, unknown>;
  return typeof rates['categorySlug'] === 'string' && SLUG_PATTERN.test(rates['categorySlug']) && isNonNegativeInteger(rates['commissionBp']) && isNonNegativeInteger(rates['cancellationFeeCents']);
}

function isValidDraft(draft: unknown): draft is PlatformFeeDraft {
  if (!isObjectBody(draft)) return false;
  const value = draft as Record<string, unknown>;
  const rates = value['rates'];
  const note = value['note'];
  if (!Array.isArray(rates) || rates.length === 0) return false;
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) return false;
  if (!rates.every(isValidRates)) return false;
  return new Set(rates.map((r: PlatformFeeRates) => r.categorySlug)).size === rates.length;
}

export function createMockPlatformFee(options: MockPlatformFeeOptions): MockPlatformFee {
  const clock = options.clock ?? Date.now;
  let counter = 0;
  const nextId = options.nextId ?? (() => `platform-fee-mock-${++counter}`);
  let role = options.role;
  let forcedFailure: PlatformFeeAdminErrorCode | 'network' | undefined;
  const versions: PlatformFeeVersion[] = [...(options.versions ?? [])];
  const createCache = createIdempotencyCache<Result<PlatformFeeVersion>>();

  const fail = (code: PlatformFeeAdminErrorCode) => failWith(catalogError(PLATFORM_FEE_ADMIN_ERRORS, code));

  function guard(): { readonly ok: false; readonly error: ReturnType<typeof catalogError> } | undefined {
    const forced = forcedFailure;
    forcedFailure = undefined;
    if (forced === 'network') return failWith(NETWORK_FAILURE);
    if (forced !== undefined) return fail(forced);
    if (!canManagePlatformFees(role)) return fail('forbidden');
    return undefined;
  }

  async function feeTables(input: { readonly cursor?: string; readonly limit?: number } = {}): Promise<Result<CursorPage<PlatformFeeVersion>>> {
    const blocked = guard();
    if (blocked) return blocked;
    const limit = input.limit ?? DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return fail('invalid_body');
    const newestFirst = [...versions].reverse();
    let start = 0;
    if (input.cursor !== undefined) {
      const at = newestFirst.findIndex((version) => version.feeVersionId === input.cursor);
      if (at === -1) return fail('invalid_cursor');
      start = at + 1;
    }
    const items = newestFirst.slice(start, start + limit);
    const last = items[items.length - 1];
    return succeed({ items, ...(start + limit < newestFirst.length && last ? { nextCursor: last.feeVersionId } : {}) });
  }

  async function createFeeTable(draft: PlatformFeeDraft, idempotencyKey: string): Promise<Result<PlatformFeeVersion>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0 || idempotencyKey.length > 200) return fail('invalid_body');
    if (!draft.stepUp?.password || !draft.stepUp?.code) return fail('invalid_body');
    if (!isValidDraft(draft)) return fail('invalid_body');
    const print = fingerprint(draft);
    const cached = createCache.get(idempotencyKey);
    if (cached) return cached.fingerprint === print ? cached.result : fail('idempotency_key_reused');

    const now = new Date(clock()).toISOString();
    const current = versions[versions.length - 1];
    if (current && current.validTo === undefined) versions[versions.length - 1] = { ...current, validTo: now };
    const created: PlatformFeeVersion = {
      feeVersionId: nextId(),
      validFrom: now,
      ...(draft.note !== undefined ? { note: draft.note } : {}),
      rates: draft.rates.map((rate) => ({ ...rate })),
    };
    versions.push(created);
    const result = succeed(created);
    createCache.set(idempotencyKey, print, result);
    return result;
  }

  return {
    port: { feeTables, createFeeTable },
    control: {
      failNext(code) {
        forcedFailure = code;
      },
      setRole(next) {
        role = next;
      },
    },
  };
}
