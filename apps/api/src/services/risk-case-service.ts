/**
 * Lógica de negócio do caso humano do antifraude — fase A2 (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §A2/§A6). Camadas: rota (`admin-risk-route.ts`, validação de forma) → este serviço (regra + transação) →
 * `risk-case-repository.ts` (SQL).
 *
 * Escopo: listar a fila, o detalhe (sinais + contenções + sujeito resumido) e `resolve`. Abrir caso à mão,
 * assumir e liberar contenção isolada são A3, fora daqui.
 *
 * `resolve` com `blocked`/`suspended` chama `blockPassengerWithClient`/`suspendWithClient` NA MESMA
 * transação (§A6: "chama o mesmo blockPassenger da 0048 na mesma transação") — por isso o risco de
 * `blocked_by`/autor sem admin não existe aqui: o autor é SEMPRE `actor.adminId`, nunca o corpo.
 *
 * PENDÊNCIA CONHECIDA (documentada para quem abrir a A3): `accounts.block_case_id` e
 * `drivers.suspension_case_id` (migração 0051, "fora desta migração, de propósito") ainda não existem —
 * o vínculo caso→bloqueio fica só em `risk_cases.resolution`/`resolved_at`, nunca em `accounts`/`drivers`.
 * A prova AF10 ("resolver como blocked... e caso vinculado") está no plano faseado sob A3, não aqui.
 */
import type { Pool, PoolClient } from 'pg';
import type { ResolveCaseInput, RiskCaseQueueQuery, RiskCaseResolution } from '../domain/risk-case.js';
import { isResolutionApplicable, isRoleAllowedForResolution } from '../domain/risk-case.js';
import { decodeCursor, encodeCursor } from '../domain/pagination.js';
import { isUuid } from '../domain/driver-onboarding.js';
import type { AdminRole } from '../domain/admin.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import * as repo from '../repositories/risk-case-repository.js';
import { blockPassengerWithClient } from './passenger-moderation-service.js';
import { suspendWithClient } from './document-review-service.js';
import type { FastifyBaseLogger } from 'fastify';

export interface RiskActor {
  readonly adminId: string;
  readonly role: AdminRole;
  readonly ipAddress: string | null;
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

// ---------------------------------------------------------------------------------------------------------------------
// Fila (GET /risk/cases)
// ---------------------------------------------------------------------------------------------------------------------

export interface RiskCaseQueueItem {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: repo.RiskCaseRow['subjectKind'];
  readonly status: repo.RiskCaseRow['status'];
  readonly priority: repo.RiskCaseRow['priority'];
  readonly openedAt: string;
  readonly lastSignalAt: string | null;
  readonly signalCount: number;
  readonly resolvedAt: string | null;
  readonly resolution: RiskCaseResolution | null;
}

export type QueueOutcome =
  | { readonly kind: 'ok'; readonly items: readonly RiskCaseQueueItem[]; readonly nextCursor?: string }
  | { readonly kind: 'invalid_cursor' };

function toQueueItem(row: repo.RiskCaseRow): RiskCaseQueueItem {
  return {
    id: row.id, subjectAccountId: row.subjectAccountId, subjectKind: row.subjectKind, status: row.status,
    priority: row.priority, openedAt: row.openedAt, lastSignalAt: row.lastSignalAt, signalCount: row.signalCount,
    resolvedAt: row.resolvedAt, resolution: row.resolution,
  };
}

/** Sem e-mail nem nome na lista (mesmo padrão de `privacy-request-service.ts#listQueue`): só o detalhe mostra. */
export async function listCases(pool: Pool, query: RiskCaseQueueQuery, actor: RiskActor): Promise<QueueOutcome> {
  let after: { openedAt: string; id: string } | null = null;
  if (query.cursor !== null) {
    const decoded = decodeCursor(query.cursor);
    if (!decoded || !isUuid(decoded.id)) return { kind: 'invalid_cursor' };
    after = { openedAt: decoded.createdAt, id: decoded.id };
  }
  const rows = await repo.listCases(pool, {
    status: query.status, priority: query.priority, subjectKind: query.subjectKind, after, limit: query.limit,
  });
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > query.limit && last ? encodeCursor(last.openedAt, last.id) : undefined;
  await insertAuditLog(pool, {
    adminId: actor.adminId, action: 'risk_case.listed', targetType: 'risk_case', targetId: null,
    after: { status: query.status, priority: query.priority, subjectKind: query.subjectKind, count: page.length, paged: query.cursor !== null },
    ipAddress: actor.ipAddress,
  });
  return { kind: 'ok', items: page.map(toQueueItem), ...(nextCursor !== undefined ? { nextCursor } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Detalhe (GET /risk/cases/:id)
// ---------------------------------------------------------------------------------------------------------------------

export interface RiskCaseSubject {
  readonly id: string;
  readonly publicId: string;
  readonly accountType: 'passenger' | 'driver';
  readonly status: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly blockedAt: string | null;
  readonly driverStatus: string | null;
  readonly suspendedAt: string | null;
}

export interface RiskCaseSignal {
  readonly id: string;
  readonly ruleCode: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly observedValue: number;
  readonly thresholdApplied: number;
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface RiskCaseHold {
  readonly id: string;
  readonly kind: string;
  readonly ruleCode: string;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly releasedAt: string | null;
  readonly releaseReason: string | null;
}

export interface RiskCaseDetail {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: repo.RiskCaseRow['subjectKind'];
  readonly status: repo.RiskCaseRow['status'];
  readonly priority: repo.RiskCaseRow['priority'];
  readonly openedAt: string;
  readonly openedBy: string | null;
  readonly assignedTo: string | null;
  readonly lastSignalAt: string | null;
  readonly signalCount: number;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolution: RiskCaseResolution | null;
  readonly resolutionNote: string | null;
  readonly version: number;
  readonly subject: RiskCaseSubject | null;
  readonly signals: readonly RiskCaseSignal[];
  readonly holds: readonly RiskCaseHold[];
}

/** `null` = 404. Cada chamada é uma visualização auditada (`risk_case.viewed`), sem cache (dado pessoal do sujeito). */
export async function getCaseDetail(pool: Pool, id: string, actor: RiskActor): Promise<RiskCaseDetail | null> {
  const row = await repo.findCaseById(pool, id);
  if (!row) return null;
  await insertAuditLog(pool, { adminId: actor.adminId, action: 'risk_case.viewed', targetType: 'risk_case', targetId: id, ipAddress: actor.ipAddress });
  const [subjectRow, signals, holds] = await Promise.all([
    repo.findSubjectSummary(pool, row.subjectAccountId),
    repo.listSignalsForCase(pool, id),
    repo.listHoldsForCase(pool, id),
  ]);
  return {
    id: row.id, subjectAccountId: row.subjectAccountId, subjectKind: row.subjectKind, status: row.status,
    priority: row.priority, openedAt: row.openedAt, openedBy: row.openedBy, assignedTo: row.assignedTo,
    lastSignalAt: row.lastSignalAt, signalCount: row.signalCount, resolvedAt: row.resolvedAt, resolvedBy: row.resolvedBy,
    resolution: row.resolution, resolutionNote: row.resolutionNote, version: row.version,
    subject: subjectRow ? {
      id: subjectRow.id, publicId: subjectRow.publicId, accountType: subjectRow.accountType, status: subjectRow.status,
      email: subjectRow.email, fullName: subjectRow.fullName, phone: subjectRow.phone, blockedAt: subjectRow.blockedAt,
      driverStatus: subjectRow.driverStatus, suspendedAt: subjectRow.suspendedAt,
    } : null,
    signals: signals.map((signal) => ({
      id: signal.id, ruleCode: signal.ruleCode, windowStart: signal.windowStart, windowEnd: signal.windowEnd,
      observedValue: signal.observedValue, thresholdApplied: signal.thresholdApplied, evidence: signal.evidence,
      createdAt: signal.createdAt,
    })),
    holds: holds.map((hold) => ({
      id: hold.id, kind: hold.kind, ruleCode: hold.ruleCode, startsAt: hold.startsAt, expiresAt: hold.expiresAt,
      releasedAt: hold.releasedAt, releaseReason: hold.releaseReason,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Resolver (POST /risk/cases/:id/resolve)
// ---------------------------------------------------------------------------------------------------------------------

export type ResolveOutcome =
  | { readonly kind: 'ok'; readonly case: { readonly id: string; readonly status: 'resolved'; readonly resolution: RiskCaseResolution; readonly resolvedAt: string; readonly version: number } }
  | { readonly kind: 'not_found' | 'own_registration' | 'case_already_resolved' | 'case_conflict' | 'resolution_not_applicable' | 'driver_suspend_role_required' | 'idempotency_key_reused' };

/**
 * Achado do Órion: a rota EXIGE `Idempotency-Key`, mas até aqui nunca comparava contra o pedido anterior
 * — repetir a MESMA chave devolvia `case_already_resolved` em vez da resposta original (ao contrário do
 * padrão real do projeto, `document-review-service.ts#approve/reject`). Mesma chave + mesmo pedido
 * (resolução e nota idênticas) = replay, devolve a resposta de quando resolveu de fato; mesma chave com
 * outro conteúdo = `idempotency_key_reused`; chave diferente = o conflito de sempre, `case_already_resolved`.
 */
function replayOrConflict(row: repo.RiskCaseRow, last: { readonly idempotencyKey: string | null } | null, key: string, input: ResolveCaseInput): ResolveOutcome {
  if (last && last.idempotencyKey === key) {
    if (row.resolution !== input.resolution || row.resolutionNote !== input.note) return { kind: 'idempotency_key_reused' };
    return { kind: 'ok', case: { id: row.id, status: 'resolved', resolution: row.resolution!, resolvedAt: row.resolvedAt!, version: row.version } };
  }
  return { kind: 'case_already_resolved' };
}

/**
 * Ordem: 404 → já resolvido (replay pela `Idempotency-Key`, ou 409 `case_already_resolved`/
 * `idempotency_key_reused`) → versão não bate (409 `case_conflict`) → resolução incompatível com o tipo
 * de sujeito (409 `resolution_not_applicable`) → papel do admin não alcança `suspended` (403
 * `driver_suspend_role_required` — o gatilho `drivers_suspender_role` do banco recusaria do mesmo jeito;
 * checar aqui dá um erro limpo em vez de 503) → efeito (block/suspend, que pode devolver 403
 * `own_registration`) → grava o caso resolvido → libera contenções vigentes (§A6: "toda resolução libera
 * as contenções vigentes do caso") → audita.
 */
export async function resolveCase(pool: Pool, caseId: string, input: ResolveCaseInput, actor: RiskActor, log: FastifyBaseLogger, idempotencyKey: string): Promise<ResolveOutcome> {
  return attempt<ResolveOutcome>(pool, async (client) => {
    const row = await repo.lockCaseById(client, caseId);
    if (!row) throw new Abort<ResolveOutcome>({ kind: 'not_found' });
    if (row.status === 'resolved') {
      const last = await repo.lastResolveAudit(client, caseId);
      throw new Abort<ResolveOutcome>(replayOrConflict(row, last, idempotencyKey, input));
    }
    if (row.version !== input.expectedVersion) throw new Abort<ResolveOutcome>({ kind: 'case_conflict' });
    if (!isResolutionApplicable(input.resolution, row.subjectKind)) throw new Abort<ResolveOutcome>({ kind: 'resolution_not_applicable' });
    if (!isRoleAllowedForResolution(input.resolution, actor.role)) throw new Abort<ResolveOutcome>({ kind: 'driver_suspend_role_required' });

    if (input.resolution === 'blocked') {
      const outcome = await blockPassengerWithClient(client, row.subjectAccountId, input.note, actor, `risk-case:${caseId}`, log);
      if (outcome.kind === 'own_registration') throw new Abort<ResolveOutcome>({ kind: 'own_registration' });
      // `not_found` só ocorre se a conta sumiu entre a abertura do caso e o resolve (ex.: exclusão LGPD
      // concluída nesse intervalo) — a conta não existe mais para bloquear, mas o caso ainda pode ser
      // encerrado; log avisa em vez de travar o admin numa resolução impossível.
      if (outcome.kind === 'not_found') log.warn({ event: 'risk_case_resolve_subject_vanished', caseId, subjectAccountId: row.subjectAccountId, resolution: 'blocked' });
    } else if (input.resolution === 'suspended') {
      const outcome = await suspendWithClient(client, row.subjectAccountId, input.note, actor, `risk-case:${caseId}`);
      if (outcome.kind === 'own_registration') throw new Abort<ResolveOutcome>({ kind: 'own_registration' });
      if (outcome.kind === 'not_found') log.warn({ event: 'risk_case_resolve_subject_vanished', caseId, subjectAccountId: row.subjectAccountId, resolution: 'suspended' });
    }

    const resolved = await repo.resolveCase(client, caseId, { resolvedBy: actor.adminId, resolution: input.resolution, resolutionNote: input.note });
    const releasedHolds = await repo.releaseActiveHoldsForCase(client, caseId, actor.adminId, 'cleared');
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'risk_case.resolved', targetType: 'risk_case', targetId: caseId,
      before: { status: row.status, version: row.version },
      after: { status: 'resolved', resolution: input.resolution, version: resolved.version, releasedHolds, idempotencyKey },
      ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', case: { id: resolved.id, status: 'resolved', resolution: input.resolution, resolvedAt: resolved.resolvedAt!, version: resolved.version } };
  });
}
