/**
 * Rotas do PAINEL para a tarifa versionada (F4 de `docs/arquitetura-configuracao-painel.md` §3; contrato
 * `FareAdminPort` em `packages/api-client/src/admin/types.ts`, fatia K0 — a rota que faltava, "G7" do
 * próprio documento). Caminhos RELATIVOS ao prefixo `/v1/admin`.
 *
 *   GET  /fare-tables                 mais recente primeiro (publicadas; rascunho nunca aparece aqui)
 *   POST /fare-tables                 cria E publica numa chamada; step-up SEMPRE; `Idempotency-Key`
 *   POST /fare-tables/simulate        preço ao passageiro e ganho do motorista (20%/25%); não grava nada
 *
 * Papel: só `dono` (§3.2, FARE_ADMIN_ROLES). As duas mutações exigem CSRF; só a criação exige step-up e
 * `Idempotency-Key` (simulador não muta nada). O autor é SEMPRE o administrador da sessão.
 *
 * `serviceAreas()` do contrato K0 e `GET /settings` agregado NÃO entram aqui: §1.3 do documento de
 * arquitetura marca `service_areas`/`curated_places` como "fora do painel nesta onda" — pendência
 * explícita, não esquecimento.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { fareSimulationInputSchema, fareTableDraftSchema, parseFareTablesQuery, parseIdempotencyKey } from '../domain/admin-fare.js';
import { pool } from '../db.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { twoFactorConfig } from '../lib/two-factor-config.js';
import * as service from '../services/admin-fare-service.js';
import { sendStepUpFailure } from './admin-step-up-http.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  invalid_cursor: [400, 'Cursor de paginação inválido.'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  forbidden: [403, 'Seu papel não tem acesso a este recurso.'],
  idempotency_key_reused: [409, 'Esta chave já foi usada com outro conteúdo.'],
  test_after_real: [409, 'Esta cidade já tem tarifa real; tarifa de teste não é mais publicada.'],
  missing_enabled_category: [422, 'Toda categoria ligada precisa de valor nesta versão.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

type ErrorCode = keyof typeof ERRORS;

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: ErrorCode, extra?: Record<string, unknown>) {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false as const, error: { code, message, ...(status === 409 ? { reason: code } : {}), ...extra } };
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

export function registerAdminFareRoutes(app: FastifyInstance): void {
  const requireOwner = requireAdminRole('dono');
  const requireOwnerMutation = { ...adminRouteRateLimit(), preHandler: [requireOwner, requireCsrfToken] };
  const read = { ...adminRouteRateLimit(), preHandler: requireOwner };

  app.get('/fare-tables', read, async (request, reply) => {
    const query = parseFareTablesQuery(request.query);
    if (!query) return refuse(request, reply, 'fare_tables_list_refused', 'invalid_body');
    try {
      const outcome = await service.fareTables(pool, query.cursor, query.limit);
      if (outcome.kind === 'invalid_cursor') return refuse(request, reply, 'fare_tables_list_refused', 'invalid_cursor');
      return ok(reply, { items: outcome.items, ...(outcome.nextCursor !== undefined ? { nextCursor: outcome.nextCursor } : {}) });
    } catch (err) {
      return internalFailure(request, reply, err, 'fare_tables_list_failed_internal');
    }
  });

  app.post('/fare-tables', requireOwnerMutation, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'fare_table_create_refused', 'idempotency_key_required');
    const parsed = fareTableDraftSchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'fare_table_create_refused', 'invalid_body');
    try {
      const outcome = await service.createFareTable(pool, request.admin!, parsed.data, key, contextOf(request));
      switch (outcome.kind) {
        case 'step_up_failed':
          return sendStepUpFailure(request, reply, outcome.failure);
        case 'missing_enabled_category':
          return refuse(request, reply, 'fare_table_create_refused', 'missing_enabled_category', { fields: { categories: `Falta valor para: ${outcome.categories.join(', ')}.` } });
        case 'test_after_real':
          return refuse(request, reply, 'fare_table_create_refused', 'test_after_real');
        case 'idempotency_key_reused':
          return refuse(request, reply, 'fare_table_create_refused', 'idempotency_key_reused');
        case 'ok':
          request.log.info({ event: 'fare_table_published', fareVersionId: outcome.view.fareVersionId, isTest: outcome.view.isTest });
          return ok(reply, outcome.view);
      }
    } catch (err) {
      return internalFailure(request, reply, err, 'fare_table_create_failed_internal');
    }
  });

  app.post('/fare-tables/simulate', requireOwnerMutation, async (request, reply) => {
    const parsed = fareSimulationInputSchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'fare_table_simulate_refused', 'invalid_body');
    try {
      return ok(reply, service.simulate(parsed.data));
    } catch (err) {
      return internalFailure(request, reply, err, 'fare_table_simulate_failed_internal');
    }
  });
}
