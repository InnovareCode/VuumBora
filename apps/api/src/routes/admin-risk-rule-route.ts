/**
 * Rotas do PAINEL para as REGRAS do antifraude (`risk_rules`) — fase A3 (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §A3/§A6; contrato `AdminRiskPort` em `packages/api-client/src/admin/types.ts`). Caminhos RELATIVOS a `/v1/admin`.
 *
 *   GET  /risk/rules              o catálogo fechado inteiro (14 linhas)
 *   POST /risk/rules/:code  { action?, enabled?, threshold?, windowHours?, holdHours?, expectedConfigVersion, stepUp? }
 *
 * Papel: SÓ `dono` nas duas rotas (§A6, tabela de papéis — diferente de `/risk/cases`, que `operacao`
 * também acessa). Step-up CONDICIONAL (só quando a mudança liga/ativa uma regra `hold`) é decidido no
 * serviço, não aqui — esta rota só traduz a resposta `step_up_required`/`step_up_failed`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import { parseRuleCode, parseRulePatchBody } from '../domain/risk-rule.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { twoFactorConfig } from '../lib/two-factor-config.js';
import { sendStepUpFailure } from './admin-step-up-http.js';
import * as service from '../services/risk-rule-service.js';
import type { SettingsContext } from '../services/risk-rule-service.js';

const ERRORS = {
  not_found: [404, 'Regra não encontrada.'],
  validation_failed: [400, 'Dados inválidos. Confira os parâmetros e a versão esperada.'],
  config_conflict: [409, 'Outra sessão salvou esta regra antes. Releia e tente de novo.'],
  step_up_required: [409, 'Esta mudança liga uma contenção automática: confirme com sua senha e o código de duas etapas.'],
  enabled_requires_config: [409, 'Para ligar esta regra, informe limiar e janela antes.'],
  hold_requires_duration: [409, 'Para a ação "conter", informe por quantas horas a contenção dura.'],
  rejected_other: [409, 'Alteração recusada pelo banco.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type AdminRiskRuleRouteErrorCode = keyof typeof ERRORS;

/** O catálogo do servidor, para o teste conferir contra o do `api-client`. */
export const ADMIN_RISK_RULE_ROUTE_ERRORS: Readonly<Record<AdminRiskRuleRouteErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<AdminRiskRuleRouteErrorCode, { readonly status: number; readonly message: string }>;

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: AdminRiskRuleRouteErrorCode, details?: Record<string, unknown>) {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false as const, error: { code, message, ...(details ? { details } : {}) } };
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

function contextOf(request: FastifyRequest): SettingsContext {
  return { ipAddress: request.ip, encryptionKey: twoFactorConfig.encryptionKey, twoFactor: twoFactorConfig, log: request.log };
}

export interface AdminRiskRuleRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

const requireOwner = requireAdminRole('dono');

export function registerAdminRiskRuleRoutes(app: FastifyInstance, setup: AdminRiskRuleRouteSetup): void {
  const read = { ...adminRouteRateLimit(), preHandler: requireOwner };
  const mutate = { ...adminRouteRateLimit(), preHandler: [requireOwner, requireCsrfToken] };

  app.get('/risk/rules', read, async (_request, reply) => {
    try {
      return ok(reply, await service.listRiskRulesForAdmin(setup.pool));
    } catch (err) {
      return internalFailure(_request, reply, err, 'risk_rules_list_failed_internal');
    }
  });

  app.post<{ Params: { code: string } }>('/risk/rules/:code', mutate, async (request, reply) => {
    const code = parseRuleCode(request.params.code);
    if (!code) return refuse(request, reply, 'risk_rule_update_refused', 'not_found');
    const patch = parseRulePatchBody(request.body);
    if (!patch) return refuse(request, reply, 'risk_rule_update_refused', 'validation_failed');

    try {
      const outcome = await service.updateRiskRuleForAdmin(setup.pool, request.admin!, code, patch, contextOf(request));
      switch (outcome.kind) {
        case 'not_found':
          return refuse(request, reply, 'risk_rule_update_refused', 'not_found');
        case 'conflict':
          return refuse(request, reply, 'risk_rule_update_refused', 'config_conflict');
        case 'step_up_required':
          return refuse(request, reply, 'risk_rule_update_refused', 'step_up_required');
        case 'step_up_failed':
          return sendStepUpFailure(request, reply, outcome.failure);
        case 'rejected': {
          const code2 = outcome.reason === 'other' ? 'rejected_other' : outcome.reason;
          return refuse(request, reply, 'risk_rule_update_refused', code2, { constraint: outcome.constraint });
        }
        case 'ok':
          request.log.info({ event: 'risk_rule_updated', code });
          return ok(reply, outcome.row);
      }
    } catch (err) {
      return internalFailure(request, reply, err, 'risk_rule_update_failed_internal');
    }
  });
}
