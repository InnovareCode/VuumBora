/**
 * Adaptador `http` de `PlatformFeeAdminPort` (F4): `GET/POST /v1/admin/settings/platform-fees`
 * (`apps/api/src/routes/admin-platform-fee-route.ts`). Mesmo transporte de `fare-admin-http-adapter.ts`
 * (`./admin-http`).
 */
import type { CursorPage } from '../index';
import { fieldsOfCatalog } from '../server-error';
import { createAdminHttpRequester, type AdminHttpOptions } from './admin-http';
import { PLATFORM_FEE_ADMIN_ERRORS, type PlatformFeeAdminPort, type PlatformFeeDraft, type PlatformFeeRates, type PlatformFeeVersion } from './types';

export type PlatformFeeAdminHttpOptions = AdminHttpOptions;

const FIELDS = fieldsOfCatalog(PLATFORM_FEE_ADMIN_ERRORS);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function parseRates(value: unknown): PlatformFeeRates | null {
  if (!isRecord(value)) return null;
  const { categorySlug, commissionBp, cancellationFeeCents } = value;
  if (!isText(categorySlug) || !isFiniteNumber(commissionBp) || !isFiniteNumber(cancellationFeeCents)) return null;
  return { categorySlug, commissionBp, cancellationFeeCents };
}

function parseVersion(value: unknown): PlatformFeeVersion | null {
  if (!isRecord(value)) return null;
  const { feeVersionId, validFrom, validTo, note, rates } = value;
  if (!isText(feeVersionId) || !isText(validFrom) || !Array.isArray(rates)) return null;
  const parsedRates = rates.map(parseRates);
  if (parsedRates.some((r) => r === null)) return null;
  return { feeVersionId, validFrom, ...(isText(validTo) ? { validTo } : {}), ...(isText(note) ? { note } : {}), rates: parsedRates as PlatformFeeRates[] };
}

function parsePage(value: unknown): CursorPage<PlatformFeeVersion> | null {
  if (!isRecord(value) || !Array.isArray(value['items'])) return null;
  const items = value['items'].map(parseVersion);
  if (items.some((v) => v === null)) return null;
  const nextCursor = value['nextCursor'];
  return { items: items as PlatformFeeVersion[], ...(isText(nextCursor) ? { nextCursor } : {}) };
}

function draftBody(draft: PlatformFeeDraft): Record<string, unknown> {
  return {
    ...(draft.note !== undefined ? { note: draft.note } : {}),
    rates: draft.rates.map((r) => ({ categorySlug: r.categorySlug, commissionBp: r.commissionBp, cancellationFeeCents: r.cancellationFeeCents })),
    ...(draft.stepUp !== undefined ? { stepUp: draft.stepUp } : {}),
  };
}

export function createHttpPlatformFeeAdmin(options: PlatformFeeAdminHttpOptions): PlatformFeeAdminPort {
  const request = createAdminHttpRequester(options, 'createHttpPlatformFeeAdmin');
  return {
    async feeTables(input = {}) {
      const query = new URLSearchParams();
      if (input.cursor !== undefined) query.set('cursor', input.cursor);
      if (input.limit !== undefined) query.set('limit', String(input.limit));
      const qs = query.toString();
      return request({ method: 'GET', path: `/v1/admin/settings/platform-fees${qs ? `?${qs}` : ''}`, fields: FIELDS, parse: parsePage });
    },
    async createFeeTable(draft, idempotencyKey) {
      return request({
        method: 'POST',
        path: '/v1/admin/settings/platform-fees',
        body: draftBody(draft),
        headers: { 'Idempotency-Key': idempotencyKey },
        fields: FIELDS,
        parse: parseVersion,
      });
    },
  };
}
