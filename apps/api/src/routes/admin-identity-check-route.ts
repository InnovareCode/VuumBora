/**
 * Conferência de selfie do motorista no painel (docs/contrato-foto-motorista.md), prefixo `/v1/admin`:
 *   GET  /identity-checks             as que esperam conferência
 *   POST /identity-checks/:id/view    URLs assinadas da selfie e da foto aprovada
 *   POST /identity-checks/:id/decide  { decision }
 * Mesmos papéis da revisão de documentos: são as mesmas pessoas olhando o mesmo rosto.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { parseDocumentId, parseIdempotencyKey } from '../domain/document-review.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import type { DocumentStorageSetup } from '../lib/document-storage-config.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import * as service from '../services/identity-check-service.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  own_registration: [403, 'Ninguém decide sobre o próprio cadastro de motorista.'],
  not_found: [404, 'Não encontrado.'],
  invalid_transition: [409, 'Esta selfie já foi conferida.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

const decideSchema = z.object({ decision: z.enum(['match', 'unclear', 'different_person']) }).strict();

export function registerAdminIdentityCheckRoutes(app: FastifyInstance, options: { readonly documents: () => Promise<DocumentStorageSetup | null> }): void {
  const reviewerOnly = requireAdminRole('dono', 'revisor_documentos');
  const mutate = () => ({ ...adminRouteRateLimit(), preHandler: [reviewerOnly, requireCsrfToken] });
  const actorOf = (request: FastifyRequest) => ({ adminId: request.admin!.id, ipAddress: request.ip });

  const refuse = (request: FastifyRequest, reply: FastifyReply, code: keyof typeof ERRORS) => {
    const [status, message] = ERRORS[code];
    request.log.info({ event: 'identity_check_refused', reason: code });
    reply.code(status);
    return { ok: false as const, error: { code, message, ...(status === 409 ? { reason: code } : {}) } };
  };
  const ok = <T>(reply: FastifyReply, data: T) => {
    reply.header('Cache-Control', 'no-store');
    return { ok: true as const, data };
  };
  const failed = (request: FastifyRequest, reply: FastifyReply, err: unknown) => {
    request.log.error({ event: 'identity_check_failed_internal', ...describeErrorForLog(err) });
    return refuse(request, reply, 'unavailable');
  };

  app.get('/identity-checks', { ...adminRouteRateLimit(), preHandler: reviewerOnly }, async (request, reply) => {
    try {
      return ok(reply, { items: await service.listQueue(pool, actorOf(request)) });
    } catch (err) {
      return failed(request, reply, err);
    }
  });

  app.post<{ Params: { id: string } }>('/identity-checks/:id/view', mutate(), async (request, reply) => {
    const checkId = parseDocumentId(request.params.id);
    if (!checkId) return refuse(request, reply, 'not_found');
    try {
      const documents = await options.documents();
      if (!documents) return refuse(request, reply, 'unavailable');
      const outcome = await service.view(pool, checkId, actorOf(request), documents.storage, documents.urlTtlSeconds);
      return outcome.kind === 'ok' ? ok(reply, outcome.view) : refuse(request, reply, outcome.kind);
    } catch (err) {
      return failed(request, reply, err);
    }
  });

  app.post<{ Params: { id: string } }>('/identity-checks/:id/decide', mutate(), async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'idempotency_key_required');
    const body = decideSchema.safeParse(request.body);
    if (!body.success) return refuse(request, reply, 'invalid_body');
    const checkId = parseDocumentId(request.params.id);
    if (!checkId) return refuse(request, reply, 'not_found');
    try {
      const outcome = await service.decide(pool, checkId, body.data.decision, actorOf(request), key, (await options.documents())?.storage ?? null);
      if (outcome.kind !== 'ok') return refuse(request, reply, outcome.kind);
      request.log.info({ event: 'identity_check_decided', checkId, decision: body.data.decision });
      return ok(reply, outcome.decision);
    } catch (err) {
      return failed(request, reply, err);
    }
  });
}
