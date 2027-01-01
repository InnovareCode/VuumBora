/**
 * Lugares salvos do passageiro: casa, trabalho e favoritos (migração 0068).
 *
 *   GET    /v1/saved-places       → { places: SavedPlace[] }   casa, trabalho e depois os favoritos
 *   PUT    /v1/saved-places/:id   cria ou altera; o `id` (UUID) nasce no app, então repetir o envio não duplica
 *   DELETE /v1/saved-places/:id   idempotente
 *
 * Casa e trabalho são únicos: salvar outro substitui. Endereço e coordenada nunca vão para o log.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isUuid } from '../domain/driver-onboarding.js';
import { makeRequireAccount } from '../hooks/require-account.js';
import { requirePassengerAccount } from '../hooks/require-passenger-account.js';
import { appPollIpLimit, limitPerAccount } from '../lib/account-rate-limit.js';
import { authConfigProblems, loadAuthConfig } from '../lib/auth-config.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { deleteSavedPlace, listSavedPlaces, MAX_SAVED_PLACES, saveSavedPlace } from '../repositories/saved-place-repository.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  not_found: [404, 'Lugar não encontrado.'],
  limit_reached: [409, `Você já salvou ${MAX_SAVED_PLACES} lugares. Apague um para salvar outro.`],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;
type SavedPlaceErrorCode = keyof typeof ERRORS;

/** Uma linha só, sem caractere de controle: nome e endereço aparecem em listas. */
// eslint-disable-next-line no-control-regex
const line = (min: number, max: number) => z.string().max(2_000).transform((text) => text.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim()).pipe(z.string().min(min).max(max));
const bodySchema = z.object({
  kind: z.enum(['home', 'work', 'favorite']),
  name: line(1, 40),
  address: line(2, 300),
  neighborhood: line(1, 120).optional(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

export function registerSavedPlaceRoutes(app: FastifyInstance, setup: { readonly pool: Pool }): void {
  const fail = (reply: FastifyReply, code: SavedPlaceErrorCode) => {
    reply.code(ERRORS[code][0]);
    return { ok: false, error: { code, message: ERRORS[code][1] } };
  };
  const refuse = (request: FastifyRequest, reply: FastifyReply, code: SavedPlaceErrorCode) => {
    request.log.info({ event: 'saved_place_refused', reason: code });
    return fail(reply, code);
  };
  const broken = (request: FastifyRequest, reply: FastifyReply, err: unknown) => {
    request.log.error({ event: 'saved_place_failed_internal', ...describeErrorForLog(err) });
    return fail(reply, 'unavailable');
  };

  const authConfig = loadAuthConfig();
  if (!authConfig) {
    app.log.error({ event: 'saved_place_routes_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    const down = async (_request: FastifyRequest, reply: FastifyReply) => fail(reply, 'unavailable');
    app.get('/v1/saved-places', appPollIpLimit(), down);
    app.put('/v1/saved-places/:id', appPollIpLimit(), down);
    app.delete('/v1/saved-places/:id', appPollIpLimit(), down);
    return;
  }

  const noStore = async (_request: FastifyRequest, reply: FastifyReply) => { reply.header('Cache-Control', 'no-store'); };
  const own = { ...appPollIpLimit(), preHandler: [noStore, makeRequireAccount(authConfig), requirePassengerAccount, limitPerAccount()] };

  app.get('/v1/saved-places', own, async (request, reply) => {
    try {
      return { ok: true, data: { places: await listSavedPlaces(setup.pool, request.authAccount!.accountId) } };
    } catch (err) {
      return broken(request, reply, err);
    }
  });

  app.put<{ Params: { id: string } }>('/v1/saved-places/:id', own, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'not_found');
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'invalid_body');
    const { neighborhood, ...rest } = parsed.data;
    const place = { id: request.params.id.toLowerCase(), ...rest, ...(neighborhood ? { neighborhood } : {}) };
    try {
      const outcome = await saveSavedPlace(setup.pool, request.authAccount!.accountId, place);
      return outcome === 'ok' ? { ok: true, data: place } : refuse(request, reply, outcome);
    } catch (err) {
      return broken(request, reply, err);
    }
  });

  app.delete<{ Params: { id: string } }>('/v1/saved-places/:id', own, async (request, reply) => {
    if (!isUuid(request.params.id)) return refuse(request, reply, 'not_found');
    try {
      await deleteSavedPlace(setup.pool, request.authAccount!.accountId, request.params.id);
      return { ok: true, data: {} };
    } catch (err) {
      return broken(request, reply, err);
    }
  });
}
