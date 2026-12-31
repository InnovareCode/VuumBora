/**
 * Rotas de CORRIDA do MOTORISTA depois do aceite (M5, fatia C4 — `docs/plano-m5.md` §9):
 *
 *   GET  /v1/driver/trips/:id            status                               → DriverTripSnapshot
 *   GET  /v1/driver/trips/current        a corrida atribuída agora, ou null    → DriverTripSnapshot | null
 *   POST /v1/driver/trips/:id/arrived    driver_en_route -> driver_arrived     → DriverTripSnapshot
 *   POST /v1/driver/trips/:id/start      driver_arrived -> in_progress (PIN)   → DriverTripSnapshot
 *   POST /v1/driver/trips/:id/complete   in_progress -> completed              → DriverTripSnapshot
 *   POST /v1/driver/trips/:id/cancel     cancelamento/devolução                → { status }
 *   GET  /v1/driver/trips?cursor         histórico (por cursor, terminal)      → { items, nextCursor? }
 *   GET  /v1/driver/summary/today        resumo do dia (ganhos/corridas/avaliação/tempo online, 0061)
 *
 * Contrato do app: `packages/api-client/src/driver/types.ts` (`DriverTripPort`, `DriverTripHistoryPort`,
 * `DriverSummaryPort`).
 * Nenhuma rota de OFERTA aqui (`DriverOfferPort`, aceite/recusa) — isso é despacho, fatia C5.
 *
 * A3 em toda rota: a porta só vale para o motorista ATRIBUÍDO — fora disso, `404`, nunca `403`.
 *
 * Aceite pendente (M-3): nenhuma rota aqui cria compromisso NOVO (é sempre uma corrida já aceita por
 * outro caminho) — todas `account-exempt` em `test/consent-gate-coverage.test.ts`, mesmo espírito do
 * comentário de `hooks/require-current-consent.ts` ("nunca... concluir, cancelar").
 *
 * `Idempotency-Key` obrigatória em toda rota `POST` (N10/A4).
 */
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isUuid } from '../domain/driver-onboarding.js';
import { env } from '../env.js';
import { makeRequireAccount } from '../hooks/require-account.js';
import { requireDriverAccount } from '../hooks/require-driver-account.js';
import { authConfigProblems, loadAuthConfig } from '../lib/auth-config.js';
import { rateLimitKey } from '../lib/ip-bucket.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import {
  cancelDriverTrip,
  completeTrip,
  getCurrentDriverTrip,
  getDriverTripHistory,
  getDriverTripStatus,
  markArrived,
  startTrip,
  type DriverTripServiceDeps,
} from './driver-service.js';
import { getDriverTodaySummary } from './driver-summary-service.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  validation_failed: [400, 'Verifique os campos destacados.'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  not_driver_account: [403, 'Esta conta não é de motorista.'],
  not_found: [404, 'Corrida não encontrada.'],
  invalid_transition: [409, 'Esta corrida não está na fase esperada.'],
  idempotency_key_reused: [409, 'Esta chave de idempotência já foi usada com outro conteúdo.'],
  rate_limited: [429, 'Muitas tentativas. Peça o código ao passageiro de novo ou cancele.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type DriverTripErrorCode = keyof typeof ERRORS;

export const DRIVER_TRIP_ROUTE_ERRORS: Readonly<Record<DriverTripErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<DriverTripErrorCode, { readonly status: number; readonly message: string }>;

interface Failure { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly fields?: Readonly<Record<string, string>> } }
interface Success<T> { readonly ok: true; readonly data: T }

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: DriverTripErrorCode, fields?: Readonly<Record<string, string>>): Failure {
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

const startBodySchema = z.object({ pickupCode: z.unknown() });
const cancelBodySchema = z.object({ reason: z.enum(['passenger_no_show', 'wrong_pickup', 'vehicle_issue', 'other']).optional() });
const completeBodySchema = z.object({ deliveryCode: z.string().optional() }).optional();

const historyQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(500).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
});

export interface DriverTripRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

type SimpleKindOutcome = { readonly kind: string };

/** Traduz os `kind` genéricos (`not_found`/`invalid_transition`/`idempotency_key_reused`/`unavailable`) que `markArrived`/`startTrip`/`completeTrip` compartilham. */
function refuseGeneric(request: FastifyRequest, reply: FastifyReply, event: string, outcome: SimpleKindOutcome): Failure {
  return refuse(request, reply, event, outcome.kind as DriverTripErrorCode);
}

export function registerDriverTripRoutes(app: FastifyInstance, setup: DriverTripRouteSetup): void {
  // Cota própria por rota (por IPv4 ou /64), além do global — mesmo padrão de `routes/driver-route.ts`.
  const limit = () => ({ config: { rateLimit: { max: env.TRIP_ROUTES_RATE_LIMIT_MAX, timeWindow: '1 minute', keyGenerator: rateLimitKey } } });

  const authConfig = loadAuthConfig();
  if (!authConfig) {
    app.log.error({ event: 'driver_trip_routes_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    const down = async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    };
    app.get('/v1/driver/trips/:id', limit(), down);
    app.get('/v1/driver/trips/current', limit(), down);
    app.get('/v1/driver/trips', limit(), down);
    app.get('/v1/driver/summary/today', limit(), down);
    app.post('/v1/driver/trips/:id/arrived', limit(), down);
    app.post('/v1/driver/trips/:id/start', limit(), down);
    app.post('/v1/driver/trips/:id/complete', limit(), down);
    app.post('/v1/driver/trips/:id/cancel', limit(), down);
    return;
  }
  const requireAccount = makeRequireAccount(authConfig);
  const deps: DriverTripServiceDeps = { pool: setup.pool, log: setup.log };
  const driverOnly = { ...limit(), preHandler: [requireAccount, requireDriverAccount] };

  app.addHook('onRequest', (request, reply, done) => {
    const path = request.url.split('?')[0];
    if (path?.startsWith('/v1/driver/trips') || path === '/v1/driver/summary/today') reply.header('Cache-Control', 'no-store');
    done();
  });

  app.get<{ Params: { id: string } }>('/v1/driver/trips/:id', driverOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'driver_trip_status_refused', 'not_found');
    try {
      const outcome = await getDriverTripStatus(setup.pool, request.authAccount!.accountId, request.params.id);
      if (outcome.kind === 'not_found') return refuse(request, reply, 'driver_trip_status_refused', 'not_found');
      return ok(reply, outcome.snapshot);
    } catch (err) {
      return internalFailure(request, reply, err, 'driver_trip_status_failed_internal');
    }
  });

  app.get('/v1/driver/trips/current', driverOnly, async (request, reply) => {
    try {
      return ok(reply, await getCurrentDriverTrip(setup.pool, request.authAccount!.accountId));
    } catch (err) {
      return internalFailure(request, reply, err, 'driver_trip_current_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/driver/trips/:id/arrived', driverOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'driver_trip_arrived_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'driver_trip_arrived_refused', 'idempotency_key_required');
    try {
      const outcome = await markArrived(deps, request.authAccount!.accountId, request.params.id, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, outcome.snapshot);
      return refuseGeneric(request, reply, 'driver_trip_arrived_refused', outcome);
    } catch (err) {
      return internalFailure(request, reply, err, 'driver_trip_arrived_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/driver/trips/:id/start', driverOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'driver_trip_start_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'driver_trip_start_refused', 'idempotency_key_required');
    const parsed = startBodySchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'driver_trip_start_refused', 'invalid_body');
    try {
      const outcome = await startTrip(deps, request.authAccount!.accountId, request.params.id, parsed.data.pickupCode, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, outcome.snapshot);
      if (outcome.kind === 'validation') return refuse(request, reply, 'driver_trip_start_refused', 'validation_failed', outcome.fields);
      return refuseGeneric(request, reply, 'driver_trip_start_refused', outcome);
    } catch (err) {
      return internalFailure(request, reply, err, 'driver_trip_start_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/driver/trips/:id/complete', driverOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'driver_trip_complete_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'driver_trip_complete_refused', 'idempotency_key_required');
    const parsed = completeBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) return refuse(request, reply, 'driver_trip_complete_refused', 'invalid_body');
    try {
      const outcome = await completeTrip(deps, request.authAccount!.accountId, request.params.id, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, outcome.snapshot);
      return refuseGeneric(request, reply, 'driver_trip_complete_refused', outcome);
    } catch (err) {
      return internalFailure(request, reply, err, 'driver_trip_complete_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/driver/trips/:id/cancel', driverOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'driver_trip_cancel_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'driver_trip_cancel_refused', 'idempotency_key_required');
    const parsed = cancelBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) return refuse(request, reply, 'driver_trip_cancel_refused', 'invalid_body');
    try {
      const outcome = await cancelDriverTrip(deps, request.authAccount!.accountId, request.params.id, parsed.data.reason, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, { status: outcome.status });
      if (outcome.kind === 'validation') return refuse(request, reply, 'driver_trip_cancel_refused', 'validation_failed', outcome.fields);
      return refuseGeneric(request, reply, 'driver_trip_cancel_refused', outcome);
    } catch (err) {
      return internalFailure(request, reply, err, 'driver_trip_cancel_failed_internal');
    }
  });

  app.get('/v1/driver/trips', driverOnly, async (request, reply) => {
    const parsed = historyQuerySchema.safeParse(request.query);
    if (!parsed.success) return refuse(request, reply, 'driver_trip_history_refused', 'invalid_body');
    try {
      const outcome = await getDriverTripHistory(setup.pool, request.authAccount!.accountId, parsed.data);
      if (outcome.kind === 'validation') return refuse(request, reply, 'driver_trip_history_refused', 'validation_failed', outcome.fields);
      return ok(reply, { items: outcome.items, ...(outcome.nextCursor ? { nextCursor: outcome.nextCursor } : {}) });
    } catch (err) {
      return internalFailure(request, reply, err, 'driver_trip_history_failed_internal');
    }
  });

  app.get('/v1/driver/summary/today', driverOnly, async (request, reply) => {
    try {
      return ok(reply, await getDriverTodaySummary(setup.pool, request.authAccount!.accountId));
    } catch (err) {
      return internalFailure(request, reply, err, 'driver_summary_today_failed_internal');
    }
  });
}
