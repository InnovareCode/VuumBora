/**
 * Regra de negócio da comissão e taxa de cancelamento versionadas do painel (F4; contrato
 * `PlatformFeeAdminPort`, acréscimo ao K0). Mesmo molde de `admin-fare-service.ts`: step-up sempre (§3.2,
 * dinheiro), idempotência contra o índice único da 0044, auditoria `platform_fee_version.published`.
 *
 * Diferença da tarifa: sem `isTest` e sem a regra "cobre toda categoria ligada" (o gatilho da 0044 só exige
 * "ao menos uma categoria com valor" — já garantido pelo zod, `min(1)`); por isso não há pré-checagem extra.
 */
import type { Pool, PoolClient } from 'pg';
import type { AdminUser } from '../domain/admin.js';
import type { PlatformFeeDraftInput, StepUpInput } from '../domain/admin-platform-fee.js';
import { GEO_CITY_CODE } from './geo-service.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import * as repo from '../repositories/platform-fee-admin-repository.js';
import type { DecodedCursor, PlatformFeeRates, PlatformFeeVersion } from '../repositories/platform-fee-admin-repository.js';
import type { SettingsContext, StepUpFailure } from './admin-operations-settings-service.js';
import { verifyStepUp, type StepUpOutcome } from './admin-two-factor-service.js';

export type { SettingsContext, StepUpFailure };

function runStepUp(pool: Pool, admin: AdminUser, stepUp: StepUpInput, context: SettingsContext, purpose: string): Promise<StepUpOutcome> {
  if (!context.twoFactor) return Promise.resolve({ kind: 'two_factor_unavailable' });
  return verifyStepUp(pool, admin, stepUp, { ipAddress: context.ipAddress }, context.twoFactor, purpose);
}

interface PgError {
  code?: string;
  constraint?: string;
}
function pgError(err: unknown): PgError {
  return typeof err === 'object' && err !== null ? (err as PgError) : {};
}

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

class Abort<T> {
  constructor(readonly result: T) {}
}

async function attempt<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  try {
    return await inTransaction(pool, work);
  } catch (err) {
    if (err instanceof Abort) return err.result as T;
    throw err;
  }
}

// =====================================================================================================================
// GET /settings/platform-fees — mais recente primeiro.
// =====================================================================================================================

export type PlatformFeeTablesOutcome =
  | { readonly kind: 'ok'; readonly items: readonly PlatformFeeVersion[]; readonly nextCursor?: string }
  | { readonly kind: 'invalid_cursor' };

export async function platformFeeTables(pool: Pool, cursorRaw: string | null, limit: number): Promise<PlatformFeeTablesOutcome> {
  let cursor: DecodedCursor | null = null;
  if (cursorRaw !== null) {
    const decoded = repo.decodeCursor(cursorRaw);
    if (!decoded) return { kind: 'invalid_cursor' };
    cursor = decoded;
  }
  const page = await repo.listPublishedVersions(pool, GEO_CITY_CODE, cursor, limit);
  return { kind: 'ok', items: page.items, ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {}) };
}

// =====================================================================================================================
// POST /settings/platform-fees — cria e publica numa transação (step-up sempre; §3.2).
// =====================================================================================================================

export type CreatePlatformFeeTableOutcome =
  | { readonly kind: 'ok'; readonly view: PlatformFeeVersion }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'idempotency_key_reused' };

function sameRates(a: readonly PlatformFeeRates[], b: readonly PlatformFeeRates[]): boolean {
  if (a.length !== b.length) return false;
  const bySlug = new Map(b.map((rate) => [rate.categorySlug, rate]));
  return a.every((rate) => {
    const other = bySlug.get(rate.categorySlug);
    return !!other && other.commissionBp === rate.commissionBp && other.cancellationFeeCents === rate.cancellationFeeCents;
  });
}

function draftMatchesExisting(draft: PlatformFeeDraftInput, existing: PlatformFeeVersion): boolean {
  return (existing.note ?? null) === (draft.note ?? null) && sameRates(existing.rates, draft.rates);
}

export async function createPlatformFeeTable(
  pool: Pool,
  admin: AdminUser,
  input: PlatformFeeDraftInput,
  idempotencyKey: string,
  context: SettingsContext,
): Promise<CreatePlatformFeeTableOutcome> {
  const gate = await runStepUp(pool, admin, input.stepUp, context, 'platform_fee_version.publish');
  if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };

  return attempt(pool, async (client) => {
    const existing = await repo.findByIdempotencyKey(client, admin.id, idempotencyKey);
    if (existing) {
      if (!draftMatchesExisting(input, existing)) throw new Abort<CreatePlatformFeeTableOutcome>({ kind: 'idempotency_key_reused' });
      return { kind: 'ok', view: existing };
    }

    try {
      const view = await repo.createAndPublishDraft(client, {
        cityCode: GEO_CITY_CODE,
        note: input.note ?? null,
        createdBy: admin.id,
        idempotencyKey,
        rates: input.rates,
      });
      await insertAuditLog(client, {
        adminId: admin.id,
        action: 'platform_fee_version.published',
        targetType: 'platform_fee_version',
        targetId: view.feeVersionId,
        before: null,
        after: view,
        ipAddress: context.ipAddress,
      });
      return { kind: 'ok', view };
    } catch (err) {
      if (pgError(err).code === '23505' && pgError(err).constraint === 'platform_fee_versions_idempotency_key') {
        const replay = await repo.findByIdempotencyKey(client, admin.id, idempotencyKey);
        if (replay && draftMatchesExisting(input, replay)) return { kind: 'ok', view: replay };
        return { kind: 'idempotency_key_reused' };
      }
      throw err;
    }
  });
}
