/**
 * Rotas HTTP da configuração operacional do painel (despacho, categorias, geografia/Mapbox,
 * armazenamento de documentos — F1/F2 de `docs/arquitetura-configuracao-painel.md`). Só traduz
 * requisição/resposta; a regra mora em `services/admin-operations-settings-service.ts`. Caminhos
 * relativos a `/v1/admin`. Só GET/POST (CORS do admin, `app.ts`): mutação é sempre POST.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  categoryPatchSchema,
  categorySlugParamSchema,
  cityCodeParamSchema,
  dispatchSettingsPatchSchema,
  documentStorageSettingsPatchSchema,
  geoSettingsPatchSchema,
} from '../domain/admin-operations-settings.js';
import { pool } from '../db.js';
import { requireAdmin, requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { refuseAndStop } from '../lib/early-reply.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { twoFactorConfig } from '../lib/two-factor-config.js';
import {
  getDispatchSettingsForAdmin,
  getDocumentStorageSettingsForAdmin,
  getGeoSettingsForAdmin,
  listCategoriesForAdmin,
  saveCategoryForAdmin,
  saveDispatchSettingsForAdmin,
  saveDocumentStorageSettingsForAdmin,
  saveGeoSettingsForAdmin,
  type SettingsContext,
} from '../services/admin-operations-settings-service.js';
import { sendStepUpFailure } from './admin-step-up-http.js';

const requireOperationsAccess = requireAdminRole('dono', 'operacao');
const requireOwner = requireAdminRole('dono');
const requireOperationsMutation = [requireOperationsAccess, requireCsrfToken];
const requireOwnerMutation = [requireOwner, requireCsrfToken];

/**
 * Categorias têm papel CONDICIONAL ao corpo (`docs/arquitetura-configuracao-painel.md` §3.2): texto/ordem é
 * `dono`+`operacao`; ligar/desligar ou conceder liberação jurídica é só `dono`. O corpo já está parseado
 * (Fastify faz isso antes do `preHandler`) — aqui é só uma espiada bruta, a validação de forma de verdade é
 * o `categoryPatchSchema` no handler.
 */
async function requireCategoryWriteAccess(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await requireAdmin(request, reply);
  if (reply.sent) return;

  const body = request.body;
  const sensitive = typeof body === 'object' && body !== null && (
    (body as Record<string, unknown>)['isEnabled'] !== undefined || (body as Record<string, unknown>)['grantLegalClearance'] === true
  );
  const allowed: readonly string[] = sensitive ? ['dono'] : ['dono', 'operacao'];
  if (!allowed.includes(request.admin!.role)) {
    await refuseAndStop(reply, 403, { ok: false, error: { code: 'forbidden', message: 'Seu papel não tem acesso a este recurso.' } });
  }
}
const requireCategoryMutation = [requireCategoryWriteAccess, requireCsrfToken];

function sendValidationFailed(reply: FastifyReply, fields: readonly string[]): void {
  reply.code(400).send({ ok: false, error: { code: 'validation_failed', message: 'Dados inválidos.', fields } });
}

function fieldsOf(issues: readonly { path: readonly PropertyKey[] }[]): string[] {
  return [...new Set(issues.map((issue) => String(issue.path[0] ?? '')))];
}

function contextOf(request: FastifyRequest): SettingsContext {
  return { ipAddress: request.ip, encryptionKey: twoFactorConfig.encryptionKey, twoFactor: twoFactorConfig, log: request.log };
}

function sendEncryptionUnavailable(reply: FastifyReply): void {
  reply.code(503).send({ ok: false, error: { code: 'encryption_unavailable', message: 'O servidor não tem a chave de cifra configurada; não é possível guardar o segredo no painel.' } });
}

export function registerAdminOperationsSettingsRoutes(app: FastifyInstance): void {
  // ---------------------------------------------------------------------------------------------- despacho (G5)
  app.get<{ Params: { city: string } }>('/settings/dispatch/:city', { ...adminRouteRateLimit(), preHandler: requireOperationsAccess }, async (request, reply) => {
    const params = cityCodeParamSchema.safeParse(request.params);
    if (!params.success) return sendValidationFailed(reply, ['city']);
    const outcome = await getDispatchSettingsForAdmin(pool, params.data.city);
    if (outcome.kind === 'not_found') return reply.code(404).send({ ok: false, error: { code: 'city_not_found', message: 'Cidade sem configuração de despacho.' } });
    reply.code(200).send({ ok: true, data: outcome.row });
  });

  app.post<{ Params: { city: string } }>('/settings/dispatch/:city', { ...adminRouteRateLimit(), preHandler: requireOperationsMutation }, async (request, reply) => {
    const params = cityCodeParamSchema.safeParse(request.params);
    if (!params.success) return sendValidationFailed(reply, ['city']);
    const parsed = dispatchSettingsPatchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await saveDispatchSettingsForAdmin(pool, request.admin!, params.data.city, parsed.data, contextOf(request));
    switch (outcome.kind) {
      case 'not_found':
        return reply.code(404).send({ ok: false, error: { code: 'city_not_found', message: 'Cidade sem configuração de despacho.' } });
      case 'empty_patch':
        return sendValidationFailed(reply, []);
      case 'conflict':
        return reply.code(409).send({ ok: false, error: { code: 'config_conflict', message: 'Outra sessão salvou esta configuração antes. Releia e tente de novo.' } });
      case 'rejected':
        return reply.code(400).send({ ok: false, error: { code: 'validation_failed', message: 'Combinação de valores inválida (ex.: tempo de busca menor que o da oferta, ou raio máximo menor que o inicial).', details: { constraint: outcome.constraint } } });
      case 'ok':
        return reply.code(200).send({ ok: true, data: outcome.row });
    }
  });

  // --------------------------------------------------------------------------------------------- categorias (G6)
  app.get('/settings/categories', { ...adminRouteRateLimit(), preHandler: requireOperationsAccess }, async (_request, reply) => {
    reply.code(200).send({ ok: true, data: await listCategoriesForAdmin(pool) });
  });

  app.post<{ Params: { slug: string } }>('/settings/categories/:slug', { ...adminRouteRateLimit(), preHandler: requireCategoryMutation }, async (request, reply) => {
    const params = categorySlugParamSchema.safeParse(request.params);
    if (!params.success) return sendValidationFailed(reply, ['slug']);
    const parsed = categoryPatchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await saveCategoryForAdmin(pool, request.admin!, params.data.slug, parsed.data, contextOf(request));
    switch (outcome.kind) {
      case 'not_found':
        return reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Categoria não encontrada.' } });
      case 'empty_patch':
        return sendValidationFailed(reply, []);
      case 'conflict':
        return reply.code(409).send({ ok: false, error: { code: 'config_conflict', message: 'Outra sessão salvou esta categoria antes. Releia e tente de novo.' } });
      case 'step_up_failed':
        return sendStepUpFailure(request, reply, outcome.failure);
      case 'rejected': {
        const byReason = {
          legal_clearance_pending: [409, 'Esta categoria precisa de liberação jurídica antes de ser ligada (D-08/D-09).'] as const,
          fare_missing: [409, 'Publique uma tarifa com valor para esta categoria antes de ligá-la.'] as const,
          legal_cleared_by_not_owner: [403, 'Só o dono, com acesso ativo, concede a liberação jurídica.'] as const,
          legal_clearance_immutable: [409, 'A liberação jurídica já concedida não pode ser alterada.'] as const,
          other: [409, 'Alteração recusada pelo banco.'] as const,
        };
        const [status, message] = byReason[outcome.reason];
        return reply.code(status).send({ ok: false, error: { code: outcome.reason, message, details: { constraint: outcome.constraint } } });
      }
      case 'ok':
        return reply.code(200).send({ ok: true, data: outcome.row });
    }
  });

  // -------------------------------------------------------------------------------------------- geografia (G3)
  app.get('/settings/geo', { ...adminRouteRateLimit(), preHandler: requireOwner }, async (_request, reply) => {
    reply.code(200).send({ ok: true, data: await getGeoSettingsForAdmin(pool, twoFactorConfig.encryptionKey) });
  });

  app.post('/settings/geo', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = geoSettingsPatchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await saveGeoSettingsForAdmin(pool, request.admin!, parsed.data, contextOf(request));
    switch (outcome.kind) {
      case 'empty_patch':
        return sendValidationFailed(reply, []);
      case 'conflict':
        return reply.code(409).send({ ok: false, error: { code: 'config_conflict', message: 'Outra sessão salvou esta configuração antes. Releia e tente de novo.' } });
      case 'step_up_failed':
        return sendStepUpFailure(request, reply, outcome.failure);
      case 'encryption_unavailable':
        return sendEncryptionUnavailable(reply);
      case 'cache_locked':
        return reply.code(422).send({ ok: false, error: { code: 'geo_cache_locked', message: 'O cache de busca do Mapbox está travado em 0 até a decisão sobre a licença do plano com o fornecedor.' } });
      case 'ok':
        return reply.code(200).send({ ok: true, data: outcome.view });
    }
  });

  // ------------------------------------------------------------------------------- armazenamento de documentos (G4)
  app.get('/settings/document-storage', { ...adminRouteRateLimit(), preHandler: requireOwner }, async (_request, reply) => {
    reply.code(200).send({ ok: true, data: await getDocumentStorageSettingsForAdmin(pool, twoFactorConfig.encryptionKey) });
  });

  app.post('/settings/document-storage', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = documentStorageSettingsPatchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await saveDocumentStorageSettingsForAdmin(pool, request.admin!, parsed.data, contextOf(request));
    switch (outcome.kind) {
      case 'empty_patch':
        return sendValidationFailed(reply, []);
      case 'conflict':
        return reply.code(409).send({ ok: false, error: { code: 'config_conflict', message: 'Outra sessão salvou esta configuração antes. Releia e tente de novo.' } });
      case 'step_up_failed':
        return sendStepUpFailure(request, reply, outcome.failure);
      case 'encryption_unavailable':
        return sendEncryptionUnavailable(reply);
      case 'ok':
        return reply.code(200).send({ ok: true, data: outcome.view });
    }
  });
}
