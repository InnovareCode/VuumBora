/**
 * Rota HTTP — concessão/revogação de categoria MODIFIER a um motorista específico (PG-03/CD-02). Validação
 * de forma e tradução de desfecho só; a regra mora em `admin-driver-category-service.ts` (e no gatilho da
 * migração 0047). Caminhos RELATIVOS a `/v1/admin` (prefixo aplicado em `app.ts`).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import {
  grantDriverCategoryForAdmin,
  listDriverCategoriesForAdmin,
  revokeDriverCategoryForAdmin,
  type DriverCategoryActionOutcome,
} from '../services/admin-driver-category-service.js';

const paramsSchema = z.object({
  driverId: z.string().uuid('Identificador de motorista inválido.'),
  categorySlug: z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Categoria inválida.').optional(),
});

// Mesma matriz de `driver-applications` (docs/decisoes-do-dono.md): revisor de documentos, financeiro e
// suporte não decidem categoria de motorista. SEM step-up — ver o cabeçalho de `admin-driver-category-service.ts`.
const requireDriverCategoryAccess = requireAdminRole('dono', 'operacao');
const requireMutationAccess = [requireDriverCategoryAccess, requireCsrfToken];

const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
const idempotencyKeySchema = z.string().trim().min(1, 'Informe Idempotency-Key.').max(200, 'Idempotency-Key muito longo.');

function sendInvalidParams(reply: FastifyReply): void {
  reply.code(400).send({ ok: false, error: { code: 'invalid_params', message: 'Identificador inválido.' } });
}

function sendMissingIdempotencyKey(reply: FastifyReply): void {
  reply.code(400).send({ ok: false, error: { code: 'idempotency_key_required', message: 'Informe o cabeçalho Idempotency-Key.' } });
}

function sendActionOutcome(reply: FastifyReply, outcome: DriverCategoryActionOutcome): void {
  if (outcome.kind === 'ok') {
    reply.code(200).send({ ok: true, data: outcome.data });
    return;
  }
  if (outcome.kind === 'driver_not_found') {
    reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Motorista não encontrado.' } });
    return;
  }
  if (outcome.kind === 'invalid_category') {
    reply.code(400).send({ ok: false, error: { code: 'invalid_category', message: 'Esta categoria não aceita concessão individual.' } });
    return;
  }
  // 'driver_not_approved'
  reply.code(409).send({ ok: false, error: { code: 'driver_not_approved', reason: 'driver_not_approved', message: 'O motorista precisa estar aprovado para receber uma categoria.' } });
}

export function registerAdminDriverCategoryRoutes(app: FastifyInstance): void {
  app.get('/drivers/:driverId/categories', { ...adminRouteRateLimit(), preHandler: requireDriverCategoryAccess }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = paramsSchema.pick({ driverId: true }).safeParse(request.params);
    if (!parsed.success) return sendInvalidParams(reply);

    const outcome = await listDriverCategoriesForAdmin(pool, parsed.data.driverId, { adminId: request.admin!.id, ipAddress: request.ip });
    if (outcome.kind === 'driver_not_found') {
      reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Motorista não encontrado.' } });
      return;
    }
    reply.code(200).send({ ok: true, data: { items: outcome.items } });
  });

  app.post(
    '/drivers/:driverId/categories/:categorySlug/grant',
    { ...adminRouteRateLimit(), preHandler: requireMutationAccess },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = paramsSchema.safeParse(request.params);
      if (!parsed.success || !parsed.data.categorySlug) return sendInvalidParams(reply);

      const parsedKey = idempotencyKeySchema.safeParse(request.headers[IDEMPOTENCY_KEY_HEADER]);
      if (!parsedKey.success) return sendMissingIdempotencyKey(reply);

      const outcome = await grantDriverCategoryForAdmin(pool, parsed.data.driverId, parsed.data.categorySlug, {
        adminId: request.admin!.id,
        ipAddress: request.ip,
        idempotencyKey: parsedKey.data,
      });
      sendActionOutcome(reply, outcome);
    },
  );

  app.post(
    '/drivers/:driverId/categories/:categorySlug/revoke',
    { ...adminRouteRateLimit(), preHandler: requireMutationAccess },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = paramsSchema.safeParse(request.params);
      if (!parsed.success || !parsed.data.categorySlug) return sendInvalidParams(reply);

      const parsedKey = idempotencyKeySchema.safeParse(request.headers[IDEMPOTENCY_KEY_HEADER]);
      if (!parsedKey.success) return sendMissingIdempotencyKey(reply);

      const outcome = await revokeDriverCategoryForAdmin(pool, parsed.data.driverId, parsed.data.categorySlug, {
        adminId: request.admin!.id,
        ipAddress: request.ip,
        idempotencyKey: parsedKey.data,
      });
      sendActionOutcome(reply, outcome);
    },
  );
}
