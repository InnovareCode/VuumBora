/**
 * Rotas do PAINEL para comissão e taxa de cancelamento versionadas (F4; contrato `PlatformFeeAdminPort`,
 * acréscimo ao K0 — `packages/api-client/src/admin/types.ts`). Caminhos RELATIVOS ao prefixo `/v1/admin`.
 *
 *   GET  /settings/platform-fees      mais recente primeiro (publicadas)
 *   POST /settings/platform-fees      cria E publica numa chamada; step-up SEMPRE; `Idempotency-Key`
 *
 * Papel: só `dono`. Mutação exige CSRF, step-up e `Idempotency-Key`. O autor é SEMPRE o administrador da
 * sessão (nunca a tabela de `platform_fee_versions` guarda versão sem autor, ao contrário da tarifa).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { parseIdempotencyKey, parsePlatformFeeTablesQuery, platformFeeDraftSchema } from '../domain/admin-platform-fee.js';
import { pool } from '../db.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { twoFactorConfig } from '../lib/two-factor-config.js';
import * as service from '../services/admin-platform-fee-service.js';
import { sendStepUpFailure } from './admin-step-up-http.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  invalid_cursor: [400, 'Cursor de paginação inválido.'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  forbidden: [403, 'Seu papel não tem acesso a este recurso.'],
  idempotency_key_reused: [409, 'Esta chave já foi usada com outro conteúdo.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

type ErrorCode = keyof typeof ERRORS;

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: ErrorCode) {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false as const, error: { code, message, ...(status === 409 ? { reason: code } : {}) } };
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

const contextOf = (request: FastifyRequest): service.SettingsContext => ({ ipAddress: request.ip, encryptionKey: null, twoFactor: twoFactorConfig, log: request.log });

export function registerAdminPlatformFeeRoutes(app: FastifyInstance): void {
  const requireOwner = requireAdminRole('dono');
  const requireOwnerMutation = { ...adminRouteRateLimit(), preHandler: [requireOwner, requireCsrfToken] };
  const read = { ...adminRouteRateLimit(), preHandler: requireOwner };

  app.get('/settings/platform-fees', read, async (request, reply) => {
    const query = parsePlatformFeeTablesQuery(request.query);
    if (!query) return refuse(request, reply, 'platform_fee_tables_list_refused', 'invalid_body');
    try {
      const outcome = await service.platformFeeTables(pool, query.cursor, query.limit);
      if (outcome.kind === 'invalid_cursor') return refuse(request, reply, 'platform_fee_tables_list_refused', 'invalid_cursor');
      return ok(reply, { items: outcome.items, ...(outcome.nextCursor !== undefined ? { nextCursor: outcome.nextCursor } : {}) });
    } catch (err) {
      return internalFailure(request, reply, err, 'platform_fee_tables_list_failed_internal');
    }
  });

  app.post('/settings/platform-fees', requireOwnerMutation, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'platform_fee_table_create_refused', 'idempotency_key_required');
    const parsed = platformFeeDraftSchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'platform_fee_table_create_refused', 'invalid_body');
    try {
      const outcome = await service.createPlatformFeeTable(pool, request.admin!, parsed.data, key, contextOf(request));
      switch (outcome.kind) {
        case 'step_up_failed':
          return sendStepUpFailure(request, reply, outcome.failure);
        case 'idempotency_key_reused':
          return refuse(request, reply, 'platform_fee_table_create_refused', 'idempotency_key_reused');
        case 'ok':
          request.log.info({ event: 'platform_fee_table_published', feeVersionId: outcome.view.feeVersionId });
          return ok(reply, outcome.view);
      }
    } catch (err) {
      return internalFailure(request, reply, err, 'platform_fee_table_create_failed_internal');
    }
  });
}
