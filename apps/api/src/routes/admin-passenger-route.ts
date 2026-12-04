/**
 * Rotas do PAINEL para bloquear/desbloquear CONTA DE PASSAGEIRO — A-BLOQ (`docs/itens-abertos.md` bloco 8).
 * Caminhos RELATIVOS ao prefixo `/v1/admin`.
 *
 *   POST /passengers/:id/block    { reason }   → { passengerId, status: 'blocked', blockedAt, cancelledTripId? }
 *   POST /passengers/:id/unblock  {}           → { passengerId, status: 'active', unblockedAt }
 *
 * Papel: `dono`/`operacao` — mesma matriz de `trips/admin-route.ts` (NÃO `revisor_documentos`: ver o
 * cabeçalho de `services/passenger-moderation-service.ts` para o porquê e as demais decisões declaradas
 * — step-up, reversibilidade, corrida em andamento). Toda mutação exige CSRF e `Idempotency-Key`. O autor é
 * SEMPRE o administrador da sessão (nunca o corpo).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import { parseBlockBody, parseIdempotencyKey, parsePassengerId } from '../domain/passenger-moderation.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { blockPassenger, unblockPassenger, type ModerationActor } from '../services/passenger-moderation-service.js';

const ERRORS = {
  validation_failed: [400, 'Informe o motivo (10 a 500 caracteres).'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  not_found: [404, 'Passageiro não encontrado.'],
  own_registration: [403, 'Ninguém decide sobre o próprio cadastro.'],
  passenger_not_blocked: [409, 'Este passageiro não está bloqueado.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type AdminPassengerRouteErrorCode = keyof typeof ERRORS;

/** O catálogo do servidor, para o teste conferir contra o do `api-client` (mesmo padrão de `DOCUMENT_REVIEW_ROUTE_ERRORS`). */
export const ADMIN_PASSENGER_ROUTE_ERRORS: Readonly<Record<AdminPassengerRouteErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<AdminPassengerRouteErrorCode, { readonly status: number; readonly message: string }>;

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: AdminPassengerRouteErrorCode) {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false as const, error: { code, message } };
}

function ok<T>(reply: FastifyReply, data: T) {
  reply.code(200);
  return { ok: true as const, data };
}

function internalFailure(request: FastifyRequest, reply: FastifyReply, err: unknown, event: string) {
  request.log.error({ event, ...describeErrorForLog(err) });
  reply.code(503);
  return { ok: false as const, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
}

const actorOf = (request: FastifyRequest): ModerationActor => ({ adminId: request.admin!.id, ipAddress: request.ip });

export interface AdminPassengerRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

const requirePassengerOpsAccess = requireAdminRole('dono', 'operacao');

export function registerAdminPassengerRoutes(app: FastifyInstance, setup: AdminPassengerRouteSetup): void {
  const mutate = { ...adminRouteRateLimit(), preHandler: [requirePassengerOpsAccess, requireCsrfToken] };

  app.post<{ Params: { id: string } }>('/passengers/:id/block', mutate, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'passenger_block_refused', 'idempotency_key_required');
    const body = parseBlockBody(request.body);
    if (!body) return refuse(request, reply, 'passenger_block_refused', 'validation_failed');
    const passengerId = parsePassengerId(request.params.id);
    if (!passengerId) return refuse(request, reply, 'passenger_block_refused', 'not_found');
    try {
      const outcome = await blockPassenger(setup.pool, passengerId, body.reason, actorOf(request), key, setup.log);
      if (outcome.kind !== 'ok') return refuse(request, reply, 'passenger_block_refused', outcome.kind);
      request.log.info({ event: 'passenger_blocked', passengerId, cancelledTripId: outcome.block.cancelledTripId ?? null });
      return ok(reply, outcome.block);
    } catch (err) {
      return internalFailure(request, reply, err, 'passenger_block_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/passengers/:id/unblock', mutate, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'passenger_unblock_refused', 'idempotency_key_required');
    const passengerId = parsePassengerId(request.params.id);
    if (!passengerId) return refuse(request, reply, 'passenger_unblock_refused', 'not_found');
    try {
      const outcome = await unblockPassenger(setup.pool, passengerId, actorOf(request), key);
      if (outcome.kind !== 'ok') return refuse(request, reply, 'passenger_unblock_refused', outcome.kind);
      request.log.info({ event: 'passenger_unblocked', passengerId });
      return ok(reply, outcome.unblock);
    } catch (err) {
      return internalFailure(request, reply, err, 'passenger_unblock_failed_internal');
    }
  });
}
