/**
 * Login com Google, só para passageiro (`docs/plano-login-google.md` §2.2, fatia V1): `/v1/auth/google/*`.
 * Mesmo envelope, mesmo `Cache-Control: no-store` (hook em `auth-route.ts`) e a mesma classe de limite por IP
 * ("credenciais e códigos") das demais rotas de identidade. Sem `GOOGLE_OAUTH_AUDIENCES` válida, as QUATRO rotas
 * abaixo respondem `503 google_unavailable` — o resto do login (`/v1/auth/login`, etc.) continua de pé.
 */
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { googleAuthSchema, googleCompleteSchema, googleLinkSchema, googleNonceSchema } from '../domain/google-auth.js';
import type { AuthConfig } from '../lib/auth-config.js';
import { runInBackground } from '../lib/background-tasks.js';
import { loadGoogleAuthConfig, type GoogleAuthConfig } from '../lib/google-auth-config.js';
import { createGoogleIdTokenVerifier, type GoogleIdTokenVerifier } from '../lib/google-id-token-verifier.js';
import type { IpLimitRouteOptions } from '../lib/ip-rate-limits.js';
import type { LegalConfig } from '../lib/legal-config.js';
import type { MailPort } from '../lib/mail-port.js';
import * as google from '../services/google-auth-service.js';
import { deliverGoogleLinkedNotice } from '../services/code-delivery.js';
import type { AuthenticatedSession } from '../services/identity-service.js';
import { consentOutdated, consentUnavailable, contextOf, fail, invalidBody, mailFailureLogger, tooManyAttempts, unavailable } from './auth-http.js';

export interface GoogleAuthRoutesOptions {
  /** Omitido = lê `GOOGLE_OAUTH_AUDIENCES` do ambiente; `null` = força indisponível (as 4 rotas respondem 503). */
  readonly config?: GoogleAuthConfig | null;
  /** Só os testes: JWKS LOCAL (chaves geradas no próprio teste), nunca a rede. Omitido = chaves reais do Google. */
  readonly verifier?: GoogleIdTokenVerifier;
}

/** Mesma forma de `signed_in` em login/refresh: a conta + os 4 campos de token, nunca mais nem menos. */
function sessionPayload(session: AuthenticatedSession) {
  const { account, accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt } = session;
  return { account, accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt };
}

export interface ResolvedGoogleAuth {
  readonly config: GoogleAuthConfig;
  readonly verifier: GoogleIdTokenVerifier;
}

/**
 * `ipLimit` é a fábrica da classe "credenciais e códigos" (`lib/ip-rate-limits.ts`): contadores próprios por rota.
 * Devolve a config + o verificador RESOLVIDOS (ou `null`, sem Google disponível) para `auth-route.ts` reaproveitar
 * no `delete-account` pelo Google (§2.3): a MESMA instância de verificador em toda a identidade, nunca duas.
 */
export function registerGoogleAuthRoutes(
  app: FastifyInstance,
  config: AuthConfig,
  legal: LegalConfig | null,
  mail: MailPort,
  ipLimit: () => IpLimitRouteOptions,
  options: GoogleAuthRoutesOptions = {},
): ResolvedGoogleAuth | null {
  const googleConfig = options.config === undefined ? loadGoogleAuthConfig() : options.config;

  if (!googleConfig) {
    app.log.warn({ event: 'auth_google_unavailable', reason: 'config_missing' });
    for (const path of ['/v1/auth/google/nonce', '/v1/auth/google', '/v1/auth/google/complete', '/v1/auth/google/link']) {
      app.post(path, async (_request, reply) => fail(reply, 503, 'google_unavailable', 'Login com Google indisponível no momento.'));
    }
    return null;
  }

  const verifier = options.verifier ?? createGoogleIdTokenVerifier(googleConfig.audiences);

  app.post('/v1/auth/google/nonce', ipLimit(), async (request, reply) => {
    const parsed = googleNonceSchema.safeParse(request.body);
    if (!parsed.success) return invalidBody(request, reply, 'auth_google_nonce_rejected');
    try {
      const result = await google.requestNonce(pool, config, parsed.data.accountType);
      if (result.kind === 'provider_not_enabled') {
        request.log.info({ event: 'auth_google_nonce_rejected', reason: 'provider_not_enabled' });
        return fail(reply, 403, 'provider_not_enabled', 'O login com Google não está disponível para este tipo de conta.');
      }
      return reply.code(200).send({ ok: true, data: { nonce: result.nonce, expiresAt: result.expiresAt.toISOString() } });
    } catch (err) {
      return unavailable(request, reply, err, 'auth_google_nonce_failed_internal');
    }
  });

  app.post('/v1/auth/google', ipLimit(), async (request, reply) => {
    const parsed = googleAuthSchema.safeParse(request.body);
    if (!parsed.success) return invalidBody(request, reply, 'auth_google_rejected');
    try {
      const result = await google.authenticateWithGoogle(pool, config, verifier, parsed.data, contextOf(request, config));
      if (result.kind === 'provider_not_enabled') {
        request.log.info({ event: 'auth_google_rejected', reason: 'provider_not_enabled' });
        return fail(reply, 403, 'provider_not_enabled', 'O login com Google não está disponível para este tipo de conta.');
      }
      if (result.kind === 'invalid_token') {
        request.log.info({ event: 'auth_google_rejected', reason: 'invalid_token' });
        return fail(reply, 401, 'invalid_google_token', 'Não foi possível confirmar sua conta Google. Tente novamente.');
      }
      if (result.kind === 'email_unverified') {
        request.log.info({ event: 'auth_google_rejected', reason: 'email_unverified' });
        return fail(reply, 403, 'google_email_unverified', 'O e-mail da sua conta Google não está verificado.');
      }
      if (result.kind === 'blocked_account') {
        request.log.info({ event: 'auth_google_rejected', reason: 'blocked_account' });
        return fail(reply, 401, 'invalid_credentials', 'E-mail/ID ou senha incorretos.');
      }
      if (result.kind === 'signed_in') {
        request.log.info({ event: 'auth_google_signin_succeeded', accountId: result.session.account.id });
        return reply.code(200).send({ ok: true, data: { status: 'signed_in', ...sessionPayload(result.session) } });
      }
      if (result.kind === 'signup_required') {
        request.log.info({ event: 'auth_google_signup_required' });
        return reply.code(200).send({
          ok: true,
          data: { status: 'signup_required', signupTicket: result.signupTicket, signupTicketExpiresAt: result.signupTicketExpiresAt.toISOString(), profile: result.profile },
        });
      }
      request.log.info({ event: 'auth_google_link_required' });
      return reply.code(200).send({
        ok: true,
        data: { status: 'link_required', linkTicket: result.linkTicket, linkTicketExpiresAt: result.linkTicketExpiresAt.toISOString(), email: result.email },
      });
    } catch (err) {
      return unavailable(request, reply, err, 'auth_google_failed_internal');
    }
  });

  app.post('/v1/auth/google/complete', ipLimit(), async (request, reply) => {
    const parsed = googleCompleteSchema.safeParse(request.body);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      if (field === 'birthDate') return invalidBody(request, reply, 'auth_google_complete_rejected', 'invalid_birth_date', 'Informe a data de nascimento no formato AAAA-MM-DD.');
      if (field === 'termsAccepted' || field === 'privacyAccepted' || field === 'termsVersion' || field === 'privacyVersion') {
        return invalidBody(request, reply, 'auth_google_complete_rejected', 'consent_required', 'É preciso aceitar os Termos de Uso e a Política de Privacidade.');
      }
      return invalidBody(request, reply, 'auth_google_complete_rejected');
    }
    try {
      const { signupTicket, fullName, birthDate, phone, termsVersion, privacyVersion, device } = parsed.data;
      const result = await google.completeSignup(pool, config, legal, { signupTicket, fullName, birthDate, phone, termsVersion, privacyVersion, device }, contextOf(request, config));
      if (result.kind === 'ticket_invalid') {
        request.log.info({ event: 'auth_google_complete_rejected', reason: 'ticket_invalid' });
        return fail(reply, 400, 'ticket_invalid', 'Ticket inválido, vencido ou já usado. Comece de novo pelo botão do Google.');
      }
      if (result.kind === 'email_taken') {
        request.log.info({ event: 'auth_google_complete_rejected', reason: 'email_taken' });
        return fail(reply, 409, 'email_taken', 'Este e-mail já está cadastrado.');
      }
      if (result.kind === 'consent_unavailable') {
        request.log.error({ event: 'auth_google_complete_unavailable', reason: 'legal_documents_unavailable' });
        return consentUnavailable(reply);
      }
      if (result.kind === 'consent_outdated') {
        request.log.info({ event: 'auth_google_complete_rejected', reason: 'consent_outdated' });
        return consentOutdated(reply, result.current);
      }
      if (result.kind === 'underage') {
        request.log.info({ event: 'auth_google_complete_rejected', reason: 'underage' });
        return fail(reply, 403, 'underage', 'É preciso ter 18 anos ou mais para criar uma conta.');
      }
      if (result.kind === 'invalid_birth_date') {
        request.log.info({ event: 'auth_google_complete_rejected', reason: 'invalid_birth_date' });
        return fail(reply, 400, 'invalid_birth_date', 'Data de nascimento inválida. Use o formato AAAA-MM-DD.');
      }
      if (result.kind === 'invalid_phone') return invalidBody(request, reply, 'auth_google_complete_rejected', 'invalid_phone', 'Telefone inválido.');
      request.log.info({ event: 'auth_google_signed_up', accountId: result.session.account.id });
      return reply.code(201).send({ ok: true, data: { status: 'signed_in', ...sessionPayload(result.session) } });
    } catch (err) {
      return unavailable(request, reply, err, 'auth_google_complete_failed_internal');
    }
  });

  app.post('/v1/auth/google/link', ipLimit(), async (request, reply) => {
    const parsed = googleLinkSchema.safeParse(request.body);
    if (!parsed.success) return invalidBody(request, reply, 'auth_google_link_rejected');
    try {
      const result = await google.linkAccount(pool, config, parsed.data, contextOf(request, config));
      if (result.kind === 'ticket_invalid') {
        request.log.info({ event: 'auth_google_link_rejected', reason: 'ticket_invalid' });
        return fail(reply, 400, 'ticket_invalid', 'Ticket inválido, vencido ou já usado. Comece de novo pelo botão do Google.');
      }
      if (result.kind === 'blocked') {
        request.log.warn({ event: 'auth_google_link_blocked' });
        return tooManyAttempts(reply, result.retryAfterSeconds);
      }
      if (result.kind === 'wrong_password') {
        request.log.info({ event: 'auth_google_link_rejected', reason: 'wrong_password' });
        // 403 (não 401): mesmo motivo do `wrong_password` do delete-account — evita a renovação automática do cliente.
        return fail(reply, 403, 'wrong_password', 'Senha incorreta.');
      }
      request.log.info({ event: 'auth_google_linked', accountId: result.session.account.id });
      runInBackground(
        async () => {
          await deliverGoogleLinkedNotice({ mail, onMailFailure: mailFailureLogger(request.log) }, { to: result.email, fullName: result.fullName });
        },
        (err) => mailFailureLogger(request.log)('google_linked_notice', err),
      );
      return reply.code(200).send({ ok: true, data: { status: 'signed_in', ...sessionPayload(result.session) } });
    } catch (err) {
      return unavailable(request, reply, err, 'auth_google_link_failed_internal');
    }
  });

  return { config: googleConfig, verifier };
}
