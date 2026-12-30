/**
 * Rotas de CORRIDA do PASSAGEIRO (M5, fatia C4 — `docs/plano-m5.md` §9):
 *
 *   POST /v1/trips              pedido (consome a cotação)            → { tripId, status }
 *   GET  /v1/trips/:id          status                                → PassengerTripSnapshot
 *   GET  /v1/trips/:id/receipt  comprovante (só corrida TERMINAL)     → PassengerTripHistoryEntry
 *   GET  /v1/trips/current      corrida não terminal, ou null          → PassengerTripSnapshot com origem e destino | null
 *   POST /v1/trips/:id/cancel   cancelamento                          → { status }
 *   GET  /v1/trips?cursor       histórico (por cursor, terminal)      → { items, nextCursor? }
 *
 * `GET /v1/trips/:id/receipt` é rota SEPARADA de `GET /v1/trips/:id` de propósito: a do status é
 * consultada em laço (polling) durante a corrida e não deve carregar endereço/preço/distância a
 * cada chamada; a do comprovante é um pedido único, só depois da corrida terminar, no MESMO formato
 * de um item de `GET /v1/trips` (`toPassengerHistoryEntry`, reaproveitado, não uma forma nova).
 *
 * Contrato do app: `packages/api-client/src/{trip,passenger}/types.ts` (`PassengerRidePort`).
 *
 * Camadas: rota (aqui, só forma) → `passenger-service.ts` (regra + transação) → `repository.ts` (SQL).
 *
 * Aceite pendente (M-3): `POST /v1/trips` é a PRIMEIRA rota de compromisso de verdade do passageiro —
 * `account-gated` em `test/consent-gate-coverage.test.ts`. As demais (status, cancelar, histórico) não
 * criam compromisso novo — `account-exempt`, mesmo espírito do comentário de `hooks/require-current-consent.ts`
 * ("nunca em rota que mexe em viagem em andamento... cancelar").
 *
 * `Idempotency-Key` obrigatória em `POST /v1/trips` e `POST /v1/trips/:id/cancel` (N10/A4).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isUuid } from '../domain/driver-onboarding.js';
import { makeRequireAccount } from '../hooks/require-account.js';
import { makeRequireCurrentConsent } from '../hooks/require-current-consent.js';
import { requirePassengerAccount } from '../hooks/require-passenger-account.js';
import { env } from '../env.js';
import { authConfigProblems, loadAuthConfig } from '../lib/auth-config.js';
import { rateLimitKey } from '../lib/ip-bucket.js';
import type { LegalConfig } from '../lib/legal-config.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import {
  cancelPassengerTrip,
  getCurrentPassengerTrip,
  getPassengerTripHistory,
  getPassengerTripReceipt,
  getPassengerTripStatus,
  requestTrip,
  type PassengerTripServiceDeps,
} from './passenger-service.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  validation_failed: [400, 'Verifique os campos destacados.'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  not_passenger_account: [403, 'Esta conta não é de passageiro.'],
  not_found: [404, 'Corrida ou cotação não encontrada.'],
  quote_expired: [409, 'O preço venceu. Calcule de novo.'],
  category_unavailable: [409, 'Esta categoria não está disponível agora.'],
  active_trip_exists: [409, 'Você já tem uma corrida em andamento.'],
  invalid_transition: [409, 'Esta corrida não pode mais ser cancelada.'],
  not_completed: [409, 'Esta corrida ainda não terminou.'],
  idempotency_key_reused: [409, 'Esta chave de idempotência já foi usada com outro conteúdo.'],
  trips_not_available: [503, 'As corridas ainda não estão disponíveis.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type PassengerTripErrorCode = keyof typeof ERRORS;

export const PASSENGER_TRIP_ROUTE_ERRORS: Readonly<Record<PassengerTripErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<PassengerTripErrorCode, { readonly status: number; readonly message: string }>;

interface Failure { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly fields?: Readonly<Record<string, string>> } }
interface Success<T> { readonly ok: true; readonly data: T }

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: PassengerTripErrorCode, fields?: Readonly<Record<string, string>>): Failure {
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

const requestBodySchema = z.object({
  quoteId: z.string().trim().min(1),
  paymentMethodId: z.string().trim().min(1),
  preferFavorite: z.boolean().optional(),
});

const cancelBodySchema = z.object({
  reason: z.enum(['change_of_plans', 'driver_too_far', 'found_another_way', 'other']).optional(),
});

const historyQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(500).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
});

export interface PassengerTripRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
  readonly legal: LegalConfig | null;
  /** N17 (`lib/homologation-flags.ts`). */
  readonly allowUnbilledTrips: boolean;
}

export function registerPassengerTripRoutes(app: FastifyInstance, setup: PassengerTripRouteSetup): void {
  // Cota própria por rota (por IPv4 ou /64), além do global — mesmo padrão de `routes/driver-route.ts`.
  const limit = () => ({ config: { rateLimit: { max: env.TRIP_ROUTES_RATE_LIMIT_MAX, timeWindow: '1 minute', keyGenerator: rateLimitKey } } });

  const authConfig = loadAuthConfig();
  if (!authConfig) {
    app.log.error({ event: 'passenger_trip_routes_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    const down = async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    };
    app.get('/v1/trips/:id', limit(), down);
    app.get('/v1/trips/:id/receipt', limit(), down);
    app.get('/v1/trips/current', limit(), down);
    app.get('/v1/trips', limit(), down);
    app.post('/v1/trips', limit(), down);
    app.post('/v1/trips/:id/cancel', limit(), down);
    return;
  }
  const requireAccount = makeRequireAccount(authConfig);
  const requireCurrentConsent = makeRequireCurrentConsent(setup.legal);
  const deps: PassengerTripServiceDeps = { pool: setup.pool, log: setup.log, allowUnbilledTrips: setup.allowUnbilledTrips };

  const passengerOnly = { ...limit(), preHandler: [requireAccount, requirePassengerAccount] };
  const passengerCommitment = { ...limit(), preHandler: [requireAccount, requirePassengerAccount, requireCurrentConsent] };

  app.addHook('onRequest', (request, reply, done) => {
    if (request.url.split('?')[0]?.startsWith('/v1/trips')) reply.header('Cache-Control', 'no-store');
    done();
  });

  app.post('/v1/trips', passengerCommitment, async (request, reply) => {
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'trip_request_refused', 'idempotency_key_required');
    const parsed = requestBodySchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'trip_request_refused', 'invalid_body');

    try {
      const outcome = await requestTrip(deps, request.authAccount!.accountId, parsed.data, idempotencyKey);
      if (outcome.kind === 'ok') {
        request.log.info({ event: 'trip_requested', tripId: outcome.tripId, status: outcome.status });
        return ok(reply, { tripId: outcome.tripId, status: outcome.status });
      }
      if (outcome.kind === 'validation') return refuse(request, reply, 'trip_request_refused', 'validation_failed', outcome.fields);
      return refuse(request, reply, 'trip_request_refused', outcome.kind);
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_request_failed_internal');
    }
  });

  app.get<{ Params: { id: string } }>('/v1/trips/:id', passengerOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'trip_status_refused', 'not_found');
    try {
      const outcome = await getPassengerTripStatus(setup.pool, request.authAccount!.accountId, request.params.id);
      if (outcome.kind === 'not_found') return refuse(request, reply, 'trip_status_refused', 'not_found');
      return ok(reply, outcome.snapshot);
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_status_failed_internal');
    }
  });

  app.get<{ Params: { id: string } }>('/v1/trips/:id/receipt', passengerOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'trip_receipt_refused', 'not_found');
    try {
      const outcome = await getPassengerTripReceipt(setup.pool, request.authAccount!.accountId, request.params.id);
      if (outcome.kind === 'not_found') return refuse(request, reply, 'trip_receipt_refused', 'not_found');
      if (outcome.kind === 'not_completed') return refuse(request, reply, 'trip_receipt_refused', 'not_completed');
      return ok(reply, outcome.entry);
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_receipt_failed_internal');
    }
  });

  app.get('/v1/trips/current', passengerOnly, async (request, reply) => {
    try {
      const snapshot = await getCurrentPassengerTrip(setup.pool, request.authAccount!.accountId);
      return ok(reply, snapshot);
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_current_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/trips/:id/cancel', passengerOnly, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'trip_cancel_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'trip_cancel_refused', 'idempotency_key_required');
    const parsed = cancelBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) return refuse(request, reply, 'trip_cancel_refused', 'invalid_body');

    try {
      const outcome = await cancelPassengerTrip(deps, request.authAccount!.accountId, request.params.id, parsed.data.reason, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, { status: outcome.status });
      return refuse(request, reply, 'trip_cancel_refused', outcome.kind);
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_cancel_failed_internal');
    }
  });

  app.get('/v1/trips', passengerOnly, async (request, reply) => {
    const parsed = historyQuerySchema.safeParse(request.query);
    if (!parsed.success) return refuse(request, reply, 'trip_history_refused', 'invalid_body');
    try {
      const outcome = await getPassengerTripHistory(setup.pool, request.authAccount!.accountId, parsed.data);
      if (outcome.kind === 'validation') return refuse(request, reply, 'trip_history_refused', 'validation_failed', outcome.fields);
      return ok(reply, { items: outcome.items, ...(outcome.nextCursor ? { nextCursor: outcome.nextCursor } : {}) });
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_history_failed_internal');
    }
  });
}
