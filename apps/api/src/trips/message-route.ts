/**
 * Conversa da corrida (A9). Os dois lados têm as mesmas três rotas, só muda o caminho:
 *
 *   GET  /v1/trips/:id/messages        e  /v1/driver/trips/:id/messages        a conversa inteira
 *   POST /v1/trips/:id/messages        e  /v1/driver/trips/:id/messages        envia { clientId, text }
 *   POST /v1/trips/:id/messages/read   e  /v1/driver/trips/:id/messages/read   marca como lido até { lastId }
 *
 * O envio não usa `Idempotency-Key`: aquela tabela guarda o corpo por 24 h, e a conversa some no fim da corrida. Quem
 * evita a mensagem em dobro é o `clientId`. Limites por conta, não por endereço: passageiro e motorista podem estar no
 * mesmo Wi-Fi.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isUuid } from '../domain/driver-onboarding.js';
import { makeRequireAccount } from '../hooks/require-account.js';
import { requireDriverAccount } from '../hooks/require-driver-account.js';
import { requirePassengerAccount } from '../hooks/require-passenger-account.js';
import { AccountRateLimiter, appPollIpLimit, limitPerAccount } from '../lib/account-rate-limit.js';
import { authConfigProblems, loadAuthConfig } from '../lib/auth-config.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { cleanMessageText, getConversation, markConversationRead, MESSAGE_MAX_LENGTH, sendMessage, type MessageRole } from './message-service.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  not_found: [404, 'Corrida não encontrada.'],
  conversation_closed: [409, 'A conversa terminou junto com a corrida.'],
  too_many_messages: [429, 'Muitas mensagens seguidas. Espere um pouco.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;
type MessageErrorCode = keyof typeof ERRORS;

export const MESSAGE_ROUTE_ERRORS = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<MessageErrorCode, { readonly status: number; readonly message: string }>;

const MESSAGES_PER_MINUTE = 30;
const sendBodySchema = z.object({ clientId: z.string().uuid(), text: z.string().max(4_000).transform(cleanMessageText).pipe(z.string().min(1).max(MESSAGE_MAX_LENGTH)) });
const readBodySchema = z.object({ lastId: z.string().uuid() });

export function registerTripMessageRoutes(app: FastifyInstance, setup: { readonly pool: Pool }): void {
  const fail = (reply: FastifyReply, code: MessageErrorCode) => {
    reply.code(ERRORS[code][0]);
    return { ok: false, error: { code, message: ERRORS[code][1] } };
  };
  const refuse = (request: FastifyRequest, reply: FastifyReply, code: MessageErrorCode) => {
    request.log.info({ event: 'trip_message_refused', reason: code });
    return fail(reply, code);
  };
  const broken = (request: FastifyRequest, reply: FastifyReply, err: unknown) => {
    request.log.error({ event: 'trip_message_failed_internal', ...describeErrorForLog(err) });
    return fail(reply, 'unavailable');
  };

  const sides = [['passenger', '/v1/trips/:id/messages'], ['driver', '/v1/driver/trips/:id/messages']] as const satisfies readonly (readonly [MessageRole, string])[];
  const authConfig = loadAuthConfig();
  if (!authConfig) {
    app.log.error({ event: 'trip_message_routes_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    const down = async (_request: FastifyRequest, reply: FastifyReply) => fail(reply, 'unavailable');
    for (const [, path] of sides) {
      app.get(path, appPollIpLimit(), down);
      app.post(path, appPollIpLimit(), down);
      app.post(`${path}/read`, appPollIpLimit(), down);
    }
    return;
  }

  const requireAccount = makeRequireAccount(authConfig);
  const sending = new AccountRateLimiter(MESSAGES_PER_MINUTE, 60_000);
  const noStore = async (_request: FastifyRequest, reply: FastifyReply) => { reply.header('Cache-Control', 'no-store'); };

  for (const [role, path] of sides) {
    const own = { ...appPollIpLimit(), preHandler: [noStore, requireAccount, role === 'driver' ? requireDriverAccount : requirePassengerAccount, limitPerAccount()] };

    app.get<{ Params: { id: string } }>(path, own, async (request, reply) => {
      if (!isUuid(request.params.id)) return refuse(request, reply, 'not_found');
      try {
        const data = await getConversation(setup.pool, role, request.authAccount!.accountId, request.params.id);
        return data ? { ok: true, data } : refuse(request, reply, 'not_found');
      } catch (err) {
        return broken(request, reply, err);
      }
    });

    app.post<{ Params: { id: string } }>(path, own, async (request, reply) => {
      if (!isUuid(request.params.id)) return refuse(request, reply, 'not_found');
      const parsed = sendBodySchema.safeParse(request.body);
      if (!parsed.success) return refuse(request, reply, 'invalid_body');
      const { accountId } = request.authAccount!;
      const taken = sending.take(accountId);
      if (!taken.allowed) {
        reply.header('Retry-After', String(taken.retryAfterSeconds));
        return refuse(request, reply, 'too_many_messages');
      }
      try {
        const outcome = await sendMessage(setup.pool, role, accountId, request.params.id, parsed.data);
        return outcome.kind === 'ok' ? { ok: true, data: outcome.message } : refuse(request, reply, outcome.kind);
      } catch (err) {
        return broken(request, reply, err);
      }
    });

    app.post<{ Params: { id: string } }>(`${path}/read`, own, async (request, reply) => {
      if (!isUuid(request.params.id)) return refuse(request, reply, 'not_found');
      const parsed = readBodySchema.safeParse(request.body);
      if (!parsed.success) return refuse(request, reply, 'invalid_body');
      try {
        const found = await markConversationRead(setup.pool, role, request.authAccount!.accountId, request.params.id, parsed.data.lastId);
        return found ? { ok: true, data: {} } : refuse(request, reply, 'not_found');
      } catch (err) {
        return broken(request, reply, err);
      }
    });
  }
}
