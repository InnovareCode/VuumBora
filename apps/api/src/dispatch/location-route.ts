/**
 * `POST /v1/driver/locations` (M5, fatia C5 — `docs/plano-m5.md` §5, §9 `DriverLocationPort`). Atualiza
 * "agora" (`driver_presence`) com o ponto mais recente do lote e, se o motorista está atribuído a uma
 * corrida não terminal, grava a trilha DURÁVEL (`trip_location_points`, amostrada a >= 10 s pelo `at` —
 * o `UNIQUE(driver_id, at)` da 0028 já deduplica reenvio depois de queda de rede).
 *
 * Limite **por CONTA, não por IP** (§5: "CGNAT, lição da Órion") — `AccountRateLimiter`, mesmo mecanismo de
 * `routes/geo-route.ts`.
 */
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { env } from '../env.js';
import { makeRequireAccount } from '../hooks/require-account.js';
import { requireDriverAccount } from '../hooks/require-driver-account.js';
import { authConfigProblems, loadAuthConfig } from '../lib/auth-config.js';
import { AccountRateLimiter } from '../lib/account-rate-limit.js';
import { rateLimitKey } from '../lib/ip-bucket.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { findActiveTripIdForDriver, insertTripLocationPoints, upsertDriverPresence, type LocationFixInput } from './repository.js';

const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  rate_limited: [429, 'Muitas requisições. Aguarde um pouco.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type DispatchLocationErrorCode = keyof typeof ERRORS;

export const DISPATCH_LOCATION_ROUTE_ERRORS: Readonly<Record<DispatchLocationErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<DispatchLocationErrorCode, { readonly status: number; readonly message: string }>;

interface Failure { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }
interface Success<T> { readonly ok: true; readonly data: T }

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: DispatchLocationErrorCode): Failure {
  const [status, message] = ERRORS[code];
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false, error: { code, message } };
}

function ok<T>(reply: FastifyReply, data: T): Success<T> {
  reply.code(200);
  return { ok: true, data };
}

const MAX_FIXES_PER_BATCH = 60;

const fixSchema = z.object({
  point: z.object({ latitude: z.number().finite().min(-90).max(90), longitude: z.number().finite().min(-180).max(180) }),
  heading: z.number().finite().min(0).max(360).optional(),
  speedMps: z.number().finite().min(0).optional(),
  // Faixa igual ao CHECK `trip_location_points_accuracy_range`/`driver_presence` (0028): o corpo nunca
  // pode propor um valor que o banco recusaria depois.
  accuracyM: z.number().finite().min(0).max(100_000).optional(),
  at: z.string().trim().min(1),
  mocked: z.boolean(),
});
const bodySchema = z.object({ fixes: z.array(fixSchema).min(1).max(MAX_FIXES_PER_BATCH) });

/** `null` = algum `at` não é uma data válida — `400 invalid_body`, nenhum ponto do lote entra (tudo ou nada). */
function toLocationFixes(fixes: readonly z.infer<typeof fixSchema>[]): readonly LocationFixInput[] | null {
  const parsed: LocationFixInput[] = [];
  for (const fix of fixes) {
    const at = new Date(fix.at);
    if (Number.isNaN(at.getTime())) return null;
    parsed.push({ lat: fix.point.latitude, lng: fix.point.longitude, heading: fix.heading ?? null, accuracyM: fix.accuracyM ?? null, mocked: fix.mocked, at });
  }
  return parsed;
}

export interface DispatchLocationRouteSetup {
  readonly pool: Pool;
  readonly log: FastifyBaseLogger;
  readonly now?: () => number;
}

export function registerDispatchLocationRoutes(app: FastifyInstance, setup: DispatchLocationRouteSetup): void {
  const limit = () => ({ config: { rateLimit: { max: env.DISPATCH_ROUTES_RATE_LIMIT_MAX, timeWindow: '1 minute', keyGenerator: rateLimitKey } } });
  const accountLimiter = new AccountRateLimiter(env.DISPATCH_LOCATIONS_PER_MINUTE, 60_000, setup.now ?? Date.now);

  const authConfig = loadAuthConfig();
  if (!authConfig) {
    app.log.error({ event: 'dispatch_location_routes_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    app.post('/v1/driver/locations', limit(), async (_request, reply) => {
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    });
    return;
  }
  const requireAccount = makeRequireAccount(authConfig);
  const driverOnly = { ...limit(), preHandler: [requireAccount, requireDriverAccount] };

  app.addHook('onRequest', (request, reply, done) => {
    if (request.url.split('?')[0] === '/v1/driver/locations') reply.header('Cache-Control', 'no-store');
    done();
  });

  app.post('/v1/driver/locations', driverOnly, async (request, reply) => {
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) return refuse(request, reply, 'dispatch_locations_refused', 'invalid_body');
    const fixes = toLocationFixes(parsed.data.fixes);
    if (!fixes) return refuse(request, reply, 'dispatch_locations_refused', 'invalid_body');

    const driverId = request.authAccount!.accountId;
    const limited = accountLimiter.take(driverId);
    if (!limited.allowed) {
      reply.header('Retry-After', String(limited.retryAfterSeconds));
      return refuse(request, reply, 'dispatch_locations_refused', 'rate_limited');
    }

    try {
      // O ponto mais recente do lote é o que vale para "agora" (§5) — o lote pode chegar fora de ordem
      // depois de uma queda de rede; `upsertDriverPresence` já descarta qualquer ponto mais velho que o
      // gravado (`WHERE fix_at <= EXCLUDED.fix_at`), então passar cada um em sequência dá o mesmo resultado
      // de passar só o mais recente, sem precisar ordenar aqui.
      const client = await setup.pool.connect();
      try {
        await client.query('BEGIN');
        for (const fix of fixes) await upsertDriverPresence(client, driverId, fix);
        const activeTripId = await findActiveTripIdForDriver(client, driverId);
        if (activeTripId) await insertTripLocationPoints(client, activeTripId, driverId, fixes);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
      return ok(reply, undefined);
    } catch (err) {
      request.log.error({ event: 'dispatch_locations_failed_internal', ...describeErrorForLog(err) });
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    }
  });
}
