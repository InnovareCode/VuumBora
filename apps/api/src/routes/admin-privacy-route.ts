/**
 * Rotas do PAINEL para a fila LGPD — fase L0 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B7; contrato
 * `AdminPrivacyPort` em `packages/api-client/src/admin/types.ts`). Caminhos RELATIVOS a `/v1/admin`.
 *
 *   GET  /privacy/requests?status&type&due&cursor&limit   fila (auditada: `privacy_request.listed`)
 *   POST /privacy/requests  { type, requesterEmail, description?, receivedAt }   registra pedido de e-mail
 *   GET  /privacy/requests/:id                             detalhe com a trilha (auditada: `.viewed`)
 *
 * Papéis: `dono` e `suporte` (§B7 — é quem lê o `contato@` na prática, LG-D1). `Idempotency-Key` NÃO é
 * exigido aqui: o documento só a torna obrigatória em `fulfil/*` (execução irreversível), fora desta
 * fatia. Vínculo a sujeito, verificação de identidade e execução são L1-L4.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { pool } from '../db.js';
import { parseCreateRequestBody, parseQueueQuery, parseRequestId } from '../domain/privacy-request.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import * as service from '../services/privacy-request-service.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  invalid_cursor: [400, 'Cursor de paginação inválido.'],
  not_found: [404, 'Pedido não encontrado.'],
  received_at_out_of_range: [422, 'A data em que o e-mail chegou é inválida (não pode ser no futuro nem mais antiga que 30 dias).'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type AdminPrivacyRouteErrorCode = keyof typeof ERRORS;

/** O catálogo do servidor, para o teste conferir contra o do `api-client`. */
export const ADMIN_PRIVACY_ROUTE_ERRORS: Readonly<Record<AdminPrivacyRouteErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<AdminPrivacyRouteErrorCode, { readonly status: number; readonly message: string }>;

const FIELD_BY_CODE: Partial<Record<AdminPrivacyRouteErrorCode, string>> = {
  received_at_out_of_range: 'receivedAt',
};

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: AdminPrivacyRouteErrorCode) {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  const field = FIELD_BY_CODE[code];
  return { ok: false as const, error: { code, message, ...(field ? { fields: { [field]: message } } : {}) } };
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

const actorOf = (request: FastifyRequest): service.AdminActor => ({ adminId: request.admin!.id, ipAddress: request.ip });

export function registerAdminPrivacyRoutes(app: FastifyInstance): void {
  const requirePrivacyAccess = requireAdminRole('dono', 'suporte');
  const read = { ...adminRouteRateLimit(), preHandler: requirePrivacyAccess };
  const mutate = { ...adminRouteRateLimit(), preHandler: [requirePrivacyAccess, requireCsrfToken] };

  app.get('/privacy/requests', read, async (request, reply) => {
    const query = parseQueueQuery(request.query);
    if (!query) return refuse(request, reply, 'privacy_request_queue_refused', 'invalid_body');
    try {
      const outcome = await service.listQueue(pool, query, actorOf(request));
      if (outcome.kind === 'invalid_cursor') return refuse(request, reply, 'privacy_request_queue_refused', 'invalid_cursor');
      return ok(reply, { items: outcome.items, ...(outcome.nextCursor !== undefined ? { nextCursor: outcome.nextCursor } : {}) });
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_queue_failed_internal');
    }
  });

  app.post('/privacy/requests', mutate, async (request, reply) => {
    const body = parseCreateRequestBody(request.body);
    if (!body) return refuse(request, reply, 'privacy_request_create_refused', 'invalid_body');
    try {
      const outcome = await service.createRequest(pool, body, actorOf(request));
      if (outcome.kind !== 'ok') return refuse(request, reply, 'privacy_request_create_refused', outcome.kind);
      request.log.info({ event: 'privacy_request_created', requestId: outcome.request.id, protocol: outcome.request.protocol });
      return ok(reply, outcome.request);
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_create_failed_internal');
    }
  });

  app.get<{ Params: { id: string } }>('/privacy/requests/:id', read, async (request, reply) => {
    const id = parseRequestId(request.params.id);
    if (!id) return refuse(request, reply, 'privacy_request_detail_refused', 'not_found');
    try {
      const detail = await service.getDetail(pool, id, actorOf(request));
      if (!detail) return refuse(request, reply, 'privacy_request_detail_refused', 'not_found');
      // O detalhe tem o e-mail do titular: nunca em cache.
      reply.header('Cache-Control', 'no-store');
      return ok(reply, detail);
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_detail_failed_internal');
    }
  });
}
