/**
 * `PUT/DELETE /v1/devices/push-token` (M5, fatia C13 — docs/plano-m5.md §12; decisão M5-3). Qualquer conta
 * autenticada (passageiro OU motorista) registra, troca ou apaga o token FCM deste aparelho. Camadas: rota
 * (aqui, validação + autenticação) → `repositories/push-device-repository.ts` (SQL, migração 0062).
 *
 * Família PÚBLICA (Bearer, sem cookie) — mesmo CORS de `dispatch/location-route.ts`.
 */
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { env } from '../env.js';
import { makeRequireAccount } from '../hooks/require-account.js';
import { authConfigProblems, loadAuthConfig } from '../lib/auth-config.js';
import { routeRateLimitKey } from '../lib/ip-bucket.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { accountTypeOf } from '../repositories/driver-repository.js';
import { deletePushDeviceTokenForAccount, upsertPushDeviceToken } from '../repositories/push-device-repository.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  unauthorized: [401, 'Sessão inválida ou expirada.'],
  rate_limited: [429, 'Muitas requisições. Aguarde um pouco.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

type ErrorCode = keyof typeof ERRORS;

interface Failure { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }
interface Success<T> { readonly ok: true; readonly data: T }

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: ErrorCode): Failure {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false, error: { code, message } };
}

function ok<T>(reply: FastifyReply, data: T): Success<T> {
  reply.code(200);
  return { ok: true, data };
}

// Até 4096 chars (lib/push-config.ts/migração 0062 usam o mesmo teto): o FCM documenta tokens de até ~4 KB.
const putBodySchema = z.object({
  token: z.string().trim().min(16).max(4096),
  platform: z.enum(['android', 'ios']),
});
const deleteBodySchema = z.object({ token: z.string().trim().min(1).max(4096) });

export interface DevicesPushRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
}

export function registerDevicesPushRoutes(app: FastifyInstance, setup: DevicesPushRouteSetup): void {
  const limit = { config: { rateLimit: { max: env.DEVICES_PUSH_ROUTES_RATE_LIMIT_MAX, timeWindow: '1 minute', keyGenerator: routeRateLimitKey } } };

  const authConfig = loadAuthConfig();
  if (!authConfig) {
    app.log.error({ event: 'devices_push_routes_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    const unavailable = async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    };
    app.put('/v1/devices/push-token', limit, unavailable);
    app.delete('/v1/devices/push-token', limit, unavailable);
    return;
  }
  const requireAccount = makeRequireAccount(authConfig);
  const authed = { ...limit, preHandler: [requireAccount] };

  app.put('/v1/devices/push-token', authed, async (request, reply) => {
    const parsed = putBodySchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'devices_push_token_put_refused', 'invalid_body');

    const accountId = request.authAccount!.accountId;
    try {
      // account_type vem do BANCO (imutável, 0010) — nunca de algo que o cliente mande (mesmo padrão de
      // `require-driver-account.ts`/`require-passenger-account.ts`).
      const accountType = await accountTypeOf(setup.pool, accountId);
      if (accountType !== 'passenger' && accountType !== 'driver') {
        return refuse(request, reply, 'devices_push_token_put_refused', 'unauthorized');
      }
      await upsertPushDeviceToken(setup.pool, { accountId, accountType, platform: parsed.data.platform, pushToken: parsed.data.token });
      return ok(reply, undefined);
    } catch (err) {
      request.log.error({ event: 'devices_push_token_put_failed_internal', ...describeErrorForLog(err) });
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    }
  });

  app.delete('/v1/devices/push-token', authed, async (request, reply) => {
    const parsed = deleteBodySchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'devices_push_token_delete_refused', 'invalid_body');

    const accountId = request.authAccount!.accountId;
    try {
      // Idempotente por desenho (DELETE do logout): token já apagado, ou de outra conta, ou nunca existiu —
      // sempre `200 ok`, nunca `404` (não há nada para o app tratar como erro ao sair).
      await deletePushDeviceTokenForAccount(setup.pool, accountId, parsed.data.token);
      return ok(reply, undefined);
    } catch (err) {
      request.log.error({ event: 'devices_push_token_delete_failed_internal', ...describeErrorForLog(err) });
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    }
  });
}
