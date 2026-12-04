/**
 * Regra de negócio da tarifa versionada do painel (F4 de `docs/arquitetura-configuracao-painel.md` §3;
 * contrato `FareAdminPort` em `packages/api-client/src/admin/types.ts`, fatia K0, cuja rota faltava — ver o
 * comentário "G7" do próprio documento). Mesmo molde de `admin-payment-settings-service.ts`: a rota só
 * traduz HTTP; aqui vive step-up, idempotência (replay contra o índice único da 0026), auditoria e a
 * tradução das regras de publicação do gatilho (pré-checadas para dar o motivo certo ao dono).
 *
 * `simulate()` é PURA (sem banco): usa `computeFare`/`splitFare` (`@vuumbora/domain`), as MESMAS contas da
 * cotação real — nunca grava nada e nunca exige step-up (§3.2: só `POST /fare-tables` publica preço).
 */
import type { Pool, PoolClient } from 'pg';
import { computeFare, splitFare } from '@vuumbora/domain';
import type { AdminUser } from '../domain/admin.js';
import type { FareSimulationInputParsed, FareTableDraftInput, StepUpInput } from '../domain/admin-fare.js';
import { GEO_CITY_CODE } from './geo-service.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import * as repo from '../repositories/fare-admin-repository.js';
import type { CategoryFareRates, DecodedCursor, FareTableVersion } from '../repositories/fare-admin-repository.js';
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

/** Sai da transação sem gravar nada, levando o resultado (ex.: um 409 decidido no meio). */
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
// GET /fare-tables — mais recente primeiro.
// =====================================================================================================================

export type FareTablesOutcome = { readonly kind: 'ok'; readonly items: readonly FareTableVersion[]; readonly nextCursor?: string } | { readonly kind: 'invalid_cursor' };

export async function fareTables(pool: Pool, cursorRaw: string | null, limit: number): Promise<FareTablesOutcome> {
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
// POST /fare-tables — cria e publica numa transação (step-up sempre; §3.2).
// =====================================================================================================================

export type CreateFareTableOutcome =
  | { readonly kind: 'ok'; readonly view: FareTableVersion }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'missing_enabled_category'; readonly categories: readonly string[] }
  | { readonly kind: 'test_after_real' }
  | { readonly kind: 'idempotency_key_reused' };

function sameCategories(a: readonly CategoryFareRates[], b: readonly CategoryFareRates[]): boolean {
  if (a.length !== b.length) return false;
  const bySlug = new Map(b.map((rate) => [rate.categorySlug, rate]));
  return a.every((rate) => {
    const other = bySlug.get(rate.categorySlug);
    return !!other && other.baseCents === rate.baseCents && other.perKmCents === rate.perKmCents && other.perMinuteCents === rate.perMinuteCents && other.minimumFareCents === rate.minimumFareCents;
  });
}

function draftMatchesExisting(draft: FareTableDraftInput, existing: FareTableVersion): boolean {
  return existing.isTest === draft.isTest && (existing.note ?? null) === (draft.note ?? null) && sameCategories(existing.categories, draft.categories);
}

export async function createFareTable(pool: Pool, admin: AdminUser, input: FareTableDraftInput, idempotencyKey: string, context: SettingsContext): Promise<CreateFareTableOutcome> {
  const gate = await runStepUp(pool, admin, input.stepUp, context, 'fare_rule_version.publish');
  if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };

  return attempt(pool, async (client) => {
    // Replay: a MESMA chave do MESMO dono já criou uma versão (índice único da 0026) — relê, não recria.
    const existing = await repo.findByIdempotencyKey(client, admin.id, idempotencyKey);
    if (existing) {
      if (!draftMatchesExisting(input, existing)) throw new Abort<CreateFareTableOutcome>({ kind: 'idempotency_key_reused' });
      return { kind: 'ok', view: existing };
    }

    // Pré-checagem das regras de publicação do gatilho (23514): dá o motivo certo ao dono, em vez de um 503 genérico.
    const slugs = input.categories.map((c) => c.categorySlug);
    const missing = await repo.findEnabledCategoriesMissing(client, slugs);
    if (missing.length > 0) throw new Abort<CreateFareTableOutcome>({ kind: 'missing_enabled_category', categories: missing });
    if (input.isTest && (await repo.cityHasRealVersion(client, GEO_CITY_CODE))) {
      throw new Abort<CreateFareTableOutcome>({ kind: 'test_after_real' });
    }

    try {
      const view = await repo.createAndPublishDraft(client, {
        cityCode: GEO_CITY_CODE,
        isTest: input.isTest,
        note: input.note ?? null,
        createdBy: admin.id,
        idempotencyKey,
        categories: input.categories,
      });
      await insertAuditLog(client, {
        adminId: admin.id,
        action: 'fare_rule_version.published',
        targetType: 'fare_rule_version',
        targetId: view.fareVersionId,
        before: null,
        after: view,
        ipAddress: context.ipAddress,
      });
      return { kind: 'ok', view };
    } catch (err) {
      // Corrida com outra publicação entre a pré-checagem e o INSERT: índice único bateu primeiro (replay de novo).
      if (pgError(err).code === '23505' && pgError(err).constraint === 'fare_rule_versions_idempotency_key') {
        const replay = await repo.findByIdempotencyKey(client, admin.id, idempotencyKey);
        if (replay && draftMatchesExisting(input, replay)) return { kind: 'ok', view: replay };
        return { kind: 'idempotency_key_reused' };
      }
      throw err;
    }
  });
}

// =====================================================================================================================
// POST /fare-tables/simulate — pura, sem banco, sem step-up.
// =====================================================================================================================

export interface FareSimulationRow {
  readonly routeIndex: number;
  readonly categorySlug: string;
  readonly passengerPriceCents: number;
  readonly driverEarningsCents: { readonly fee20: number; readonly fee25: number };
}

/** Mesma taxa fixa de 20%/25% do simulador do dono (`fare-admin-mock-adapter.ts`) — não lê `platform_fee_rates` (G8 é outra decisão). */
export function simulate(input: FareSimulationInputParsed): { readonly rows: readonly FareSimulationRow[] } {
  const rows: FareSimulationRow[] = [];
  input.routes.forEach((route, routeIndex) => {
    for (const rates of input.versionDraft.categories) {
      const total = computeFare(rates, { distanceM: Math.round(route.distanceM), durationS: Math.round(route.durationS) }).totalCents;
      rows.push({
        routeIndex,
        categorySlug: rates.categorySlug,
        passengerPriceCents: total,
        driverEarningsCents: { fee20: splitFare(total, 20).driverPayoutCents, fee25: splitFare(total, 25).driverPayoutCents },
      });
    }
  });
  return { rows };
}
