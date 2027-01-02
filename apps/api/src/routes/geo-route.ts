/**
 * Rotas de geografia e cotação do PASSAGEIRO (M4, fatias G3 e G4 do `docs/plano-m3-m4.md` §3), com token de conta:
 *
 *   GET  /v1/geo/search?q&kind&near   busca: pontos próprios + Geocoding v6 + Search Box   → { results: GeoSearchResult[] }
 *   GET  /v1/geo/reverse?lat&lng      nome do ponto do pino                                → { label, lat, lng, inServiceArea }
 *   GET  /v1/service-area             área ativa (polígono GeoJSON [lng, lat] + bbox)     → ServiceArea
 *   GET  /v1/geo/nearby-drivers?lat&lng  carros livres por perto, em posição aproximada → { drivers: { lat, lng }[] }
 *   GET  /v1/categories               só as categorias LIGADAS                             → RideCategory[]
 *   POST /v1/quotes                   rota no servidor, preço fechado, assinado, 5 min     → { route, quotes }
 *   GET  /v1/quotes/:id               a cotação, se não venceu                             → FareQuote
 *
 * Contrato do app: `packages/api-client/src/passenger/geo-types.ts` (`GeoPort`, `FareQuotePort`, catálogo
 * `GEO_QUOTE_ERRORS`); o adaptador http traduz estes erros com `apiErrorFromServerReply`.
 *
 * Quem pode: busca, pino, área e categorias aceitam conta de passageiro e de motorista (o app do motorista também mostra
 * mapa); cotar e ler cotação, só passageiro (`403 not_passenger_account`).
 *
 * Sem `MAPBOX_SERVER_TOKEN`: busca, pino e cotação respondem `503 geo_unavailable` (área, categorias e leitura de cotação
 * seguem). Falha do Mapbox com token: `503 geo_unavailable` (busca, pino) ou `503 route_unavailable` (cotação). As duas
 * famílias são `unavailable` no app.
 *
 * Limites: por IP em cada rota (`GEO_ROUTES_RATE_LIMIT_MAX`/min, antes da autenticação, que consulta o banco) e POR CONTA
 * dentro da rota, por minuto E por dia (busca, pino e cotação: `GEO_SEARCH_PER_*`, `GEO_REVERSE_PER_*`, `QUOTES_PER_*`) → 429
 * `rate_limited` com `Retry-After`. `kind=any` é UMA chamada (conta uma vez no limite). A cotação ainda tem um TERCEIRO teto,
 * dedicado e bem mais apertado por minuto (`QUOTE_SUPPLY_PROBE_PER_MINUTE`) — mitigação de trilateração via `availability`
 * (ver `dispatch/estimate-supply.ts`). Acima de tudo, o teto DIÁRIO GLOBAL por motor do Mapbox (`lib/geo-budget.ts`): esgotado,
 * 503 `geo_unavailable` e o evento `geo_budget_exhausted` no log.
 *
 * Aceite pendente (M-3): nada aqui cria compromisso (o compromisso é o pedido da corrida, M5): exceções declaradas em
 * `test/consent-gate-coverage.test.ts`.
 *
 * Dado pessoal: o texto buscado e as coordenadas vêm na querystring (o log só leva o caminho, `app.ts`) ou no corpo, e
 * nenhum log daqui leva texto, coordenada ou rótulo — só contagens, fonte e motivo de falha. Busca, pino e cotação
 * respondem `Cache-Control: no-store`; área e categorias, `private, max-age=60`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { pool } from '../db.js';
import { parseReverseQuery, parseSearchQuery } from '../domain/geo-search.js';
import { isUuid } from '../domain/driver-onboarding.js';
import { isQuoteId, parseQuoteBody } from '../domain/quote-input.js';
import { makeRequireAccount } from '../hooks/require-account.js';
import { requirePassengerAccount } from '../hooks/require-passenger-account.js';
import { requireDriverAccount } from '../hooks/require-driver-account.js';
import { createNearbyDrivers, MIN_CELLS_TO_SHOW } from '../dispatch/nearby-drivers.js';
import { createSupplyEstimator } from '../dispatch/estimate-supply.js';
import { AccountRateLimiter, limitPerAccount } from '../lib/account-rate-limit.js';
import { parseDriverRouteBody } from '../domain/driver-route-request.js';
import { buildDriverRoute } from '../domain/driver-route-steps.js';
import { GeoDailyBudget, withDailyBudget } from '../lib/geo-budget.js';
import { authConfigProblems, loadAuthConfig } from '../lib/auth-config.js';
import type { GeoConfig } from '../lib/geo-config.js';
import type { GeoRuntime } from '../lib/geo-runtime.js';
import { rateLimitKey } from '../lib/ip-bucket.js';
import { GeoProviderError, type GeoProvider } from '../lib/mapbox.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { TripLegCounter } from '../lib/trip-leg-counter.js';
import { UPSTREAM_FAILURE_STATUS } from '../lib/upstream-failure.js';
import { isNearBox, FALLBACK_BBOX } from '../domain/geo-search.js';
import { createGeoService, GEO_CITY_CODE, type GeoService } from '../services/geo-service.js';
import { createQuoteService, type QuoteService } from '../services/quote-service.js';
import { getLatestTripLocation } from '../realtime/location-query.js';
import { isTripVisibleTo } from '../realtime/visibility.js';
import { getTripById } from '../trips/repository.js';

/** Código → (status, mensagem pt-BR). As mesmas mensagens de `GEO_QUOTE_ERRORS` (o teste confere status e código). */
const ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  not_passenger_account: [403, 'Esta conta não é de passageiro.'],
  /** A3 (antifraude): contenção `no_new_trips` vigente (`risk_holds`) — texto nunca diz qual regra disparou (§A6). */
  account_under_review: [403, 'Sua conta está em análise. Fale com contato@vuumbora.com.br'],
  not_found: [404, 'Cotação não encontrada.'],
  quote_expired: [409, 'O preço venceu. Calcule de novo.'],
  outside_service_area: [422, 'Ainda não atendemos este trajeto.'],
  route_too_short: [422, 'O destino está muito perto da origem.'],
  rate_limited: [429, 'Muitas buscas seguidas. Aguarde um pouco.'],
  route_unavailable: [UPSTREAM_FAILURE_STATUS, 'Não conseguimos calcular a rota agora.'],
  geo_unavailable: [UPSTREAM_FAILURE_STATUS, 'Não conseguimos buscar endereços agora.'],
  fare_not_configured: [503, 'As corridas ainda não estão disponíveis.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type GeoErrorCode = keyof typeof ERRORS;

/** O catálogo do servidor, para o teste conferir contra o do `api-client`. */
export const GEO_ROUTE_ERRORS: Readonly<Record<GeoErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<GeoErrorCode, { readonly status: number; readonly message: string }>;

/**
 * F1 (navegação do motorista): catálogo PRÓPRIO (não `ERRORS`/`GEO_ROUTE_ERRORS` acima) — mesmos códigos
 * `rate_limited`/`route_unavailable`/`unavailable` do resto do arquivo (mesmo SENTIDO), mas `not_found` e
 * `invalid_body` aqui falam de CORRIDA, não de cotação, e `trip_state`/`invalid_position` são só desta rota.
 */
const DRIVER_NAV_ERRORS = {
  invalid_body: [400, 'Dados inválidos.'],
  invalid_position: [400, 'Posição inválida.'],
  not_driver_account: [403, 'Esta conta não é de motorista.'],
  not_found: [404, 'Corrida não encontrada.'],
  trip_state: [409, 'Esta corrida não está numa fase com rota para mostrar.'],
  rate_limited: [429, 'Muitas chamadas seguidas. Aguarde um pouco.'],
  route_unavailable: [UPSTREAM_FAILURE_STATUS, 'Não conseguimos calcular a rota agora.'],
  unavailable: [503, 'Serviço indisponível no momento.'],
} as const satisfies Record<string, readonly [number, string]>;

export type DriverNavErrorCode = keyof typeof DRIVER_NAV_ERRORS;

/** O catálogo do servidor desta rota, para o teste conferir contra o do `api-client`. */
export const DRIVER_ROUTE_NAV_ERRORS: Readonly<Record<DriverNavErrorCode, { readonly status: number; readonly message: string }>> = Object.fromEntries(
  Object.entries(DRIVER_NAV_ERRORS).map(([code, [status, message]]) => [code, { status, message }]),
) as Record<DriverNavErrorCode, { readonly status: number; readonly message: string }>;

/**
 * `geo_unavailable` sem token configurado ou com o teto diário esgotado: a recusa é da casa, não falha do Mapbox.
 * Status e `code` são os mesmos (ver `lib/upstream-failure.ts`); quem separa os dois casos é o log.
 */
const GEO_NOT_CONFIGURED_STATUS = 503;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Caminho da corrida: o app só repete quando o motorista sai dele, então isto é folga, não ritmo. */
const TRIP_ROUTE_PER_MINUTE = 6;
const TRIP_ROUTE_PER_DAY = 200;
/** Daqui para cima, o que resta do teto diário de rotas fica para a cotação: sem ela ninguém pede corrida. */
const TRIP_ROUTE_BUDGET_SHARE = 0.8;

/**
 * F1 (navegação do motorista, `docs/plano-navegacao-no-app.md` §2): por motorista, 6/min e 300/dia (a mesma
 * folga de `TRIP_ROUTE_PER_MINUTE/_DAY` acima — o app só repete ao sair da rota ou religar, não em laço).
 */
const DRIVER_ROUTE_PER_MINUTE = 6;
const DRIVER_ROUTE_PER_DAY = 300;
/**
 * Fatia PRÓPRIA do teto diário de Directions, separada da do passageiro (`TRIP_ROUTE_BUDGET_SHARE`, acima):
 * as duas são tetos INDEPENDENTES sobre o MESMO contador (`GeoDailyBudget`, motor `directions`) — não uma
 * partição exata — porque o objetivo de cada uma é só "este caminho sozinho não pode estourar o dia", não
 * reservar uma fatia fixa. 0.5 deixa folga para cotação E para a tela do passageiro sem depender de quem
 * chamou primeiro.
 */
const DRIVER_ROUTE_BUDGET_SHARE = 0.5;
/** Por corrida e trecho (`tripId|leg`): no máximo 15 `reroute` — não é limite de tempo, é limite de TENTATIVAS no trecho. */
const DRIVER_ROUTE_MAX_REROUTES_PER_LEG = 15;

/** Carros próximos: o app pergunta 3 vezes por minuto com o mapa aberto. A folga é curta para varrer a cidade sair caro. */
const NEARBY_PER_MINUTE = 6;
const NEARBY_PER_DAY = 600;

interface Failure { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }
interface Success<T> { readonly ok: true; readonly data: T }

function refuse(request: FastifyRequest, reply: FastifyReply, event: string, code: GeoErrorCode, status: number = ERRORS[code][0]): Failure {
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false, error: { code, message: ERRORS[code][1] } };
}

function ok<T>(reply: FastifyReply, data: T): Success<T> {
  reply.code(200);
  return { ok: true, data };
}

/** `refuse` acima, só que para o catálogo PRÓPRIO desta rota (`DRIVER_NAV_ERRORS`). */
function refuseDriverNav(request: FastifyRequest, reply: FastifyReply, event: string, code: DriverNavErrorCode, status: number = DRIVER_NAV_ERRORS[code][0]): Failure {
  request.log.info({ event, reason: code });
  reply.code(status);
  return { ok: false, error: { code, message: DRIVER_NAV_ERRORS[code][1] } };
}

function internalFailure(request: FastifyRequest, reply: FastifyReply, err: unknown, event: string): Failure {
  request.log.error({ event, ...describeErrorForLog(err) });
  reply.code(503);
  return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
}

/** Configuração e porta do Mapbox já montadas (`app.ts` lê do ambiente; os testes injetam respostas gravadas). */
export interface GeoSetup {
  readonly config: GeoConfig;
  /** `null` = sem `MAPBOX_SERVER_TOKEN`. Esta porta passa pelo teto diário (`withDailyBudget`) aqui dentro. */
  readonly provider: GeoProvider | null;
  /** Só os testes: o relógio do teto diário e das cotas por conta (virar o minuto e o dia sem esperar). */
  readonly now?: () => number;
  /**
   * F3 (03/12/2026): quando presente (produção — nunca nos testes, que injetam `config`/`provider` fixos de
   * propósito), as rotas relêem `config`/`provider` em cada requisição por aqui em vez de usar só o par
   * acima, capturado no boot. Troca de configuração reconstrói o "pacote" abaixo (`buildBundle`) — o que
   * inclui ZERAR os limitadores por conta e o orçamento diário (efeito aceito: o mesmo que já acontece hoje
   * a cada reinício do processo, só que sem precisar reiniciar).
   */
  readonly runtime?: GeoRuntime;
}

interface GeoBundle {
  readonly provider: GeoProvider | null;
  readonly geo: GeoService;
  readonly quotes: QuoteService;
  readonly searchLimiters: readonly AccountRateLimiter[];
  readonly reverseLimiters: readonly AccountRateLimiter[];
  readonly quoteLimiters: readonly AccountRateLimiter[];
  readonly tripRouteLimiters: readonly AccountRateLimiter[];
  /** Ainda há teto diário para o caminho da corrida, sem mexer na reserva da cotação. */
  readonly tripRouteAllowed: () => boolean;
  /** F1: por motorista (6/min, 300/dia). */
  readonly driverRouteLimiters: readonly AccountRateLimiter[];
  /** F1: ainda há a fatia própria do teto diário (`DRIVER_ROUTE_BUDGET_SHARE`). */
  readonly driverRouteAllowed: () => boolean;
  /** F1: no máximo 15 `reroute` por (corrida, trecho). */
  readonly driverRerouteCounter: TripLegCounter;
}

const PRIVATE_PATHS = ['/v1/geo/', '/v1/quotes'];
const CATALOG_PATHS = ['/v1/service-area', '/v1/categories'];

export function registerGeoRoutes(app: FastifyInstance, setup: GeoSetup): void {
  const clock = setup.now ?? Date.now;
  const db = pool;

  function buildBundle(config: GeoConfig, rawProvider: GeoProvider | null): GeoBundle {
    const budget = new GeoDailyBudget(
      config.dailyBudget,
      (engine, dailyLimit) => app.log.warn({ event: 'geo_budget_exhausted', engine, dailyLimit }),
      setup.now,
    );
    const provider = rawProvider ? withDailyBudget(rawProvider, budget) : null;
    const geo = createGeoService({ db, provider, config, log: app.log, ...(setup.now ? { now: setup.now } : {}) });
    const supply = createSupplyEstimator(db, setup.now !== undefined ? { now: setup.now } : {});
    const quotes = createQuoteService({ pool: db, provider, config, geo, log: app.log, supply });
    const windows = (perMinute: number, perDay: number) => [new AccountRateLimiter(perMinute, 60_000, clock), new AccountRateLimiter(perDay, DAY_MS, clock)];
    return {
      provider,
      geo,
      quotes,
      searchLimiters: windows(config.searchPerMinute, config.searchPerDay),
      reverseLimiters: windows(config.reversePerMinute, config.reversePerDay),
      quoteLimiters: [...windows(config.quotesPerMinute, config.quotesPerDay), new AccountRateLimiter(config.quoteSupplyProbePerMinute, 60_000, clock)],
      tripRouteLimiters: windows(TRIP_ROUTE_PER_MINUTE, TRIP_ROUTE_PER_DAY),
      tripRouteAllowed: () => budget.usage().directions < config.dailyBudget.directions * TRIP_ROUTE_BUDGET_SHARE,
      driverRouteLimiters: windows(DRIVER_ROUTE_PER_MINUTE, DRIVER_ROUTE_PER_DAY),
      driverRouteAllowed: () => budget.usage().directions < config.dailyBudget.directions * DRIVER_ROUTE_BUDGET_SHARE,
      driverRerouteCounter: new TripLegCounter(DRIVER_ROUTE_MAX_REROUTES_PER_LEG),
    };
  }

  const config = setup.config; // o `routesIpRateLimitMax` do boot é o que vale para o rate limit por IP (registrado abaixo, por rota) — ver `lib/geo-runtime.ts`.
  let lastSnapshot: { readonly config: GeoConfig; readonly provider: GeoProvider | null } = { config: setup.config, provider: setup.provider };
  let bundle = buildBundle(lastSnapshot.config, lastSnapshot.provider);
  // Fora do pacote: não usam o Mapbox, então trocar a configuração não zera cota nem cache.
  // Homologação (a mesma trava da tarifa de teste, sempre desligada em produção) tem um ou dois motoristas: mostra a partir de um.
  const nearbyDrivers = createNearbyDrivers(db, setup.now, config.allowTestFares ? 1 : MIN_CELLS_TO_SHOW);
  const nearbyLimiters = [new AccountRateLimiter(NEARBY_PER_MINUTE, 60_000, clock), new AccountRateLimiter(NEARBY_PER_DAY, DAY_MS, clock)];

  /** O "pacote" atual — relê `setup.runtime` (se houver) e reconstrói só quando o snapshot mudou de verdade. */
  async function currentBundle(): Promise<GeoBundle> {
    if (!setup.runtime) return bundle;
    const snapshot = await setup.runtime.current();
    if (snapshot !== lastSnapshot) {
      lastSnapshot = snapshot;
      bundle = buildBundle(snapshot.config, snapshot.provider);
    }
    return bundle;
  }

  app.addHook('onRequest', (request, reply, done) => {
    const path = request.url.split('?')[0] ?? '';
    if (PRIVATE_PATHS.some((prefix) => path.startsWith(prefix))) reply.header('Cache-Control', 'no-store');
    else if (CATALOG_PATHS.includes(path)) reply.header('Cache-Control', 'private, max-age=60');
    done();
  });

  const limit = () => ({ config: { rateLimit: { max: config.routesIpRateLimitMax, timeWindow: '1 minute', keyGenerator: rateLimitKey } } });

  const authConfig = loadAuthConfig();
  if (!authConfig) {
    app.log.error({ event: 'geo_routes_unavailable', reason: 'auth_config_missing_weak_or_invalid', reasons: authConfigProblems() });
    const down = async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: ERRORS.unavailable[1] } };
    };
    for (const url of ['/v1/geo/search', '/v1/geo/reverse', '/v1/geo/nearby-drivers', '/v1/service-area', '/v1/categories', '/v1/quotes/:id', '/v1/trips/:id/route']) app.get(url, limit(), down);
    app.post('/v1/quotes', limit(), down);
    app.post('/v1/driver/trips/:id/route', limit(), down);
    return;
  }

  const requireAccount = makeRequireAccount(authConfig);
  const anyAccount = { preHandler: [requireAccount] };
  const catalog = () => ({ preHandler: [requireAccount, limitPerAccount(clock)] });
  const passengerOnly = { preHandler: [requireAccount, requirePassengerAccount] };
  const driverOnly = { preHandler: [requireAccount, requireDriverAccount] };

  /** Confere TODAS as janelas da conta e só então consome uma chamada em cada; recusada = 429 com `Retry-After`. */
  function overLimit(request: FastifyRequest, reply: FastifyReply, limiters: readonly AccountRateLimiter[], event: string): Failure | null {
    const accountId = request.authAccount!.accountId;
    for (const limiter of limiters) {
      const checked = limiter.check(accountId);
      if (!checked.allowed) {
        reply.header('Retry-After', String(checked.retryAfterSeconds));
        return refuse(request, reply, event, 'rate_limited');
      }
    }
    for (const limiter of limiters) limiter.take(accountId);
    return null;
  }

  app.get('/v1/geo/search', { ...limit(), ...anyAccount }, async (request, reply) => {
    const query = parseSearchQuery(request.query);
    if (!query) return refuse(request, reply, 'geo_search_refused', 'invalid_body');
    const { provider, geo, searchLimiters } = await currentBundle();
    if (!provider) return refuse(request, reply, 'geo_search_refused', 'geo_unavailable', GEO_NOT_CONFIGURED_STATUS);
    const limited = overLimit(request, reply, searchLimiters, 'geo_search_refused');
    if (limited) return limited;
    try {
      const startedAt = Date.now();
      const outcome = await geo.search(query);
      if (outcome.kind === 'geo_unavailable') return refuse(request, reply, 'geo_search_failed', 'geo_unavailable', outcome.budgetExhausted ? GEO_NOT_CONFIGURED_STATUS : ERRORS.geo_unavailable[0]);
      const sources = { curated: 0, geocoding: 0, searchbox: 0 };
      for (const result of outcome.results) sources[result.source] += 1;
      request.log.info({ event: 'geo_search', kind: query.kind, results: outcome.results.length, sources, cacheHits: outcome.cacheHits, failedEngines: outcome.failedEngines, ms: Date.now() - startedAt });
      return ok(reply, { results: outcome.results });
    } catch (err) {
      return internalFailure(request, reply, err, 'geo_search_failed_internal');
    }
  });

  app.get('/v1/geo/reverse', { ...limit(), ...anyAccount }, async (request, reply) => {
    const point = parseReverseQuery(request.query);
    if (!point) return refuse(request, reply, 'geo_reverse_refused', 'invalid_body');
    const { provider, geo, reverseLimiters } = await currentBundle();
    if (!provider) return refuse(request, reply, 'geo_reverse_refused', 'geo_unavailable', GEO_NOT_CONFIGURED_STATUS);
    const limited = overLimit(request, reply, reverseLimiters, 'geo_reverse_refused');
    if (limited) return limited;
    try {
      const outcome = await geo.reverse(point);
      if (outcome.kind === 'geo_unavailable') return refuse(request, reply, 'geo_reverse_failed', 'geo_unavailable', outcome.budgetExhausted ? GEO_NOT_CONFIGURED_STATUS : ERRORS.geo_unavailable[0]);
      return ok(reply, { label: outcome.label, lat: point.lat, lng: point.lng, ...(outcome.neighborhood ? { neighborhood: outcome.neighborhood } : {}), inServiceArea: outcome.inServiceArea });
    } catch (err) {
      return internalFailure(request, reply, err, 'geo_reverse_failed_internal');
    }
  });

  app.get('/v1/geo/nearby-drivers', { ...limit(), ...passengerOnly }, async (request, reply) => {
    const point = parseReverseQuery(request.query);
    if (!point) return refuse(request, reply, 'nearby_drivers_refused', 'invalid_body');
    const limited = overLimit(request, reply, nearbyLimiters, 'nearby_drivers_refused');
    if (limited) return limited;
    try {
      return ok(reply, { drivers: await nearbyDrivers.near(GEO_CITY_CODE, point) });
    } catch (err) {
      return internalFailure(request, reply, err, 'nearby_drivers_failed_internal');
    }
  });

  app.get('/v1/service-area', { ...limit(), ...catalog() }, async (request, reply) => {
    try {
      const { geo } = await currentBundle();
      const area = await geo.serviceArea();
      if (!area) {
        request.log.error({ event: 'service_area_missing' });
        return refuse(request, reply, 'service_area_refused', 'unavailable');
      }
      return ok(reply, area);
    } catch (err) {
      return internalFailure(request, reply, err, 'service_area_failed_internal');
    }
  });

  app.get('/v1/categories', { ...limit(), ...catalog() }, async (request, reply) => {
    try {
      const { geo } = await currentBundle();
      return ok(reply, await geo.categories());
    } catch (err) {
      return internalFailure(request, reply, err, 'categories_failed_internal');
    }
  });

  app.post('/v1/quotes', { ...limit(), ...passengerOnly }, async (request, reply) => {
    const input = parseQuoteBody(request.body);
    if (!input) return refuse(request, reply, 'quote_refused', 'invalid_body');
    const { quotes, quoteLimiters } = await currentBundle();
    const limited = overLimit(request, reply, quoteLimiters, 'quote_refused');
    if (limited) return limited;
    try {
      const outcome = await quotes.createQuotes(request.authAccount!.accountId, input);
      if (outcome.kind === 'geo_unavailable') return refuse(request, reply, 'quote_refused', 'geo_unavailable', GEO_NOT_CONFIGURED_STATUS);
      if (outcome.kind !== 'ok') return refuse(request, reply, 'quote_refused', outcome.kind);
      const first = outcome.quotes[0];
      request.log.info({
        event: 'quotes_issued',
        accountId: request.authAccount!.accountId,
        count: outcome.quotes.length,
        ...(first ? { fareVersionId: first.fareVersionId, isTestFare: first.isTestFare } : {}),
      });
      return ok(reply, { route: outcome.route, quotes: outcome.quotes });
    } catch (err) {
      return internalFailure(request, reply, err, 'quote_failed_internal');
    }
  });

  app.get<{ Params: { id: string } }>('/v1/quotes/:id', { ...limit(), preHandler: [...passengerOnly.preHandler, limitPerAccount(clock)] }, async (request, reply) => {
    // Id que nem é UUID: 404 igual ao de outra conta (e o `pg` nunca vê um valor inválido para ecoar).
    if (!isQuoteId(request.params.id)) return refuse(request, reply, 'quote_read_refused', 'not_found');
    try {
      const { quotes } = await currentBundle();
      const outcome = await quotes.getQuote(request.authAccount!.accountId, request.params.id.toLowerCase());
      if (outcome.kind !== 'ok') return refuse(request, reply, 'quote_read_refused', outcome.kind);
      return ok(reply, outcome.quote);
    } catch (err) {
      return internalFailure(request, reply, err, 'quote_read_failed_internal');
    }
  });

  /**
   * Caminho que o motorista ainda tem pela frente (até o embarque; na viagem, até o destino), para o passageiro acompanhar.
   * Na viagem ele também devolve a rota a quem reabriu o app, que não tem mais a da cotação. Mora aqui (e não em `trips/`) porque gasta o MESMO
   * teto diário da cotação. Calculado na hora e nunca guardado nem registrado em log (termos do Mapbox). `data: null` =
   * nada a mostrar agora: fora dessas fases, ou o motorista ainda não mandou posição.
   */
  app.get<{ Params: { id: string } }>('/v1/trips/:id/route', { ...limit(), ...passengerOnly }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!isUuid(request.params.id)) return refuse(request, reply, 'trip_route_refused', 'not_found');
    const { provider, tripRouteLimiters, tripRouteAllowed } = await currentBundle();
    const limited = overLimit(request, reply, tripRouteLimiters, 'trip_route_refused');
    if (limited) return limited;
    try {
      const trip = await getTripById(db, request.params.id);
      if (!trip || !isTripVisibleTo(trip, 'passenger', request.authAccount!.accountId)) return refuse(request, reply, 'trip_route_refused', 'not_found');
      const target = trip.status === 'driver_assigned' || trip.status === 'driver_en_route' ? trip.origin : trip.status === 'in_progress' ? trip.destination : null;
      if (!target) return ok(reply, null);
      const driver = await getLatestTripLocation(db, trip.id);
      if (!driver) return ok(reply, null);
      if (!provider || !tripRouteAllowed()) return refuse(request, reply, 'trip_route_refused', 'route_unavailable', GEO_NOT_CONFIGURED_STATUS);
      const route = await provider.directions({ lat: driver.lat, lng: driver.lng }, { lat: target.lat, lng: target.lng });
      return ok(reply, { distanceM: Math.round(route.distanceM), durationS: Math.round(route.durationS), polyline: route.polyline });
    } catch (err) {
      if (err instanceof GeoProviderError) {
        request.log.warn({ event: 'geo_provider_failed', engine: 'directions', reason: err.reason });
        return refuse(request, reply, 'trip_route_refused', 'route_unavailable', err.reason === 'budget_exhausted' ? GEO_NOT_CONFIGURED_STATUS : ERRORS.route_unavailable[0]);
      }
      return internalFailure(request, reply, err, 'trip_route_failed_internal');
    }
  });

  /**
   * F1 (navegação do motorista, `docs/plano-navegacao-no-app.md` §2): rota com manobras em pt-BR, para o
   * app guiar o motorista como um Waze próprio. Mora aqui (e não em `trips/driver-trip-route.ts`) pela MESMA
   * razão da rota do passageiro logo acima: gasta a fatia própria do MESMO teto diário de Directions
   * (`DRIVER_ROUTE_BUDGET_SHARE`). Calculada na hora, nunca guardada nem registrada em log (termos do
   * Mapbox) — o log só leva `event`, `tripId`, `leg`, `reason` e o resultado.
   *
   * Ordem de checagem (igual ao contrato): 404 (dono/id) → 409 (fase sem rota) → 400 `invalid_body`/
   * `invalid_position` → 429 (por motorista, e por corrida+trecho no `reroute`) → 503.
   */
  app.post<{ Params: { id: string } }>('/v1/driver/trips/:id/route', { ...limit(), ...driverOnly }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const tripId = request.params.id;
    if (!isUuid(tripId)) return refuseDriverNav(request, reply, 'driver_route_refused', 'not_found');
    try {
      const trip = await getTripById(db, tripId);
      if (!trip || !isTripVisibleTo(trip, 'driver', request.authAccount!.accountId)) return refuseDriverNav(request, reply, 'driver_route_refused', 'not_found');

      const leg = trip.status === 'driver_assigned' || trip.status === 'driver_en_route' ? 'pickup' : trip.status === 'in_progress' ? 'destination' : null;
      if (trip.status === 'driver_arrived') return ok(reply, null);
      if (!leg) return refuseDriverNav(request, reply, 'driver_route_refused', 'trip_state');
      const target = leg === 'pickup' ? trip.origin : trip.destination;

      const input = parseDriverRouteBody(request.body);
      if (!input) return refuseDriverNav(request, reply, 'driver_route_refused', 'invalid_body');
      const { geo, provider, driverRouteLimiters, driverRouteAllowed, driverRerouteCounter } = await currentBundle();
      const area = await geo.serviceArea();
      if (!isNearBox(input.position, area ? area.bbox : FALLBACK_BBOX)) return refuseDriverNav(request, reply, 'driver_route_refused', 'invalid_position');

      const legKey = `${trip.id}|${leg}`;
      const rerouteBlocked = input.reason === 'reroute' && !driverRerouteCounter.check(legKey);
      const limited = rerouteBlocked ? refuseDriverNav(request, reply, 'driver_route_refused', 'rate_limited') : overLimit(request, reply, driverRouteLimiters, 'driver_route_refused');
      if (limited) return limited;
      if (input.reason === 'reroute') driverRerouteCounter.take(legKey);

      if (!provider?.directionsWithSteps || !driverRouteAllowed()) return refuseDriverNav(request, reply, 'driver_route_refused', 'route_unavailable', GEO_NOT_CONFIGURED_STATUS);
      const raw = await provider.directionsWithSteps({ lat: input.position.lat, lng: input.position.lng }, { lat: target.lat, lng: target.lng });
      const route = buildDriverRoute(raw, leg, new Date(clock()).toISOString());
      request.log.info({ event: 'driver_route_issued', tripId: trip.id, leg, reason: input.reason, result: route ? 'ok' : 'empty' });
      return ok(reply, route);
    } catch (err) {
      if (err instanceof GeoProviderError) {
        request.log.warn({ event: 'geo_provider_failed', engine: 'directions', reason: err.reason });
        return refuseDriverNav(request, reply, 'driver_route_refused', 'route_unavailable', err.reason === 'budget_exhausted' ? GEO_NOT_CONFIGURED_STATUS : DRIVER_NAV_ERRORS.route_unavailable[0]);
      }
      request.log.error({ event: 'driver_route_failed_internal', ...describeErrorForLog(err) });
      reply.code(503);
      return { ok: false, error: { code: 'unavailable', message: DRIVER_NAV_ERRORS.unavailable[1] } };
    }
  });
}
