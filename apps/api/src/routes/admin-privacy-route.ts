/**
 * Rotas do PAINEL para a fila LGPD — fases L0+L1 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B7;
 * contrato `AdminPrivacyPort` em `packages/api-client/src/admin/types.ts`). Caminhos RELATIVOS a `/v1/admin`.
 *
 *   GET  /privacy/requests?status&type&due&cursor&limit        fila (auditada: `privacy_request.listed`)
 *   POST /privacy/requests  { type, requesterEmail, description?, receivedAt }  registra pedido de e-mail
 *   GET  /privacy/requests/:id                                  detalhe com a trilha (auditada: `.viewed`)
 *   POST /privacy/subject-lookup  { email }                     busca conta/candidatura/inscrição (L1)
 *   POST /privacy/requests/:id/subject  { subjectKind, subjectId, expectedVersion }         vincula (L1)
 *   POST /privacy/requests/:id/risk-case  { riskCaseId, expectedVersion }    vincula ao caso do antifraude
 *        que originou a contenção (L7, art. 20) — só `type=automated_review`; sobe o caso para `priority: 'high'`
 *   POST /privacy/requests/:id/identity/send-code                manda código ao e-mail da CONTA (L1)
 *   POST /privacy/requests/:id/identity/confirm  { code, expectedVersion } OU
 *        { method:"manual", note, expectedVersion }              confere identidade (L1)
 *   POST /privacy/requests/:id/fulfil/correction  { fullName?, phone? }    corrige a CONTA vinculada (L3)
 *   POST /privacy/requests/:id/fulfil/export  { stepUp }             gera e manda o link de uso único (L2)
 *   POST /privacy/requests/:id/fulfil/deletion  { stepUp }            elimina o sujeito vinculado (L4)
 *
 * Papéis: `dono` e `suporte` (§B7 — é quem lê o `contato@` na prática, LG-D1); `manual` só `dono`
 * (checado no SERVIÇO, não aqui — a rota recusa com o mesmo `forbidden` de `requireAdminRole`).
 * `fulfil/correction`/`fulfil/export`/`fulfil/deletion` são **só `dono`** (LG-D2) — checados NA ROTA
 * (`requireAdminRole('dono')`), diferente do `manual` acima. `fulfil/export` e `fulfil/deletion` também
 * exigem STEP-UP (senha + TOTP, §B7: "sessão roubada = exfiltrar dado pessoal de qualquer pessoa"/
 * "irreversível") — `fulfil/correction` não.
 *
 * `Idempotency-Key` NÃO é exigido em L0/L1: o documento só a torna obrigatória em `fulfil/*` (execução
 * irreversível) — `fulfil/correction`/`fulfil/export`/`fulfil/deletion` EXIGEM o cabeçalho (400
 * `idempotency_key_required` sem ele).
 *
 * A leitura PÚBLICA do link (`GET /v1/privacy/exports/:token`) mora em `privacy-export-route.ts` — fora
 * do prefixo `/v1/admin` deste arquivo, sem sessão nem CSRF (§B5: o titular não precisa do painel).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { pool } from '../db.js';
import {
  parseConfirmIdentityBody, parseCorrectionBody, parseCreateRequestBody, parseIdempotencyKey,
  parseLinkRiskCaseBody, parseLinkSubjectBody, parseQueueQuery, parseRequestId, parseSubjectLookupBody,
} from '../domain/privacy-request.js';
import { stepUpSchema } from '../domain/step-up.js';
import { env } from '../env.js';
import { requireAdminRole, requireCsrfToken } from '../hooks/require-admin.js';
import { adminRouteRateLimit } from '../lib/admin-rate-limit.js';
import { loadAuthConfig } from '../lib/auth-config.js';
import { routeRateLimitKey } from '../lib/ip-bucket.js';
import type { MailPort } from '../lib/mail-port.js';
import { loadPrivacyExportConfig } from '../lib/privacy-export-config.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { twoFactorConfig } from '../lib/two-factor-config.js';
import * as deletionService from '../services/privacy-deletion-service.js';
import * as exportService from '../services/privacy-export-service.js';
import * as service from '../services/privacy-request-service.js';
import { sendStepUpFailure } from './admin-step-up-http.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  invalid_cursor: [400, 'Cursor de paginação inválido.'],
  not_found: [404, 'Pedido não encontrado.'],
  subject_not_found: [404, 'Sujeito não encontrado.'],
  // L7 (art. 20, §A3): vincular o pedido ao caso do antifraude.
  risk_case_not_found: [404, 'Caso de risco não encontrado.'],
  request_type_not_applicable: [409, 'Este vínculo só vale para pedidos de revisão de decisão automatizada (art. 20).'],
  subject_mismatch: [409, 'O pedido precisa estar vinculado à mesma conta do caso de risco.'],
  risk_case_already_linked: [409, 'Este pedido já está vinculado a outro caso de risco.'],
  received_at_out_of_range: [422, 'A data em que o e-mail chegou é inválida (não pode ser no futuro nem mais antiga que 30 dias).'],
  request_closed: [409, 'Este pedido já foi encerrado.'],
  request_conflict: [409, 'Outra pessoa já alterou este pedido. Recarregue e tente novamente.'],
  subject_not_linked: [409, 'Vincule o pedido a um sujeito antes de verificar a identidade.'],
  type_not_applicable: [409, 'Este método de verificação não se aplica a este tipo de sujeito.'],
  identity_not_verified: [409, 'Verifique a identidade do titular antes de executar este pedido.'],
  // L4 (fulfil/deletion): corrida não terminal (LG2, migração 0055) e candidatura já vinculada a um motorista.
  active_trip: [409, 'O titular tem uma corrida em andamento. A exclusão só pode ser executada depois que ela terminar.'],
  driver_already_linked: [409, 'Esta candidatura já está vinculada a uma conta de motorista. Exclua a CONTA, não a candidatura.'],
  idempotency_key_reused: [409, 'Esta chave já foi usada com outro conteúdo.'],
  idempotency_key_required: [400, 'Informe o cabeçalho Idempotency-Key.'],
  invalid_code: [400, 'Código incorreto.'],
  code_locked: [429, 'Muitas tentativas com este código. Peça um novo código.'],
  code_expired: [400, 'Código expirado ou inexistente. Peça um novo código.'],
  code_rate_limited: [429, 'Limite de códigos deste pedido hoje foi atingido. Tente novamente mais tarde.'],
  forbidden: [403, 'Seu papel não tem acesso a este recurso.'],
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

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: AdminPrivacyRouteErrorCode, extra?: Record<string, unknown>) {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  const field = FIELD_BY_CODE[code];
  return { ok: false as const, error: { code, message, ...(field ? { fields: { [field]: message } } : {}), ...extra } };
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

const actorOf = (request: FastifyRequest): service.AdminActor => ({ adminId: request.admin!.id, role: request.admin!.role, ipAddress: request.ip });

/** Mesmo molde de `admin-fare-route.ts#contextOf` — `encryptionKey: null` porque o step-up desta fatia não lê segredo cifrado. */
const stepUpContextOf = (request: FastifyRequest): exportService.SettingsContext => ({ ipAddress: request.ip, encryptionKey: null, twoFactor: twoFactorConfig, log: request.log });

/** `POST /privacy/subject-lookup`: §B7 pede "limite de taxa próprio" (é busca de pessoa por e-mail), mais
 * estrito que o teto genérico por rota — bucket NOVO (`routeRateLimitKey`), nunca somado a outra rota. */
function subjectLookupRateLimit() {
  return {
    config: {
      rateLimit: {
        max: env.ADMIN_PRIVACY_SUBJECT_LOOKUP_RATE_LIMIT_MAX,
        timeWindow: env.ADMIN_PRIVACY_SUBJECT_LOOKUP_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
        keyGenerator: routeRateLimitKey,
      },
    },
  };
}

export interface AdminPrivacyRoutesOptions {
  /** Envio do código de verificação (`identity/send-code`). A MESMA instância das outras rotas (app.ts). */
  readonly mail: MailPort;
}

export function registerAdminPrivacyRoutes(app: FastifyInstance, options: AdminPrivacyRoutesOptions): void {
  const requirePrivacyAccess = requireAdminRole('dono', 'suporte');
  const read = { ...adminRouteRateLimit(), preHandler: requirePrivacyAccess };
  const mutate = { ...adminRouteRateLimit(), preHandler: [requirePrivacyAccess, requireCsrfToken] };
  const lookup = { ...subjectLookupRateLimit(), preHandler: [requirePrivacyAccess, requireCsrfToken] };
  // `fulfil/*` é só `dono` (LG-D2, §B7) — matriz PRÓPRIA, mais estrita que `requirePrivacyAccess`.
  const execute = { ...adminRouteRateLimit(), preHandler: [requireAdminRole('dono'), requireCsrfToken] };

  // `AUTH_PEPPER`/`AUTH_EMAIL_CODE_*` (lib/auth-config.ts) — mesmo segredo e mesmos parâmetros da
  // identidade dos apps: `account_email_codes` é a MESMA tabela (migração 0052). Sem config válida,
  // `send-code`/`confirm` (caminho `email_code`) falham fechado (503) — o resto da fila LGPD segue de pé.
  const authConfig = loadAuthConfig();
  if (!authConfig) app.log.error({ event: 'privacy_identity_code_unavailable', reason: 'auth_config_missing_or_invalid' });

  // `PRIVACY_EXPORT_BASE_URL` (lib/privacy-export-config.ts) — fase L2. Sem config válida, `fulfil/export`
  // falha fechado (503); o resto da fila LGPD (inclusive a correção, L3) segue de pé.
  const exportConfig = loadPrivacyExportConfig();
  if (!exportConfig) app.log.error({ event: 'privacy_export_unavailable', reason: 'export_base_url_missing_or_invalid' });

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

  app.post('/privacy/subject-lookup', lookup, async (request, reply) => {
    const body = parseSubjectLookupBody(request.body);
    if (!body) return refuse(request, reply, 'privacy_subject_lookup_refused', 'invalid_body');
    try {
      const result = await service.lookupSubject(pool, body.email, actorOf(request));
      return ok(reply, result);
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_subject_lookup_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/privacy/requests/:id/subject', mutate, async (request, reply) => {
    const id = parseRequestId(request.params.id);
    if (!id) return refuse(request, reply, 'privacy_request_subject_refused', 'not_found');
    const body = parseLinkSubjectBody(request.body);
    if (!body) return refuse(request, reply, 'privacy_request_subject_refused', 'invalid_body');
    try {
      const outcome = await service.linkSubject(pool, id, body, actorOf(request));
      if (outcome.kind !== 'ok') return refuse(request, reply, 'privacy_request_subject_refused', outcome.kind);
      return ok(reply, outcome.request);
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_subject_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/privacy/requests/:id/risk-case', mutate, async (request, reply) => {
    const id = parseRequestId(request.params.id);
    if (!id) return refuse(request, reply, 'privacy_request_risk_case_refused', 'not_found');
    const body = parseLinkRiskCaseBody(request.body);
    if (!body) return refuse(request, reply, 'privacy_request_risk_case_refused', 'invalid_body');
    try {
      const outcome = await service.linkRiskCase(pool, id, body, actorOf(request));
      if (outcome.kind !== 'ok') return refuse(request, reply, 'privacy_request_risk_case_refused', outcome.kind);
      return ok(reply, outcome.request);
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_risk_case_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/privacy/requests/:id/identity/send-code', mutate, async (request, reply) => {
    const id = parseRequestId(request.params.id);
    if (!id) return refuse(request, reply, 'privacy_request_identity_send_code_refused', 'not_found');
    if (!authConfig) return refuse(request, reply, 'privacy_request_identity_send_code_refused', 'unavailable');
    try {
      const outcome = await service.sendIdentityCode(pool, id, actorOf(request), authConfig, {
        mail: options.mail,
        onMailFailure: (kind, err) => request.log.error({ event: 'privacy_identity_mail_send_failed', purpose: kind, ...describeErrorForLog(err) }),
      });
      if (outcome.kind !== 'ok') return refuse(request, reply, 'privacy_request_identity_send_code_refused', outcome.kind);
      return ok(reply, { emailSent: outcome.emailSent });
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_identity_send_code_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/privacy/requests/:id/identity/confirm', mutate, async (request, reply) => {
    const id = parseRequestId(request.params.id);
    if (!id) return refuse(request, reply, 'privacy_request_identity_confirm_refused', 'not_found');
    const body = parseConfirmIdentityBody(request.body);
    if (!body) return refuse(request, reply, 'privacy_request_identity_confirm_refused', 'invalid_body');
    if (body.method === 'email_code' && !authConfig) return refuse(request, reply, 'privacy_request_identity_confirm_refused', 'unavailable');
    try {
      const outcome = await service.confirmIdentity(pool, id, body, actorOf(request), authConfig);
      if (outcome.kind === 'invalid_code') return refuse(request, reply, 'privacy_request_identity_confirm_refused', 'invalid_code', { attemptsLeft: outcome.attemptsLeft });
      if (outcome.kind !== 'ok') return refuse(request, reply, 'privacy_request_identity_confirm_refused', outcome.kind);
      return ok(reply, outcome.request);
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_identity_confirm_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/privacy/requests/:id/fulfil/correction', execute, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'privacy_request_correction_refused', 'idempotency_key_required');
    const body = parseCorrectionBody(request.body);
    if (!body) return refuse(request, reply, 'privacy_request_correction_refused', 'invalid_body');
    const id = parseRequestId(request.params.id);
    if (!id) return refuse(request, reply, 'privacy_request_correction_refused', 'not_found');
    try {
      const outcome = await service.correctSubject(pool, id, body, actorOf(request));
      if (outcome.kind !== 'ok') return refuse(request, reply, 'privacy_request_correction_refused', outcome.kind);
      request.log.info({ event: 'privacy_request_corrected', requestId: id, fields: outcome.fields });
      return ok(reply, { fields: outcome.fields });
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_correction_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/privacy/requests/:id/fulfil/export', execute, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'privacy_request_export_refused', 'idempotency_key_required');
    const parsed = stepUpSchema.safeParse((request.body as Record<string, unknown> | null)?.['stepUp']);
    if (!parsed.success) return refuse(request, reply, 'privacy_request_export_refused', 'invalid_body');
    const id = parseRequestId(request.params.id);
    if (!id) return refuse(request, reply, 'privacy_request_export_refused', 'not_found');
    try {
      const outcome = await exportService.fulfilExport(
        pool, id, { stepUp: parsed.data }, actorOf(request), request.admin!, key, stepUpContextOf(request), exportConfig,
        { mail: options.mail, onMailFailure: (kind, err) => request.log.error({ event: 'privacy_export_mail_send_failed', purpose: kind, ...describeErrorForLog(err) }) },
      );
      if (outcome.kind === 'step_up_failed') return sendStepUpFailure(request, reply, outcome.failure);
      if (outcome.kind !== 'ok') return refuse(request, reply, 'privacy_request_export_refused', outcome.kind);
      request.log.info({ event: 'privacy_request_export_sent', requestId: id, emailSent: outcome.emailSent });
      return ok(reply, { emailSent: outcome.emailSent, expiresAt: outcome.expiresAt });
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_export_failed_internal');
    }
  });

  app.post<{ Params: { id: string } }>('/privacy/requests/:id/fulfil/deletion', execute, async (request, reply) => {
    const key = parseIdempotencyKey(request.headers['idempotency-key']);
    if (!key) return refuse(request, reply, 'privacy_request_deletion_refused', 'idempotency_key_required');
    const parsed = stepUpSchema.safeParse((request.body as Record<string, unknown> | null)?.['stepUp']);
    if (!parsed.success) return refuse(request, reply, 'privacy_request_deletion_refused', 'invalid_body');
    const id = parseRequestId(request.params.id);
    if (!id) return refuse(request, reply, 'privacy_request_deletion_refused', 'not_found');
    // Mesma config da identidade dos apps (lib/auth-config.ts): deleteAccountRow precisa do hash
    // descartável no mesmo custo de bcrypt do login/cadastro — sem config válida, falha fechado.
    if (!authConfig) return refuse(request, reply, 'privacy_request_deletion_refused', 'unavailable');
    try {
      const outcome = await deletionService.fulfilDeletion(
        pool, id, { stepUp: parsed.data }, actorOf(request), request.admin!, key, stepUpContextOf(request), authConfig.bcryptCost,
      );
      if (outcome.kind === 'step_up_failed') return sendStepUpFailure(request, reply, outcome.failure);
      if (outcome.kind !== 'ok') return refuse(request, reply, 'privacy_request_deletion_refused', outcome.kind);
      request.log.info({ event: 'privacy_request_deletion_executed', requestId: id, outcome: outcome.outcome });
      return ok(reply, { outcome: outcome.outcome });
    } catch (err) {
      return internalFailure(request, reply, err, 'privacy_request_deletion_failed_internal');
    }
  });
}
