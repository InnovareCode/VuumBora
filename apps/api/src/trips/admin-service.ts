/**
 * Operação ao vivo da corrida (M5, fatia C4 — `docs/plano-m5.md` §9/§10, N18). Leitura (lista de ativas,
 * detalhe com linha do tempo) e a saída administrativa de uma corrida travada em `in_progress` (N18: só
 * `admin`/`system`, nunca passageiro/motorista). Toda escrita grava `admin_audit_log` (mesmo padrão de
 * `services/admin-driver-application-service.ts`).
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import { cancelTrip as decideCancel } from '@vuumbora/domain';
import { decodeCursor, encodeCursor } from '../domain/pagination.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import { findTripRating, listSafetyAlertsForAdmin } from './relation-repository.js';
import { applyTripTransition, getTripById, insertTripEvent, listActiveTripsForAdmin, listTripEvents, lockTripById } from './repository.js';
import { mapTripRow, type TripRecord, type TripStatus } from './types.js';

export interface AdminTripServiceDeps {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

export interface AdminAuditContext {
  readonly adminId: string;
  readonly ipAddress: string | null;
}

export interface AdminTripSummaryDto {
  readonly tripId: string;
  readonly status: TripStatus;
  readonly passengerId: string;
  readonly driverId: string | null;
  readonly categoryId: string;
  readonly requestedAt: string;
}

function toSummary(trip: TripRecord): AdminTripSummaryDto {
  return { tripId: trip.id, status: trip.status, passengerId: trip.passengerId, driverId: trip.driverId, categoryId: trip.categorySlug, requestedAt: trip.requestedAt.toISOString() };
}

const ADMIN_ACTIVE_LIST_LIMIT = 200;

/** `GET /v1/admin/trips?status=active`: as corridas NÃO terminais agora. Sem paginação (lista operacional, teto fixo — nunca "todas de uma vez"). */
export async function listActiveTrips(deps: AdminTripServiceDeps, audit: AdminAuditContext): Promise<readonly AdminTripSummaryDto[]> {
  const rows = await listActiveTripsForAdmin(deps.pool, ADMIN_ACTIVE_LIST_LIMIT);
  const items = rows.map((row) => toSummary(mapTripRow(row)));
  await insertAuditLog(deps.pool, { adminId: audit.adminId, action: 'trip.listed_active', targetType: 'trip', targetId: null, after: { resultCount: items.length }, ipAddress: audit.ipAddress });
  return items;
}

export interface AdminTripEventDto {
  readonly fromStatus: TripStatus | null;
  readonly toStatus: TripStatus;
  readonly actorType: 'passenger' | 'driver' | 'system' | 'admin';
  readonly actorId: string | null;
  readonly reason: string | null;
  readonly createdAt: string;
}

export interface AdminTripDetailDto extends AdminTripSummaryDto {
  readonly origin: { readonly label: string; readonly address: string };
  readonly destination: { readonly label: string; readonly address: string };
  readonly events: readonly AdminTripEventDto[];
  /** Nota e comentário do passageiro. Só a central lê o comentário; o motorista vê apenas a própria média. */
  readonly rating: { readonly stars: number; readonly comment: string | null } | null;
}

export type AdminTripDetailOutcome = { readonly kind: 'ok'; readonly trip: AdminTripDetailDto } | { readonly kind: 'not_found' };

export async function getTripForAdmin(deps: AdminTripServiceDeps, tripId: string, audit: AdminAuditContext): Promise<AdminTripDetailOutcome> {
  const trip = await getTripById(deps.pool, tripId);
  if (!trip) return { kind: 'not_found' };
  const eventRows = await listTripEvents(deps.pool, tripId);
  const events: AdminTripEventDto[] = eventRows.map((e) => ({
    fromStatus: e.from_status,
    toStatus: e.to_status,
    actorType: e.actor_type,
    actorId: e.actor_id,
    reason: e.reason,
    createdAt: e.created_at.toISOString(),
  }));
  const rating = await findTripRating(deps.pool, tripId);
  await insertAuditLog(deps.pool, { adminId: audit.adminId, action: 'trip.viewed', targetType: 'trip', targetId: tripId, after: null, ipAddress: audit.ipAddress });
  return {
    kind: 'ok',
    trip: {
      ...toSummary(trip),
      origin: { label: trip.origin.label, address: trip.origin.address },
      destination: { label: trip.destination.label, address: trip.destination.address },
      events,
      rating,
    },
  };
}

export type AdminCancelOutcome =
  | { readonly kind: 'ok'; readonly status: TripStatus }
  | { readonly kind: 'validation'; readonly fields: Readonly<Record<string, string>> }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'invalid_transition' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'unavailable' };

/**
 * `POST /v1/admin/trips/:id/cancel` (N18): a ÚNICA saída de `in_progress` fora de `completed` — sem ela
 * uma corrida travada em andamento bloqueava o passageiro para sempre (`active_trip_exists`). Motivo
 * OBRIGATÓRIO (§2.1: "motivo obrigatório"); a cobrança desse cancelamento é decisão do M6.
 *
 * **Idempotência SEM a tabela `idempotency_keys`:** essa tabela (0027) tem `account_id` com FK para
 * `accounts` — um `admin_users.id` nunca casa ali (23503, medido ao testar: a gravação da idempotência
 * falhava DEPOIS do cancelamento já ter comitado na minha cabeça, e o 23503 virava 503 em vez do 200).
 * Em vez de alargar uma tabela que é da identidade dos APPS, o replay usa o que a 0027 já grava de
 * qualquer jeito: `trip_events.idempotency_key` (append-only, nunca apagado). Trava por
 * `pg_advisory_xact_lock` (mesmo mecanismo de `idempotency.ts`) serializa a MESMA chave; sem
 * comparação de fingerprint do corpo (diferente de `withIdempotency`) — simplificação aceita para a
 * única rota administrativa de corrida que muta estado nesta fatia.
 */
export async function adminCancelTrip(
  deps: AdminTripServiceDeps,
  adminId: string,
  tripId: string,
  reason: string,
  idempotencyKey: string,
  audit: AdminAuditContext,
): Promise<AdminCancelOutcome> {
  if (reason.trim().length < 1 || reason.trim().length > 300) {
    return { kind: 'validation', fields: { reason: 'Informe o motivo (até 300 caracteres).' } };
  }

  const client = await deps.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`admin-trip-cancel:${adminId}:${tripId}:${idempotencyKey}`]);

    const replay = await client.query<{ to_status: TripStatus; reason: string | null }>(
      `SELECT to_status, reason FROM trip_events WHERE trip_id = $1 AND actor_type = 'admin' AND actor_id = $2 AND idempotency_key = $3`,
      [tripId, adminId, idempotencyKey],
    );
    if (replay.rows[0]) {
      await client.query('COMMIT');
      // I-2 (auditoria do Órion): sem esta comparação, a MESMA chave com um MOTIVO diferente devolvia o resultado
      // antigo em silêncio e o motivo novo nunca era gravado — lacuna de integridade numa rota cujo propósito é
      // rastro de auditoria. Mesmo 409 que `withIdempotency` já usa para corpo divergente na mesma chave.
      if (replay.rows[0].reason !== reason) return { kind: 'idempotency_key_reused' };
      return { kind: 'ok', status: replay.rows[0].to_status };
    }

    const trip = await lockTripById(client, tripId);
    if (!trip) {
      await client.query('ROLLBACK');
      return { kind: 'not_found' };
    }

    const decision = decideCancel(trip.status, 'admin');
    if (!decision.ok) {
      await client.query('ROLLBACK');
      return { kind: 'invalid_transition' };
    }

    const updated = await applyTripTransition(client, {
      tripId: trip.id,
      from: [trip.status],
      to: 'cancelled',
      set: { cancelled_at: new Date().toISOString(), cancelled_by: 'admin', cancellation_reason: reason },
    });
    if (!updated) {
      await client.query('ROLLBACK');
      return { kind: 'invalid_transition' };
    }
    await insertTripEvent(client, { tripId: trip.id, fromStatus: trip.status, toStatus: 'cancelled', actorType: 'admin', actorId: adminId, reason, idempotencyKey });
    await client.query('COMMIT');
    await insertAuditLog(deps.pool, { adminId, action: 'trip.admin_cancelled', targetType: 'trip', targetId: tripId, after: { reason }, ipAddress: audit.ipAddress });
    return { kind: 'ok', status: 'cancelled' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    deps.log.error({ event: 'admin_trip_cancel_failed_internal', message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}

// ==================================================================== SOS no painel (§8/C15, quadro ops.sos)

export interface AdminSafetyAlertSummaryDto {
  readonly alertId: string;
  readonly kind: 'sos' | 'driver_mismatch';
  readonly tripId: string;
  readonly raisedByRole: 'passenger' | 'driver';
  readonly raisedById: string;
  readonly point?: { readonly latitude: number; readonly longitude: number };
  readonly createdAt: string;
}

export interface AdminSafetyAlertListInput {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

export type AdminSafetyAlertListOutcome =
  | { readonly kind: 'ok'; readonly items: readonly AdminSafetyAlertSummaryDto[]; readonly nextCursor?: string }
  | { readonly kind: 'validation'; readonly fields: Readonly<Record<string, string>> };

const SAFETY_ALERT_LIST_MAX_LIMIT = 50;
const SAFETY_ALERT_LIST_DEFAULT_LIMIT = 20;

/**
 * `GET /v1/admin/safety-alerts` — a leitura que falta ao quadro `ops.sos` (§8): o alerta já nascia em
 * `trip_safety_alerts` desde `relation-service.ts#raiseSafetyAlert` (C11+C12), mas não existia NENHUMA
 * rota/serviço/tipo para o painel listar — a tela de operação ficava sem a parte de SOS. Mais recente
 * primeiro, por cursor (nunca "todas de uma vez" — a tabela é `append-only`, cresce sem teto).
 */
export async function listSafetyAlertsForAdminPanel(deps: AdminTripServiceDeps, input: AdminSafetyAlertListInput, audit: AdminAuditContext): Promise<AdminSafetyAlertListOutcome> {
  const limit = Math.min(input.limit && input.limit > 0 ? input.limit : SAFETY_ALERT_LIST_DEFAULT_LIMIT, SAFETY_ALERT_LIST_MAX_LIMIT);
  const cursor = input.cursor ? decodeCursor(input.cursor) : null;
  if (input.cursor && !cursor) return { kind: 'validation', fields: { cursor: 'Cursor inválido.' } };

  const page = await listSafetyAlertsForAdmin(deps.pool, { cursor, limit });
  const items: AdminSafetyAlertSummaryDto[] = page.rows.map((row) => ({
    alertId: row.id,
    kind: row.kind,
    tripId: row.trip_id,
    raisedByRole: row.raised_by_role,
    raisedById: row.raised_by_id,
    ...(row.point_lat !== null && row.point_lng !== null ? { point: { latitude: row.point_lat, longitude: row.point_lng } } : {}),
    createdAt: row.created_at.toISOString(),
  }));
  await insertAuditLog(deps.pool, { adminId: audit.adminId, action: 'trip.safety_alerts_listed', targetType: 'trip', targetId: null, after: { resultCount: items.length }, ipAddress: audit.ipAddress });
  const last = page.rows.at(-1);
  return { kind: 'ok', items, ...(page.hasMore && last ? { nextCursor: encodeCursor(last.created_at.toISOString(), last.id) } : {}) };
}
