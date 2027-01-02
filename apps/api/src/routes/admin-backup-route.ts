/**
 * Rotas HTTP de Configurações > Backup (`docs/contrato-admin-backup.md`). Só traduz requisição/resposta;
 * a regra mora em `admin-backup-service.ts`. Caminhos relativos a `/v1/admin/settings/backup`. Molde:
 * `admin-email-settings-route.ts`. Só `dono` (nenhuma outra função vê isto); toda mutação exige CSRF, e
 * as sensíveis (agendamento, credencial do Google, chave, desconectar) exigem step-up.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  backupKeySchema,
  emptyRequestSchema,
  googleDisconnectSchema,
  googleFinishSchema,
  googleStartSchema,
  parsePage,
  saveBackupSettingsSchema,
  saveGoogleCredentialsSchema,
  verifyRequestSchema,
  BACKUP_PAGE_SIZE,
} from '../domain/backup-settings.js';
import { pool } from '../db.js';
import { env } from '../env.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { twoFactorConfig } from '../lib/two-factor-config.js';
import {
  disconnectGoogle,
  enqueueBackupRequest,
  finishGoogleAuth,
  generateOrReplaceBackupKey,
  getBackupOverview,
  getBackupRequestView,
  listFilesPage,
  listRunsPage,
  saveBackupSchedule,
  saveGoogleCredentials,
  startGoogleAuth,
  type BackupServiceContext,
} from '../services/admin-backup-service.js';
import { sendStepUpFailure } from './admin-step-up-http.js';

const requireOwner = requireAdminRole('dono');
const requireOwnerMutation = [requireOwner, requireCsrfToken];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sendValidationFailed(reply: FastifyReply, fields: readonly string[]): void {
  reply.code(400).send({ ok: false, error: { code: 'validation_failed', message: 'Dados inválidos.', fields } });
}

function fieldsOf(issues: readonly { path: readonly PropertyKey[] }[]): string[] {
  return [...new Set(issues.map((issue) => String(issue.path[0] ?? '')))];
}

function sendIncomplete(reply: FastifyReply, missing: readonly string[]): void {
  reply.code(409).send({ ok: false, error: { code: 'backup_incomplete', message: 'Configuração incompleta para esta ação.', missing } });
}

function sendBusy(reply: FastifyReply): void {
  reply.code(409).send({ ok: false, error: { code: 'backup_busy', message: 'Já existe um pedido deste tipo em andamento.' } });
}

function sendServiceOffline(reply: FastifyReply): void {
  reply.code(503).send({ ok: false, error: { code: 'backup_service_offline', message: 'O serviço de backup está sem sinal; tente novamente mais tarde.' } });
}

/** `ADMIN_TOTP_ENCRYPTION_KEY` ausente: nenhuma rota que assina `backup_settings` pode gravar (§"Assinatura"). */
function sendSigningUnavailable(reply: FastifyReply): void {
  reply.code(503).send({ ok: false, error: { code: 'backup_signing_unavailable', message: 'Configuração do servidor incompleta (chave de assinatura ausente); contate o responsável técnico.' } });
}

/** `ADMIN_ALLOWED_ORIGINS[0]` é a origem do painel — a mesma que recebe o redirecionamento OAuth (§"Google" do contrato). */
function contextOf(request: FastifyRequest): BackupServiceContext {
  return {
    ipAddress: request.ip,
    twoFactor: twoFactorConfig,
    log: request.log,
    panelOrigin: env.ADMIN_ALLOWED_ORIGINS[0] ?? '',
    serverMasterKey: env.ADMIN_TOTP_ENCRYPTION_KEY ?? null,
  };
}

export function registerAdminBackupRoutes(app: FastifyInstance): void {
  app.get('/settings/backup', { ...adminRouteRateLimit(), preHandler: requireOwner }, async (request, reply) => {
    reply.code(200).send({ ok: true, data: await getBackupOverview(pool, contextOf(request)) });
  });

  app.get('/settings/backup/runs', { ...adminRouteRateLimit(), preHandler: requireOwner }, async (request, reply) => {
    const page = parsePage((request.query as Record<string, unknown>)['page']);
    reply.code(200).send({ ok: true, data: await listRunsPage(pool, page, BACKUP_PAGE_SIZE) });
  });

  app.get('/settings/backup/files', { ...adminRouteRateLimit(), preHandler: requireOwner }, async (request, reply) => {
    const page = parsePage((request.query as Record<string, unknown>)['page']);
    reply.code(200).send({ ok: true, data: await listFilesPage(pool, page, BACKUP_PAGE_SIZE) });
  });

  app.get('/settings/backup/requests/:id', { ...adminRouteRateLimit(), preHandler: requireOwner }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!UUID_PATTERN.test(id)) return reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Pedido não encontrado.' } });
    const view = await getBackupRequestView(pool, id);
    if (!view) return reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Pedido não encontrado.' } });
    reply.code(200).send({ ok: true, data: view });
  });

  app.post('/settings/backup', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = saveBackupSettingsSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await saveBackupSchedule(pool, request.admin!, parsed.data, contextOf(request));
    if (outcome.kind === 'step_up_failed') return sendStepUpFailure(request, reply, outcome.failure);
    if (outcome.kind === 'incomplete') return sendIncomplete(reply, outcome.missing);
    reply.code(200).send({ ok: true, data: outcome.view });
  });

  app.post('/settings/backup/google/credentials', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = saveGoogleCredentialsSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await saveGoogleCredentials(pool, request.admin!, parsed.data, contextOf(request));
    if (outcome.kind === 'step_up_failed') return sendStepUpFailure(request, reply, outcome.failure);
    if (outcome.kind === 'service_offline') return sendServiceOffline(reply);
    if (outcome.kind === 'signing_unavailable') return sendSigningUnavailable(reply);
    reply.code(200).send({ ok: true, data: outcome.view });
  });

  app.post('/settings/backup/google/start', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = googleStartSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await startGoogleAuth(pool, request.admin!, parsed.data.stepUp, contextOf(request));
    if (outcome.kind === 'step_up_failed') return sendStepUpFailure(request, reply, outcome.failure);
    if (outcome.kind === 'incomplete') return sendIncomplete(reply, outcome.missing);
    reply.code(200).send({ ok: true, data: { url: outcome.url } });
  });

  // CSRF normal (é mutação); SEM step-up (ver admin-backup-service.ts#finishGoogleAuth) — a sessão + o desafio de 10 min bastam.
  app.post('/settings/backup/google/finish', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = googleFinishSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await finishGoogleAuth(pool, request.admin!, parsed.data, contextOf(request));
    if (outcome.kind === 'state_invalid') return reply.code(400).send({ ok: false, error: { code: 'google_state_invalid', message: 'Link de retorno do Google inválido ou vencido. Inicie de novo.' } });
    if (outcome.kind === 'service_offline') return sendServiceOffline(reply);
    if (outcome.kind === 'signing_unavailable') return sendSigningUnavailable(reply);
    if (outcome.kind === 'busy') return sendBusy(reply);
    reply.code(202).send({ ok: true, data: outcome.request });
  });

  app.post('/settings/backup/google/disconnect', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = googleDisconnectSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await disconnectGoogle(pool, request.admin!, parsed.data.stepUp, contextOf(request));
    if (outcome.kind === 'step_up_failed') return sendStepUpFailure(request, reply, outcome.failure);
    if (outcome.kind === 'busy') return sendBusy(reply);
    reply.code(202).send({ ok: true, data: outcome.request });
  });

  app.post('/settings/backup/key', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = backupKeySchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));

    const outcome = await generateOrReplaceBackupKey(pool, request.admin!, parsed.data, contextOf(request));
    if (outcome.kind === 'step_up_failed') return sendStepUpFailure(request, reply, outcome.failure);
    if (outcome.kind === 'service_offline') return sendServiceOffline(reply);
    if (outcome.kind === 'signing_unavailable') return sendSigningUnavailable(reply);
    if (outcome.kind === 'already_exists') return reply.code(409).send({ ok: false, error: { code: 'backup_key_exists', message: 'Já existe uma chave de backup. Confirme a troca com replace=true.' } });
    // Chave completa só aqui, uma única vez: sem cache no navegador nem em qualquer proxy no caminho.
    reply.header('Cache-Control', 'no-store').code(200).send({ ok: true, data: outcome.material });
  });

  app.post('/settings/backup/run', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = emptyRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));
    const outcome = await enqueueBackupRequest(pool, request.admin!, 'run', null, contextOf(request));
    if (outcome.kind === 'incomplete') return sendIncomplete(reply, outcome.missing);
    if (outcome.kind === 'service_offline') return sendServiceOffline(reply);
    if (outcome.kind === 'busy') return sendBusy(reply);
    if (outcome.kind === 'file_not_found') return reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Arquivo não encontrado no catálogo.' } });
    reply.code(202).send({ ok: true, data: outcome.request });
  });

  app.post('/settings/backup/verify', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = verifyRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));
    const outcome = await enqueueBackupRequest(pool, request.admin!, 'verify', parsed.data.fileId ?? null, contextOf(request));
    if (outcome.kind === 'incomplete') return sendIncomplete(reply, outcome.missing);
    if (outcome.kind === 'service_offline') return sendServiceOffline(reply);
    if (outcome.kind === 'busy') return sendBusy(reply);
    if (outcome.kind === 'file_not_found') return reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Arquivo não encontrado no catálogo.' } });
    reply.code(202).send({ ok: true, data: outcome.request });
  });

  app.post('/settings/backup/test-connection', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = emptyRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));
    const outcome = await enqueueBackupRequest(pool, request.admin!, 'test_connection', null, contextOf(request));
    if (outcome.kind === 'incomplete') return sendIncomplete(reply, outcome.missing);
    if (outcome.kind === 'service_offline') return sendServiceOffline(reply);
    if (outcome.kind === 'busy') return sendBusy(reply);
    if (outcome.kind === 'file_not_found') return reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Arquivo não encontrado no catálogo.' } });
    reply.code(202).send({ ok: true, data: outcome.request });
  });

  app.post('/settings/backup/files/refresh', { ...adminRouteRateLimit(), preHandler: requireOwnerMutation }, async (request, reply) => {
    const parsed = emptyRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationFailed(reply, fieldsOf(parsed.error.issues));
    const outcome = await enqueueBackupRequest(pool, request.admin!, 'refresh_files', null, contextOf(request));
    if (outcome.kind === 'incomplete') return sendIncomplete(reply, outcome.missing);
    if (outcome.kind === 'service_offline') return sendServiceOffline(reply);
    if (outcome.kind === 'busy') return sendBusy(reply);
    if (outcome.kind === 'file_not_found') return reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Arquivo não encontrado no catálogo.' } });
    reply.code(202).send({ ok: true, data: outcome.request });
  });
}
