/**
 * Rotas do PAINEL para os casos do antifraude — fases A2+A3 (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §A6; contrato `AdminRiskPort` em `packages/api-client/src/admin/types.ts`). Caminhos RELATIVOS a `/v1/admin`.
 *
 *   GET  /risk/cases?status&priority&subjectKind&cursor&limit   fila (auditada: `risk_case.listed`)
 *   GET  /risk/cases/:id                                         detalhe (auditada: `risk_case.viewed`)
 *   POST /risk/cases                { subjectAccountId, note }   abre caso à mão (denúncia, não varredura)
 *   POST /risk/cases/:id/assign     (sem corpo)                  assume o caso para si (open → in_review)
 *   POST /risk/cases/:id/resolve    { resolution, note, expectedVersion }   decide o caso
 *   POST /risk/holds/:id/release    { note }                     solta a contenção antes do prazo
 *
 * Papéis: `dono` e `operacao` (§A6), nas seis rotas. Toda mutação exige `Idempotency-Key` (padrão de
 * `admin-passenger-route.ts`) — SEM step-up: são decisões de CASO/contenção, não mutação de configuração
 * (mesma régua do bloqueio de passageiro). `adminId` do ATOR vem sempre da sessão (`request.admin`),
 * nunca do corpo.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import { parseCaseId, parseHoldId, parseOpenCaseBody, parseQueueQuery, parseReleaseHoldBody, parseResolveBody } from '../domain/risk-case.js';
import { parseIdempotencyKey } from '../domain/passenger-moderation.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import * as service from '../services/risk-case-service.js';

const ERRORS = {
  invalid_query: [400, 'Parâmetros de filtro inválidos.'],
  invalid_cursor: [400, 'Cursor de paginação inválido.'],
  validation_failed: [400, 'Dados inválidos. Confira os campos informados (nota entre 10 e 500 caracteres).'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  not_found: [404, 'Caso ou contenção não encontrado(a).'],
  own_registration: [403, 'Ninguém decide sobre o próprio cadastro.'],
  driver_suspend_role_required: [403, 'Só revisor_documentos ou dono podem suspender motorista.'],
  case_already_resolved: [409, 'Este caso já foi resolvido.'],
  case_already_open: [409, 'Já existe um caso não resolvido para este sujeito.'],
  hold_already_released: [409, 'Esta contenção já foi liberada.'],
  idempotency_key_reused: [409, 'Esta chave já foi usada com outro conteúdo.'],
  case_conflict: [409, 'Outra pessoa já alterou este caso. Recarregue e tente novamente.'],
  resolution_not_applicable: [409, 'Esta resolução não se aplica ao tipo de sujeito deste caso.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type AdminRiskRouteErrorCode = keyof typeof ERRORS;

/** O catálogo do servidor, para o teste conferir contra o do `api-client`. */
export const ADMIN_RISK_ROUTE_ERRORS: Readonly<Record<AdminRiskRouteErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<AdminRiskRouteErrorCode, { readonly status: number; readonly message: string }>;

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: AdminRiskRouteErrorCode, extra?: Record<string, unknown>) {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false as const, error: { code, message, ...extra } };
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

const actorOf = (request: FastifyRequest): service.RiskActor => ({ adminId: request.admin!.id, role: request.admin!.role, ipAddress: request.ip });

export interface AdminRiskRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

const requireRiskAccess = requireAdminRole('dono', 'operacao');

export function registerAdminRiskRoutes(app: FastifyInstance, setup: AdminRiskRouteSetup): void {
  const read = { ...adminRouteRateLimit(), preHandler: requireRiskAccess };
  const mutate = { ...adminRouteRateLimit(), preHandler: [requireRiskAccess, requireCsrfToken] };

  app.get('/risk/cases', read, async (request, reply) => {
    const query = parseQueueQuery(request.query);
    if (!query) return refuse(request, reply, 'risk_case_queue_refused', 'invalid_query');
    try {
      const outcome = await service.listCases(setup.pool, query, actorOf(request));
      if (outcome.kind === 'invalid_cursor') return refuse(request, reply, 'risk_case_queue_refused', 'invalid_cursor');
      return ok(reply, { items: outcome.items, ...(outcome.nextCursor !== undefined ? { nextCursor: outcome.nextCursor } : {}) });
    } catch (err) {
      return internalFailure(request, reply, err, 'risk_case_queue_failed_internal');
    }
  });

  app.get<{ Params: { id: string } }>('/risk/cases/:id', read, async (request, reply) => {
    const id = parseCaseId(request.params.id);
    if (!id) return refuse(request, reply, 'risk_case_detail_refused', 'not_found');
    try {
      const detail = await service.getCaseDetail(setup.pool, id, actorOf(request));
      if (!detail) return refuse(request, reply, 'risk_case_detail_refused', 'not_found');
      // O detalhe tem e-mail/nome do sujeito: nunca em cache.
      reply.header('Cache-Control', 'no-store');
      return ok(reply, detail);
    } catch (err) {
      return internalFailure(request, reply, err, 'risk_case_detail_failed_internal');
    }
  });

  app.post('/risk/cases', mutate, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'risk_case_open_refused', 'idempotency_key_required');
    const body = parseOpenCaseBody(request.body);
    if (!body) return refuse(request, reply, 'risk_case_open_refused', 'validation_failed');
    try {
      const outcome = await service.openCaseManually(setup.pool, body, actorOf(request), key);
      if (outcome.kind === 'case_already_open') return refuse(request, reply, 'risk_case_open_refused', 'case_already_open', { caseId: outcome.caseId });
      if (outcome.kind !== 'ok') return refuse(request, reply, 'risk_case_open_refused', outcome.kind);
      request.log.info({ event: 'risk_case_opened_manually', caseId: outcome.case.id });
      return ok(reply, outcome.case);
    } catch (err) {
      return internalFailure(request, reply, err, 'risk_case_open_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/risk/cases/:id/assign', mutate, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'risk_case_assign_refused', 'idempotency_key_required');
    const id = parseCaseId(request.params.id);
    if (!id) return refuse(request, reply, 'risk_case_assign_refused', 'not_found');
    try {
      const outcome = await service.assignCase(setup.pool, id, actorOf(request), key);
      if (outcome.kind !== 'ok') return refuse(request, reply, 'risk_case_assign_refused', outcome.kind);
      request.log.info({ event: 'risk_case_assigned', caseId: id });
      return ok(reply, outcome.case);
    } catch (err) {
      return internalFailure(request, reply, err, 'risk_case_assign_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/risk/holds/:id/release', mutate, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'risk_hold_release_refused', 'idempotency_key_required');
    const id = parseHoldId(request.params.id);
    if (!id) return refuse(request, reply, 'risk_hold_release_refused', 'not_found');
    const body = parseReleaseHoldBody(request.body);
    if (!body) return refuse(request, reply, 'risk_hold_release_refused', 'validation_failed');
    try {
      const outcome = await service.releaseHold(setup.pool, id, body, actorOf(request), key);
      if (outcome.kind !== 'ok') return refuse(request, reply, 'risk_hold_release_refused', outcome.kind);
      request.log.info({ event: 'risk_hold_released', holdId: id });
      return ok(reply, outcome.hold);
    } catch (err) {
      return internalFailure(request, reply, err, 'risk_hold_release_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/risk/cases/:id/resolve', mutate, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'risk_case_resolve_refused', 'idempotency_key_required');
    const id = parseCaseId(request.params.id);
    if (!id) return refuse(request, reply, 'risk_case_resolve_refused', 'not_found');
    const body = parseResolveBody(request.body);
    if (!body) return refuse(request, reply, 'risk_case_resolve_refused', 'validation_failed');
    try {
      const outcome = await service.resolveCase(setup.pool, id, body, actorOf(request), setup.log, key);
      if (outcome.kind !== 'ok') return refuse(request, reply, 'risk_case_resolve_refused', outcome.kind);
      request.log.info({ event: 'risk_case_resolved', caseId: id, resolution: outcome.case.resolution });
      return ok(reply, outcome.case);
    } catch (err) {
      return internalFailure(request, reply, err, 'risk_case_resolve_failed_internal');
    }
  });
}
