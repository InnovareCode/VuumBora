/**
 * Rota PÚBLICA da fase L2 da fila LGPD (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B5/§B7, LG4/LG5):
 *
 *   GET /v1/privacy/exports/:token
 *
 * Sem sessão, sem cookie, sem CSRF — o titular não precisa ter conta nem acesso ao app (§B5). É a
 * superfície mais exposta desta fatia: token de uso único, resposta IDÊNTICA para token inexistente,
 * vencido ou já usado (LG4) e limite de tentativa PRÓPRIO (`PRIVACY_EXPORT_ROUTE_RATE_LIMIT_MAX`, balde
 * GROSSO por /48 IPv6 — `routeRateLimitKey`, o mesmo das rotas que gastam recurso caro).
 *
 * `Cache-Control: no-store` sempre: o corpo é dado pessoal completo, nunca pode sobrar num proxy/CDN.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { userAgentFamily } from '../domain/auth.js';
import { pool } from '../db.js';
import { env } from '../env.js';
import { loadAuthConfig } from '../lib/auth-config.js';
import { ipBucket, routeRateLimitKey } from '../lib/ip-bucket.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { hmacHex } from '../lib/token-crypto.js';
import { viewExport } from '../services/privacy-export-service.js';

const ERRORS = {
  not_found: [404, 'Link inválido, vencido ou já usado.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type PrivacyExportRouteErrorCode = keyof typeof ERRORS;

/** O catálogo do servidor, para o teste conferir contra o do `api-client`. */
export const PRIVACY_EXPORT_ROUTE_ERRORS: Readonly<Record<PrivacyExportRouteErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<PrivacyExportRouteErrorCode, { readonly status: number; readonly message: string }>;

function refuse(request: FastifyRequest, reply: FastifyReply, code: PrivacyExportRouteErrorCode) {
  const [status, message] = ERRORS[code];
  request.log.info({ event: 'privacy_export_view_refused', reason: code });
  reply.code(status).header('Cache-Control', 'no-store');
  return { ok: false as const, error: { code, message } };
}

function ok<T>(reply: FastifyReply, data: T) {
  reply.code(200).header('Cache-Control', 'no-store');
  return { ok: true as const, data };
}

function internalFailure(request: FastifyRequest, reply: FastifyReply, err: unknown) {
  request.log.error({ event: 'privacy_export_view_failed_internal', ...describeErrorForLog(err) });
  reply.code(503).header('Cache-Control', 'no-store');
  return { ok: false as const, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
}

/** `[A-Za-z0-9_-]{43}` — exatamente o formato de `newOpaqueToken()` (`lib/token-crypto.ts`, 32 bytes em
 * base64url sem padding). Fora disso, nem vale a pena consultar o banco: 404 direto (mesma resposta de
 * token inventado, LG4 — rejeitar na forma não distingue nada que a consulta já não distinguiria). */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{32,64}$/;

export function registerPrivacyExportRoutes(app: FastifyInstance): void {
  const limit = () => ({
    config: {
      rateLimit: {
        max: env.PRIVACY_EXPORT_ROUTE_RATE_LIMIT_MAX,
        timeWindow: env.PRIVACY_EXPORT_ROUTE_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
        keyGenerator: routeRateLimitKey,
      },
    },
  });

  // `AUTH_PEPPER` (lib/auth-config.ts): só para o `ip_hash` do `access_log` (mesmo HMAC de `auth-http.ts#contextOf`).
  // Sem ele, `ipHash` fica `null` — a rota segue funcionando (§B5 não depende da identidade dos apps).
  const authConfig = loadAuthConfig();

  app.get<{ Params: { token: string } }>('/v1/privacy/exports/:token', limit(), async (request, reply) => {
    const token = request.params.token;
    if (typeof token !== 'string' || !TOKEN_FORMAT.test(token)) return refuse(request, reply, 'not_found');
    try {
      const outcome = await viewExport(pool, token, {
        ipHash: authConfig && request.ip ? hmacHex(authConfig.pepper, ipBucket(request.ip)) : null,
        userAgentFamily: userAgentFamily(typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined),
        requestId: String(request.id),
      });
      if (outcome.kind === 'not_found') return refuse(request, reply, 'not_found');
      return ok(reply, outcome.pkg);
    } catch (err) {
      return internalFailure(request, reply, err);
    }
  });
}
