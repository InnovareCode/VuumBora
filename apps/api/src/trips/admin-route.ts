/**
 * Rotas de OPERAÇÃO da corrida no painel (M5, fatia C4 — `docs/plano-m5.md` §9, N18; SOS — §8/C15):
 *
 *   GET  /v1/admin/trips?status=active     corridas NÃO terminais agora        → AdminTripSummary[]
 *   GET  /v1/admin/trips/:id                detalhe + linha do tempo           → AdminTripDetail
 *   POST /v1/admin/trips/:id/cancel [operacao] saída administrativa de `in_progress` (N18) → { status }
 *   GET  /v1/admin/safety-alerts?cursor&limit  quadro `ops.sos` (§8)            → { items, nextCursor? }
 *
 * Caminhos RELATIVOS ao prefixo `/v1/admin` (aplicado em `app.ts`). Papel: `dono`/`operacao` (mesma
 * matriz das candidaturas de motorista). A MUTAÇÃO (cancelar) exige `requireCsrfToken` DEPOIS do papel —
 * mesma ordem de `admin-driver-application-route.ts`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { adminCancelTrip, getTripForAdmin, listActiveTrips, listSafetyAlertsForAdminPanel, type AdminTripServiceDeps } from './admin-service.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  validation_failed: [400, 'Verifique os campos destacados.'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  not_found: [404, 'Corrida não encontrada.'],
  invalid_transition: [409, 'Esta corrida não pode mais ser cancelada administrativamente.'],
  idempotency_key_reused: [409, 'Esta chave de idempotência já foi usada com outro conteúdo.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type AdminTripErrorCode = keyof typeof ERRORS;

export const ADMIN_TRIP_ROUTE_ERRORS: Readonly<Record<AdminTripErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<AdminTripErrorCode, { readonly status: number; readonly message: string }>;

interface Failure { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly fields?: Readonly<Record<string, string>> } }
interface Success<T> { readonly ok: true; readonly data: T }

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: AdminTripErrorCode, fields?: Readonly<Record<string, string>>): Failure {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false, error: { code, message, ...(fields ? { fields } : {}) } };
}

function ok<T>(reply: FastifyReply, data: T): Success<T> {
  reply.code(200);
  return { ok: true, data };
}

function internalFailure(request: FastifyRequest, reply: FastifyReply, err: unknown, event: string): Failure {
  request.log.error({ event, ...describeErrorForLog(err) });
  reply.code(503);
  return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
}

const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
const idempotencyKeySchema = z.string().trim().min(1).max(200);

function readIdempotencyKey(request: FastifyRequest, reply: FastifyReply): string | null {
  const parsed = idempotencyKeySchema.safeParse(request.headers[IDEMPOTENCY_KEY_HEADER]);
  if (!parsed.success) {
    reply.code(400);
    return null;
  }
  return parsed.data;
}

const idParamSchema = z.object({ id: z.string().uuid() });
const cancelBodySchema = z.object({ reason: z.string().trim().min(1).max(300) });
const listQuerySchema = z.object({ status: z.literal('active').optional() });
const safetyAlertListQuerySchema = z.object({ cursor: z.string().trim().min(1).max(500).optional(), limit: z.coerce.number().int().min(1).max(50).optional() });

export interface AdminTripRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

/** Papel: `dono`/`operacao` — mesma matriz da candidatura de motorista (`docs/decisoes-do-dono.md`). */
const requireTripOpsAccess = requireAdminRole('dono', 'operacao');

export function registerAdminTripRoutes(app: FastifyInstance, setup: AdminTripRouteSetup): void {
  const deps: AdminTripServiceDeps = { pool: setup.pool, log: setup.log };
  const readOnly = { ...adminRouteRateLimit(), preHandler: [requireTripOpsAccess] };
  const mutating = { ...adminRouteRateLimit(), preHandler: [requireTripOpsAccess, requireCsrfToken] };

  app.get('/trips', readOnly, async (request, reply) => {
    const parsed = listQuerySchema.safeParse(request.query);
    if (!parsed.success) return refuse(request, reply, 'admin_trip_list_refused', 'invalid_body');
    try {
      const items = await listActiveTrips(deps, { adminId: request.admin!.id, ipAddress: request.ip });
      return ok(reply, items);
    } catch (err) {
      return internalFailure(request, reply, err, 'admin_trip_list_failed_internal');
    }
  });

  app.get<{ Params: { id: string } }>('/trips/:id', readOnly, async (request, reply) => {
    const params = idParamSchema.safeParse(request.params);
    if (!params.success) return refuse(request, reply, 'admin_trip_detail_refused', 'not_found');
    try {
      const outcome = await getTripForAdmin(deps, params.data.id, { adminId: request.admin!.id, ipAddress: request.ip });
      if (outcome.kind === 'not_found') return refuse(request, reply, 'admin_trip_detail_refused', 'not_found');
      return ok(reply, outcome.trip);
    } catch (err) {
      return internalFailure(request, reply, err, 'admin_trip_detail_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/trips/:id/cancel', mutating, async (request, reply) => {
    const params = idParamSchema.safeParse(request.params);
    if (!params.success) return refuse(request, reply, 'admin_trip_cancel_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'admin_trip_cancel_refused', 'idempotency_key_required');
    const body = cancelBodySchema.safeParse(request.body);
    if (!body.success) return refuse(request, reply, 'admin_trip_cancel_refused', 'validation_failed', { reason: 'Informe o motivo (até 300 caracteres).' });

    try {
      const admin = request.admin!;
      const outcome = await adminCancelTrip(deps, admin.id, params.data.id, body.data.reason, idempotencyKey, { adminId: admin.id, ipAddress: request.ip });
      if (outcome.kind === 'ok') return ok(reply, { status: outcome.status });
      if (outcome.kind === 'validation') return refuse(request, reply, 'admin_trip_cancel_refused', 'validation_failed', outcome.fields);
      return refuse(request, reply, 'admin_trip_cancel_refused', outcome.kind);
    } catch (err) {
      return internalFailure(request, reply, err, 'admin_trip_cancel_failed_internal');
    }
  });

  // Quadro `ops.sos` (§8/C15): o alerta já nascia em `trip_safety_alerts` desde C11+C12 (`SafetyPort`),
  // mas faltava rota/serviço/tipo para o painel LISTAR — sem isto a tela de operação ficava sem a parte
  // de SOS. Mesmo papel (`dono`/`operacao`) e mesma cota de leitura das outras rotas deste arquivo.
  app.get('/safety-alerts', readOnly, async (request, reply) => {
    const parsed = safetyAlertListQuerySchema.safeParse(request.query);
    if (!parsed.success) return refuse(request, reply, 'admin_safety_alert_list_refused', 'invalid_body');
    try {
      const outcome = await listSafetyAlertsForAdminPanel(deps, parsed.data, { adminId: request.admin!.id, ipAddress: request.ip });
      if (outcome.kind === 'validation') return refuse(request, reply, 'admin_safety_alert_list_refused', 'validation_failed', outcome.fields);
      return ok(reply, { items: outcome.items, ...(outcome.nextCursor ? { nextCursor: outcome.nextCursor } : {}) });
    } catch (err) {
      return internalFailure(request, reply, err, 'admin_safety_alert_list_failed_internal');
    }
  });
}
