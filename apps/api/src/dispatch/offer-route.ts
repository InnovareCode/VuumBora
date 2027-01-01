/**
 * Rotas de OFERTA do motorista (M5, fatia C5 — `docs/plano-m5.md` §9 `DriverOfferPort`):
 *
 *   GET  /v1/driver/offers/current        oferta PENDENTE deste motorista, ou null   → RideOffer | null
 *   GET  /v1/driver/offers/:id             como ela terminou (outro aceitou, expirou…) → { result }
 *   POST /v1/driver/offers/:id/accept     aceite atômico (I5)                         → { tripId }
 *   POST /v1/driver/offers/:id/decline    idempotente, nunca falha                    → void
 *
 * Mesmo padrão de `trips/driver-trip-route.ts`: `Idempotency-Key` obrigatória só no `accept` (o `decline`
 * não leva — contrato `DriverOfferPort.decline` não tem parâmetro de chave).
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
import { acceptOffer, declineOffer, getCurrentOffer, getOfferResult, type OfferServiceDeps } from './offer-service.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  not_found: [404, 'Oferta não encontrada.'],
  offer_expired: [409, 'Esta oferta não está mais disponível.'],
  offer_taken: [409, 'Esta oferta já foi aceita.'],
  idempotency_key_reused: [409, 'Esta chave de idempotência já foi usada com outro conteúdo.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type DispatchOfferErrorCode = keyof typeof ERRORS;

export const DISPATCH_OFFER_ROUTE_ERRORS: Readonly<Record<DispatchOfferErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<DispatchOfferErrorCode, { readonly status: number; readonly message: string }>;

interface Failure { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }
interface Success<T> { readonly ok: true; readonly data: T }

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: DispatchOfferErrorCode): Failure {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false, error: { code, message } };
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

const declineBodySchema = z.object({ reason: z.enum(['too_far', 'low_payout', 'wrong_direction', 'other']).optional() }).optional();

export interface DispatchOfferRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

export function registerDispatchOfferRoutes(app: FastifyInstance, setup: DispatchOfferRouteSetup): void {
  const limit = () => ({ config: { rateLimit: { max: env.DISPATCH_ROUTES_RATE_LIMIT_MAX, timeWindow: '1 minute', keyGenerator: rateLimitKey } } });

  const authConfig = loadAuthConfig();
  if (!authConfig) {
    app.log.error({ event: 'dispatch_offer_routes_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    const down = async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    };
    app.get('/v1/driver/offers/current', limit(), down);
    app.get('/v1/driver/offers/:id', limit(), down);
    app.post('/v1/driver/offers/:id/accept', limit(), down);
    app.post('/v1/driver/offers/:id/decline', limit(), down);
    return;
  }
  const requireAccount = makeRequireAccount(authConfig);
  const deps: OfferServiceDeps = { pool: setup.pool, log: setup.log };
  const driverOnly = { ...limit(), preHandler: [requireAccount, requireDriverAccount] };

  app.addHook('onRequest', (request, reply, done) => {
    if (request.url.split('?')[0]?.startsWith('/v1/driver/offers')) reply.header('Cache-Control', 'no-store');
    done();
  });

  app.get('/v1/driver/offers/current', driverOnly, async (request, reply) => {
    try {
      return ok(reply, await getCurrentOffer(setup.pool, request.authAccount!.accountId));
    } catch (err) {
      return internalFailure(request, reply, err, 'dispatch_offer_current_failed_internal');
    }
  });

  app.get<{ Params: { id: string } }>('/v1/driver/offers/:id', driverOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'dispatch_offer_result_refused', 'not_found');
    try {
      const result = await getOfferResult(setup.pool, request.authAccount!.accountId, request.params.id);
      return result ? ok(reply, { result }) : refuse(request, reply, 'dispatch_offer_result_refused', 'not_found');
    } catch (err) {
      return internalFailure(request, reply, err, 'dispatch_offer_result_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/driver/offers/:id/accept', driverOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'dispatch_offer_accept_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'dispatch_offer_accept_refused', 'idempotency_key_required');
    try {
      const outcome = await acceptOffer(deps, request.authAccount!.accountId, request.params.id, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, { tripId: outcome.tripId });
      return refuse(request, reply, 'dispatch_offer_accept_refused', outcome.kind);
    } catch (err) {
      return internalFailure(request, reply, err, 'dispatch_offer_accept_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/driver/offers/:id/decline', driverOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return ok(reply, undefined); // idempotente: id que nem existe também "já não vale mais".
    const parsed = declineBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) return refuse(request, reply, 'dispatch_offer_decline_refused', 'invalid_body');
    try {
      const outcome = await declineOffer(deps, request.authAccount!.accountId, request.params.id, parsed.data?.reason);
      if (outcome.kind === 'unavailable') return refuse(request, reply, 'dispatch_offer_decline_refused', 'unavailable');
      return ok(reply, undefined);
    } catch (err) {
      return internalFailure(request, reply, err, 'dispatch_offer_decline_failed_internal');
    }
  });
}
