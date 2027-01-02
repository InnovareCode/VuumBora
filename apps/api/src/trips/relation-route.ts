/**
 * Rotas de favorito, avaliação, SOS e link compartilhado (M5, fatia C11+C12 — `docs/plano-m5.md`
 * §8/§9, migração 0029):
 *
 *   POST /v1/trips/:id/rating          avaliação do passageiro (só `completed`, 1x, até 7 dias)
 *   GET/PUT/DELETE /v1/favorite-driver  favorito do passageiro (`set()` sobrescreve; nunca é lista)
 *   POST /v1/trips/:id/sos              SOS do passageiro
 *   POST /v1/trips/:id/driver-mismatch  "não é o motorista da foto" (0065)
 *   POST /v1/driver/trips/:id/sos       SOS do motorista ATRIBUÍDO (A3)
 *   POST /v1/trips/:id/share            link de viagem compartilhada (criado pelo passageiro)
 *   GET  /v1/share/:token               leitura PÚBLICA do link — SEM sessão, SEM Bearer
 *
 * Contrato do app: `packages/api-client/src/{trip,passenger}/types.ts` (`PassengerRidePort.rate`,
 * `FavoriteDriverPort`, `SafetyPort`, `TripSharePort`, `PublicShareViewPort`).
 *
 * Camadas: rota (aqui, só forma) → `relation-service.ts` (regra + transação) → `relation-repository.ts`
 * (SQL das 4 tabelas da 0029).
 *
 * `Idempotency-Key` obrigatória em todo `POST` (N10/A4) — INCLUSIVE `/share`, mesmo a idempotência real
 * sendo de negócio (`UNIQUE(trip_id)`), para a mesma convenção valer em toda rota de corrida.
 *
 * E-mail de aviso do SOS (D-15, §8): dispara em segundo plano para quem tem papel `dono`/`operacao` —
 * ver `notifySafetyAlertByEmail` em `relation-service.ts`. A leitura administrativa do SOS no painel
 * também já existe (`GET /v1/admin/safety-alerts`, `admin-route.ts`, fatia C15) — lê `trip_safety_alerts`,
 * a mesma tabela que `raiseSafetyAlert` grava aqui.
 */
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isUuid } from '../domain/driver-onboarding.js';
import { env } from '../env.js';
import { makeRequireAccount } from '../hooks/require-account.js';
import { requireDriverAccount } from '../hooks/require-driver-account.js';
import { requirePassengerAccount } from '../hooks/require-passenger-account.js';
import { authConfigProblems, loadAuthConfig } from '../lib/auth-config.js';
import { appPollIpLimit, limitPerAccount } from '../lib/account-rate-limit.js';
import { rateLimitKey } from '../lib/ip-bucket.js';
import type { MailPort } from '../lib/mail-port.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import {
  clearFavoriteDriver,
  getFavoriteDriver,
  raiseSafetyAlert,
  rateTrip,
  setFavoriteDriver,
  shareTrip,
  viewSharedTrip,
  type RelationServiceDeps,
} from './relation-service.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  validation_failed: [400, 'Verifique os campos destacados.'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  not_passenger_account: [403, 'Esta conta não é de passageiro.'],
  not_driver_account: [403, 'Esta conta não é de motorista.'],
  not_found: [404, 'Corrida não encontrada.'],
  invalid_transition: [409, 'Esta corrida não tem motorista a caminho.'],
  not_completed: [409, 'Esta corrida ainda não terminou.'],
  already_rated: [409, 'Esta corrida já foi avaliada.'],
  rating_window_closed: [409, 'O prazo para avaliar esta corrida já passou.'],
  no_completed_trip_with_driver: [409, 'Você ainda não concluiu nenhuma corrida com este motorista.'],
  idempotency_key_reused: [409, 'Esta chave de idempotência já foi usada com outro conteúdo.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type RelationErrorCode = keyof typeof ERRORS;

export const RELATION_ROUTE_ERRORS: Readonly<Record<RelationErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<RelationErrorCode, { readonly status: number; readonly message: string }>;

interface Failure { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly fields?: Readonly<Record<string, string>> } }
interface Success<T> { readonly ok: true; readonly data: T }

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: RelationErrorCode, fields?: Readonly<Record<string, string>>): Failure {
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

const ratingBodySchema = z.object({ stars: z.unknown(), favorite: z.boolean().optional(), comment: z.string().max(4_000).optional() });
const setFavoriteBodySchema = z.object({ driverId: z.string().trim().min(1) });
const geoPointSchema = z.object({ latitude: z.number().finite().min(-90).max(90), longitude: z.number().finite().min(-180).max(180), accuracyM: z.number().finite().min(0).optional() });
const sosBodySchema = z.object({ point: geoPointSchema.optional() }).optional();

export interface RelationRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
  readonly mail: MailPort;
}

/** Traduz os `kind` que `raiseSafetyAlert`/`shareTrip` compartilham (`not_found`/`idempotency_key_reused`/`unavailable`). */
function refuseGeneric(request: FastifyRequest, reply: FastifyReply, event: string, outcome: { readonly kind: string }): Failure {
  return refuse(request, reply, event, outcome.kind as RelationErrorCode);
}

export function registerTripRelationRoutes(app: FastifyInstance, setup: RelationRouteSetup): void {
  // Com sessão: teto por conta, e por endereço só a barreira contra inundação (um SOS não pode ser recusado por causa do vizinho de Wi-Fi).
  const limit = appPollIpLimit;
  // O link compartilhado é público: só há o endereço para contar.
  const publicLimit = { config: { rateLimit: { max: env.TRIP_ROUTES_RATE_LIMIT_MAX, timeWindow: '1 minute', keyGenerator: rateLimitKey } } };

  app.addHook('onRequest', (request, reply, done) => {
    const path = request.url.split('?')[0] ?? '';
    if (path.startsWith('/v1/favorite-driver') || path.startsWith('/v1/trips') || path.startsWith('/v1/driver/trips') || path.startsWith('/v1/share')) {
      reply.header('Cache-Control', 'no-store');
    }
    done();
  });

  // PÚBLICA de propósito (C12): quem lê o link não é nem passageiro nem motorista — sem Bearer, sem
  // `authConfig`. Registrada incondicionalmente, ANTES do `if (!authConfig)` abaixo, porque ela não
  // depende dele (nenhuma verificação de sessão aqui).
  app.get<{ Params: { token: string } }>('/v1/share/:token', publicLimit, async (request, reply) => {
    try {
      const outcome = await viewSharedTrip(setup.pool, request.params.token);
      if (outcome.kind === 'not_found') return refuse(request, reply, 'share_view_refused', 'not_found');
      return ok(reply, outcome.snapshot);
    } catch (err) {
      return internalFailure(request, reply, err, 'share_view_failed_internal');
    }
  });

  const authConfig = loadAuthConfig();
  if (!authConfig) {
    app.log.error({ event: 'relation_routes_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    const down = async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    };
    app.post('/v1/trips/:id/rating', limit(), down);
    app.get('/v1/favorite-driver', limit(), down);
    app.put('/v1/favorite-driver', limit(), down);
    app.delete('/v1/favorite-driver', limit(), down);
    app.post('/v1/trips/:id/sos', limit(), down);
    app.post('/v1/trips/:id/driver-mismatch', limit(), down);
    app.post('/v1/driver/trips/:id/sos', limit(), down);
    app.post('/v1/trips/:id/share', limit(), down);
    return;
  }

  const requireAccount = makeRequireAccount(authConfig);
  const deps: RelationServiceDeps = { pool: setup.pool, log: setup.log, mail: setup.mail };
  /** Um contador por rota (cada chamada cria o seu): avaliar ou favoritar não gasta a cota do SOS. */
  const perAccount = () => limitPerAccount(Date.now, env.TRIP_ROUTES_RATE_LIMIT_MAX);
  const passengerOnly = () => ({ ...limit(), preHandler: [requireAccount, requirePassengerAccount, perAccount()] });
  const driverOnly = () => ({ ...limit(), preHandler: [requireAccount, requireDriverAccount, perAccount()] });

  app.post<{ Params: { id: string } }>('/v1/trips/:id/rating', passengerOnly(), async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'trip_rating_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'trip_rating_refused', 'idempotency_key_required');
    const parsed = ratingBodySchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'trip_rating_refused', 'invalid_body');
    try {
      const outcome = await rateTrip(deps, request.authAccount!.accountId, request.params.id, parsed.data, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, undefined);
      if (outcome.kind === 'validation') return refuse(request, reply, 'trip_rating_refused', 'validation_failed', outcome.fields);
      return refuse(request, reply, 'trip_rating_refused', outcome.kind);
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_rating_failed_internal');
    }
  });

  app.get('/v1/favorite-driver', passengerOnly(), async (request, reply) => {
    try {
      return ok(reply, await getFavoriteDriver(setup.pool, request.authAccount!.accountId));
    } catch (err) {
      return internalFailure(request, reply, err, 'favorite_driver_get_failed_internal');
    }
  });

  app.put('/v1/favorite-driver', passengerOnly(), async (request, reply) => {
    const parsed = setFavoriteBodySchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'favorite_driver_set_refused', 'invalid_body');
    try {
      const outcome = await setFavoriteDriver(setup.pool, request.authAccount!.accountId, parsed.data.driverId);
      if (outcome.kind === 'ok') return ok(reply, outcome.favorite);
      return refuse(request, reply, 'favorite_driver_set_refused', outcome.kind);
    } catch (err) {
      return internalFailure(request, reply, err, 'favorite_driver_set_failed_internal');
    }
  });

  app.delete('/v1/favorite-driver', passengerOnly(), async (request, reply) => {
    try {
      await clearFavoriteDriver(setup.pool, request.authAccount!.accountId);
      return ok(reply, undefined);
    } catch (err) {
      return internalFailure(request, reply, err, 'favorite_driver_clear_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/trips/:id/sos', passengerOnly(), async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'trip_sos_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'trip_sos_refused', 'idempotency_key_required');
    const parsed = sosBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) return refuse(request, reply, 'trip_sos_refused', 'invalid_body');
    try {
      const outcome = await raiseSafetyAlert(deps, 'passenger', request.authAccount!.accountId, request.params.id, parsed.data ?? {}, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, { alertId: outcome.alertId });
      return refuseGeneric(request, reply, 'trip_sos_refused', outcome);
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_sos_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/trips/:id/driver-mismatch', passengerOnly(), async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'trip_driver_mismatch_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'trip_driver_mismatch_refused', 'idempotency_key_required');
    try {
      const outcome = await raiseSafetyAlert(deps, 'passenger', request.authAccount!.accountId, request.params.id, {}, idempotencyKey, 'driver_mismatch');
      if (outcome.kind === 'ok') return ok(reply, { alertId: outcome.alertId });
      return refuseGeneric(request, reply, 'trip_driver_mismatch_refused', outcome);
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_driver_mismatch_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/driver/trips/:id/sos', driverOnly(), async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'driver_trip_sos_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'driver_trip_sos_refused', 'idempotency_key_required');
    const parsed = sosBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) return refuse(request, reply, 'driver_trip_sos_refused', 'invalid_body');
    try {
      const outcome = await raiseSafetyAlert(deps, 'driver', request.authAccount!.accountId, request.params.id, parsed.data ?? {}, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, { alertId: outcome.alertId });
      return refuseGeneric(request, reply, 'driver_trip_sos_refused', outcome);
    } catch (err) {
      return internalFailure(request, reply, err, 'driver_trip_sos_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/v1/trips/:id/share', passengerOnly(), async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'trip_share_refused', 'not_found');
    const idempotencyKey = readIdempotencyKey(request, reply);
    if (!idempotencyKey) return refuse(request, reply, 'trip_share_refused', 'idempotency_key_required');
    try {
      const outcome = await shareTrip(deps, request.authAccount!.accountId, request.params.id, idempotencyKey);
      if (outcome.kind === 'ok') return ok(reply, outcome.link);
      return refuseGeneric(request, reply, 'trip_share_refused', outcome);
    } catch (err) {
      return internalFailure(request, reply, err, 'trip_share_failed_internal');
    }
  });

}
