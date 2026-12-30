/**
 * Rotas HTTP do gateway de pagamento (CFG-F3 de `docs/arquitetura-configuracao-painel.md` §3). Só
 * traduz requisição/resposta; a regra mora em `services/admin-payment-settings-service.ts`. Caminhos
 * relativos a `/v1/admin`. Só GET/POST: mutação é sempre POST, sempre `dono`, sempre step-up (§3.2 — aqui
 * TODO campo é segredo, dinheiro ou roteamento de cobrança, ao contrário de despacho/categorias/geo).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  credentialsRemoveSchema,
  providerParamSchema,
  providerPatchSchema,
  routingPatchSchema,
} from '../domain/admin-payment-settings.js';
import { pool } from '../db.js';
import { env } from '../env.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { twoFactorConfig } from '../lib/two-factor-config.js';
import { UPSTREAM_FAILURE_STATUS } from '../lib/upstream-failure.js';
import {
  getPaymentSettingsForAdmin,
  removeProviderCredentials,
  saveProviderForAdmin,
  saveRoutingForAdmin,
  testProviderConnection,
  type SettingsContext,
} from '../services/admin-payment-settings-service.js';
import { sendStepUpFailure } from './admin-step-up-http.js';

const requireRead = requireAdminRole('dono', 'financeiro');
const requireOwnerMutation = [requireAdminRole('dono'), requireCsrfToken];

/** Instância de produção (§4, FC5/FC6): a MESMA âncora `NODE_ENV` que o resto da API usa para "isto é produção". */
const isProductionInstance = (): boolean => env.NODE_ENV === 'production';

function contextOf(request: FastifyRequest): SettingsContext {
  return { ipAddress: request.ip, encryptionKey: twoFactorConfig.encryptionKey, twoFactor: twoFactorConfig, log: request.log };
}

function sendValidationFailed(reply: FastifyReply, fields: readonly string[]): void {
  reply.code(400).send({ ok: false, error: { code: 'validation_failed', message: 'Dados inválidos.', fields } });
}

function fieldsOf(issues: readonly { path: readonly PropertyKey[] }[]): string[] {
  return [...new Set(issues.map((issue) => String(issue.path[0] ?? '')))];
}

function sendEncryptionUnavailable(reply: FastifyReply): void {
  reply.code(503).send({ ok: false, error: { code: 'encryption_unavailable', message: 'O servidor não tem a chave de cifra configurada; não é possível guardar o segredo no painel.' } });
}

export function registerAdminPaymentSettingsRoutes(app: FastifyInstance): void {
  // --------------------------------------------------------------------------------------------- visão (dono, financeiro)
  app.get('/settings/payment', { ...adminRouteRateLimit(), preHandler: requireRead }, async (_request, reply) => {
    const data = await getPaymentSettingsForAdmin(pool, twoFactorConfig.encryptionKey, isProductionInstance());
    reply.code(200).send({ ok: true, data });
  });

  // ------------------------------------------------------------------------------------- credencial do provedor (dono)
  app.post<{ Params: { provider: string } }>('/settings/payment/providers/:provider', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const params = providerParamSchema.safeParse(request.params);
    if (!params.success) return sendValidationFailed(reply, ['provider']);
    const parsed = providerPatchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await saveProviderForAdmin(pool, request.admin!, params.data.provider, parsed.data, isProductionInstance(), contextOf(request));
    switch (outcome.kind) {
      case 'provider_unknown':
        return reply.code(404).send({ ok: false, error: { code: 'provider_unknown', message: 'Nenhum adaptador registrado para este provedor.' } });
      case 'production_not_allowed_here':
        return reply.code(422).send({ ok: false, error: { code: 'production_not_allowed_here', message: 'Esta instância não pode selecionar o ambiente PRODUCTION.' } });
      case 'empty_patch':
        return sendValidationFailed(reply, []);
      case 'conflict':
        return reply.code(409).send({ ok: false, error: { code: 'config_conflict', message: 'Outra sessão salvou este provedor antes. Releia e tente de novo.' } });
      case 'step_up_failed':
        return sendStepUpFailure(request, reply, outcome.failure);
      case 'encryption_unavailable':
        return sendEncryptionUnavailable(reply);
      case 'ok':
        return reply.code(200).send({ ok: true, data: outcome.view });
    }
  });

  // --------------------------------------------------------------------------------- remover credencial (dono, sempre step-up)
  app.post<{ Params: { provider: string } }>('/settings/payment/providers/:provider/credentials/remove', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const params = providerParamSchema.safeParse(request.params);
    if (!params.success) return sendValidationFailed(reply, ['provider']);
    const parsed = credentialsRemoveSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await removeProviderCredentials(pool, request.admin!, params.data.provider, parsed.data, contextOf(request));
    switch (outcome.kind) {
      case 'provider_unknown':
        return reply.code(404).send({ ok: false, error: { code: 'provider_unknown', message: 'Nenhum adaptador registrado para este provedor.' } });
      case 'not_found':
        return reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Provedor ainda não configurado.' } });
      case 'conflict':
        return reply.code(409).send({ ok: false, error: { code: 'config_conflict', message: 'Outra sessão salvou este provedor antes. Releia e tente de novo.' } });
      case 'step_up_failed':
        return sendStepUpFailure(request, reply, outcome.failure);
      case 'ok':
        return reply.code(200).send({ ok: true, data: outcome.view });
    }
  });

  // ------------------------------------------------------------------------------------------- teste de conexão (dono)
  app.post<{ Params: { provider: string } }>('/settings/payment/providers/:provider/test', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const params = providerParamSchema.safeParse(request.params);
    if (!params.success) return sendValidationFailed(reply, ['provider']);

    const outcome = await testProviderConnection(pool, request.admin!, params.data.provider, contextOf(request));
    switch (outcome.kind) {
      case 'provider_unknown':
        return reply.code(404).send({ ok: false, error: { code: 'provider_unknown', message: 'Nenhum adaptador registrado para este provedor.' } });
      case 'rate_limited':
        return reply
          .code(429)
          .header('Retry-After', String(outcome.retryAfterSeconds))
          .send({ ok: false, error: { code: 'test_rate_limited', message: 'Limite de testes por hora atingido.', retryAfterSeconds: outcome.retryAfterSeconds } });
      case 'not_configured':
        return reply.code(409).send({ ok: false, error: { code: 'payment_gateway_not_configured', message: 'Configure a credencial antes de testar a conexão.', missing: outcome.missing } });
      case 'encryption_unavailable':
        return sendEncryptionUnavailable(reply);
      case 'failed': {
        const credential = outcome.reason === 'invalid_credential' || outcome.reason === 'credential_unreadable';
        const status = credential ? 422 : UPSTREAM_FAILURE_STATUS;
        const code = credential ? 'payment_gateway_credential_invalid' : 'payment_gateway_connection_failed';
        return reply.code(status).send({ ok: false, error: { code, message: 'O teste de conexão falhou.', details: { failure: outcome.reason } } });
      }
      case 'ok':
        return reply.code(200).send({ ok: true, data: { environment: outcome.environment, accountLabel: outcome.accountLabel } });
    }
  });

  // --------------------------------------------------------------------------------------------- roteamento (dono)
  app.post('/settings/payment/routing', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = routingPatchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await saveRoutingForAdmin(pool, request.admin!, parsed.data, contextOf(request));
    switch (outcome.kind) {
      case 'empty_patch':
        return sendValidationFailed(reply, []);
      case 'conflict':
        return reply.code(409).send({ ok: false, error: { code: 'config_conflict', message: 'Outra sessão salvou o roteamento antes. Releia e tente de novo.' } });
      case 'step_up_failed':
        return sendStepUpFailure(request, reply, outcome.failure);
      case 'provider_not_ready':
        return reply
          .code(409)
          .send({ ok: false, error: { code: 'provider_not_ready', message: 'O provedor selecionado não está pronto para atender esta família.', details: { family: outcome.family, provider: outcome.provider, missing: outcome.missing } } });
      case 'ok':
        return reply.code(200).send({ ok: true, data: outcome.routing });
    }
  });
}
