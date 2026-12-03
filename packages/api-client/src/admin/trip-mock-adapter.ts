/**
 * Adaptador `mock` da corrida administrativa e da categoria de motorista no painel (M5 §9/§12,
 * fatia C0b do `docs/plano-m5.md`). Papel: `ADMIN_TRIP_ROLES` (`dono`/`operacao`), `403 forbidden`
 * para o resto, antes de tudo — mesmo padrão de `document-review-mock-adapter.ts`.
 *
 * **Reconciliado com o servidor real (C11+C12, 03/12/2026):** `AdminTripSummary`/`AdminTripEvent`/
 * `AdminTripPort.cancel`/`activeTrips` mudaram de forma (ver `types.ts`) para parar de divergir de
 * `apps/api/src/trips/admin-service.ts` — este mock foi reescrito junto. IDs puros (não mais
 * `passengerFirstName`/`driverFirstName`), `actorType`+`actorId` separados (não mais `actor` como um
 * campo único), `activeTrips()` SEM paginação (array simples, igual ao servidor) e `cancel()` devolvendo
 * só `{ status }` (não a corrida inteira).
 *
 * **N18 pela porta de verdade, não por uma lista copiada:** `cancel()` chama
 * `cancelTrip(status, 'admin')` do domínio (`@vuumbora/domain/trip-lifecycle`) para decidir se a
 * corrida pode ser cancelada daqui — nunca uma lista de status escrita à mão neste arquivo. Se o
 * domínio mudasse (por exemplo, revogasse N18), este mock acompanharia sem precisar de edição: é
 * a mesma razão pela qual a rodada 1 do C0 foi reprovada numa invariante diferente (I4) — um mock
 * que decide por conta própria pode aprovar (ou recusar) o que o servidor de verdade jamais faria.
 *
 * **`trip_events` é só acréscimo (I7):** `events` de cada corrida só cresce por `push` — não existe
 * nenhum método aqui que edite ou remova uma linha já gravada.
 *
 * Sem `trips`/`knownDriverIds`, nasce com uma semente pequena de demonstração: três corridas (uma
 * em busca, uma TRAVADA em `in_progress` — o caso de uso do N18 — e uma já `completed`, para provar
 * que `activeTrips()` a exclui mas `trip()` ainda a encontra) e três motoristas conhecidos.
 *
 * **SOS (§8/C15, `safetyAlerts()`):** este mock não liga alerta a nenhuma emissão de `SafetyPort`
 * própria (isso mora em `../passenger/mock-adapter.ts`/`../driver/mock-adapter.ts`) — quem quiser
 * povoar o quadro `ops.sos` aqui usa `control.seedSafetyAlert`.
 */
import { cancelTrip, TRIP_TRANSITIONS, transitionTrip } from '@vuumbora/domain';
import type { GeoPoint, TripId, TripStatus, TripTransitionResult } from '@vuumbora/domain';
import type { CursorPage, Result } from '../index';
import { catalogError, NETWORK_FAILURE } from '../server-error';
import { failWith, succeed } from '../trip/result';
import { createIdempotencyCache, fingerprint } from '../trip/idempotency';
import type { CancelActor } from '../trip/types';
import {
  ADMIN_TRIP_ERRORS,
  canOperateTrips,
  type AdminCancelTripInput,
  type AdminDriverCategoriesPort,
  type AdminDriverCategoryGrant,
  type AdminRole,
  type AdminSafetyAlertListInput,
  type AdminSafetyAlertSummary,
  type AdminTripDetail,
  type AdminTripErrorCode,
  type AdminTripEvent,
  type AdminTripListInput,
  type AdminTripPort,
  type AdminTripSummary,
  type GrantableDriverCategory,
  type SetDriverCategoryInput,
} from './types';

const GRANTABLE_CATEGORIES: readonly GrantableDriverCategory[] = ['conforto', 'motorista_mulher'];
const SAFETY_ALERT_DEFAULT_LIMIT = 20;
const SAFETY_ALERT_MAX_LIMIT = 50;

/** Terminal = sem saída na máquina de estados do servidor — mesma fórmula do resto do pacote. */
function isTerminalStatus(status: TripStatus): boolean {
  return TRIP_TRANSITIONS[status].length === 0;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function isObjectBody(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIdempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200;
}

/** 1 a 300 caracteres depois do trim — MESMA régua de `admin-route.ts#cancelBodySchema` (servidor real). */
function isValidCancelReason(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 300;
}

/**
 * 10 a 500 caracteres — mesma régua de `SuspendDriverInput.reason`. Só o `AdminDriverCategoriesPort`
 * usa esta régua (a rota de conceder categoria ainda não existe no servidor — adiado; quando nascer,
 * conferir se a régua real bate com este número antes de confiar nele).
 */
function isValidCategoryReason(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 10 && value.trim().length <= 500;
}

interface TripRecord {
  readonly tripId: TripId;
  status: TripStatus;
  readonly categoryId: string;
  readonly requestedAtMs: number;
  readonly passengerId: string;
  driverId: string | null;
  readonly origin: { readonly label: string; readonly address: string };
  readonly destination: { readonly label: string; readonly address: string };
  readonly events: AdminTripEvent[];
}

const DEFAULT_ORIGIN = { label: 'Origem de teste', address: 'Rua de teste, 1' };
const DEFAULT_DESTINATION = { label: 'Destino de teste', address: 'Rua de teste, 2' };

export interface AdminTripSeed {
  readonly tripId?: string;
  readonly status: TripStatus;
  readonly categoryId: string;
  readonly passengerId: string;
  readonly driverId?: string | null;
  readonly requestedAtMs?: number;
  readonly origin?: { readonly label: string; readonly address: string };
  readonly destination?: { readonly label: string; readonly address: string };
}

export interface MockAdminAuditEntry {
  readonly action: 'trip.cancel' | 'driver.category.set';
  readonly targetId: string;
  readonly actorRole: AdminRole;
  readonly atMs: number;
}

export interface MockAdminTripOptions {
  /** Papel deste admin. Obrigatório: não há papel padrão. */
  readonly role: AdminRole;
  readonly clock?: () => number;
  readonly nextId?: () => string;
  /** Corridas iniciais. Padrão: as três de demonstração descritas no topo do arquivo. */
  readonly trips?: readonly AdminTripSeed[];
  /** Motoristas que existem, para `404` de `categories()`/`categories.set()`. Padrão: 3 de demonstração. */
  readonly knownDriverIds?: readonly string[];
}

export interface SafetyAlertSeed {
  readonly tripId: TripId;
  readonly raisedByRole: 'passenger' | 'driver';
  readonly raisedById: string;
  readonly point?: GeoPoint;
  readonly atMs?: number;
}

export interface MockAdminTripControl {
  failNext(code: AdminTripErrorCode | 'network'): void;
  setRole(role: AdminRole): void;
  auditLog(): readonly MockAdminAuditEntry[];
  /** Acrescenta uma corrida de teste/demonstração e devolve o `tripId` gerado (ou o informado). */
  seedTrip(input: AdminTripSeed): TripId;
  /**
   * Avança a corrida por FORA do admin — o despacho (C5) é quem faz isso de verdade. Mesma
   * validação do domínio (`transitionTrip`): não grava nada se a transição for inválida. É assim
   * que um teste monta uma linha do tempo para conferir em `trip()` sem reimplementar o despacho.
   */
  advanceTrip(tripId: TripId, toStatus: TripStatus, actor: CancelActor): TripTransitionResult;
  /** Povoa o quadro `ops.sos` (§8/C15) — este mock não gera alerta por conta própria. Devolve o `alertId`. */
  seedSafetyAlert(input: SafetyAlertSeed): string;
}

export interface MockAdminTrip {
  readonly port: AdminTripPort & AdminDriverCategoriesPort;
  readonly control: MockAdminTripControl;
}

const DEFAULT_KNOWN_DRIVER_IDS: readonly string[] = ['driver-demo-1', 'driver-demo-2', 'driver-demo-3'];

function defaultSeedTrips(nowMs: number): readonly AdminTripSeed[] {
  return [
    { tripId: 'admin-demo-trip-1', status: 'searching_driver', categoryId: 'vuumbora', passengerId: 'passenger-demo-1', requestedAtMs: nowMs - 10 * 60_000 },
    // N18: corrida TRAVADA em andamento — o caso de uso real desta porta.
    {
      tripId: 'admin-demo-trip-2',
      status: 'in_progress',
      categoryId: 'conforto',
      passengerId: 'passenger-demo-2',
      driverId: 'driver-demo-1',
      requestedAtMs: nowMs - 30 * 60_000,
    },
    // Já terminal: prova que `activeTrips()` a exclui mas `trip()` ainda a encontra.
    {
      tripId: 'admin-demo-trip-3',
      status: 'completed',
      categoryId: 'vuumbora',
      passengerId: 'passenger-demo-3',
      driverId: 'driver-demo-2',
      requestedAtMs: nowMs - 2 * 60 * 60_000,
    },
  ];
}

export function createMockAdminTrip(options: MockAdminTripOptions): MockAdminTrip {
  const clock = options.clock ?? Date.now;
  let counter = 0;
  const nextId = options.nextId ?? (() => `admin-trip-${++counter}`);
  let role = options.role;
  let forcedFailure: AdminTripErrorCode | 'network' | undefined;
  const knownDriverIds = new Set(options.knownDriverIds ?? DEFAULT_KNOWN_DRIVER_IDS);
  const audit: MockAdminAuditEntry[] = [];

  const trips = new Map<TripId, TripRecord>();
  const grants = new Map<string, AdminDriverCategoryGrant>(); // chave: `${driverId}:${categorySlug}`

  interface SafetyAlertRecord {
    readonly alertId: string;
    readonly tripId: TripId;
    readonly raisedByRole: 'passenger' | 'driver';
    readonly raisedById: string;
    readonly point?: GeoPoint;
    readonly createdAtMs: number;
  }
  const safetyAlertRecords: SafetyAlertRecord[] = [];
  let safetyAlertCounter = 0;

  const cancelCache = createIdempotencyCache<Result<{ readonly status: TripStatus }>>();
  const categoryCache = createIdempotencyCache<Result<AdminDriverCategoryGrant>>();

  function seedOne(seed: AdminTripSeed): TripId {
    const tripId = (seed.tripId ?? nextId()) as TripId;
    const requestedAtMs = seed.requestedAtMs ?? clock();
    const record: TripRecord = {
      tripId,
      status: seed.status,
      categoryId: seed.categoryId,
      requestedAtMs,
      passengerId: seed.passengerId,
      driverId: seed.driverId ?? null,
      origin: seed.origin ?? DEFAULT_ORIGIN,
      destination: seed.destination ?? DEFAULT_DESTINATION,
      events: [{ createdAt: iso(requestedAtMs), fromStatus: null, toStatus: seed.status, actorType: 'system', actorId: null, reason: null }],
    };
    trips.set(tripId, record);
    return tripId;
  }

  for (const seed of options.trips ?? defaultSeedTrips(clock())) seedOne(seed);

  const fail = (code: AdminTripErrorCode) => failWith(catalogError(ADMIN_TRIP_ERRORS, code));

  function guard(): { readonly ok: false; readonly error: ReturnType<typeof catalogError> } | undefined {
    const forced = forcedFailure;
    forcedFailure = undefined;
    if (forced === 'network') return failWith(NETWORK_FAILURE);
    if (forced !== undefined) return fail(forced);
    if (!canOperateTrips(role)) return fail('forbidden');
    return undefined;
  }

  function summaryOf(record: TripRecord): AdminTripSummary {
    return {
      tripId: record.tripId,
      status: record.status,
      passengerId: record.passengerId,
      driverId: record.driverId,
      categoryId: record.categoryId,
      requestedAt: iso(record.requestedAtMs),
    };
  }

  function detailOf(record: TripRecord): AdminTripDetail {
    return { ...summaryOf(record), origin: record.origin, destination: record.destination, events: [...record.events] };
  }

  async function activeTrips(input: AdminTripListInput = {}): Promise<Result<readonly AdminTripSummary[]>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (!isObjectBody(input)) return fail('invalid_body');
    if (input.status !== undefined && input.status !== 'active') return fail('invalid_body');

    // Mais RECENTE primeiro — mesma ordem de `listActiveTripsForAdmin` (`ORDER BY created_at DESC`).
    const active = [...trips.values()]
      .filter((record) => !isTerminalStatus(record.status))
      .sort((a, b) => b.requestedAtMs - a.requestedAtMs || b.tripId.localeCompare(a.tripId));
    return succeed(active.map(summaryOf));
  }

  async function trip(tripId: TripId): Promise<Result<AdminTripDetail>> {
    const blocked = guard();
    if (blocked) return blocked;
    const record = typeof tripId === 'string' ? trips.get(tripId) : undefined;
    if (!record) return fail('not_found');
    return succeed(detailOf(record));
  }

  async function cancel(tripId: TripId, input: AdminCancelTripInput, idempotencyKey: string): Promise<Result<{ readonly status: TripStatus }>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (!isIdempotencyKey(idempotencyKey)) return fail('idempotency_key_required');
    if (!isObjectBody(input) || !isValidCancelReason((input as { readonly reason?: unknown }).reason)) return fail('validation_failed');
    const reason = input.reason.trim();

    // R6 (lição da reconferência da Nova sobre `PassengerRidePort.cancel`): a impressão inclui o
    // `tripId` — sem ele, a MESMA chave usada em OUTRA corrida com o mesmo motivo bateria no cache
    // e devolveria o resultado da corrida ERRADA.
    const body = fingerprint({ tripId, reason });
    const cached = cancelCache.get(idempotencyKey);
    if (cached) return cached.fingerprint === body ? cached.result : fail('idempotency_key_reused');

    const result = ((): Result<{ readonly status: TripStatus }> => {
      const record = typeof tripId === 'string' ? trips.get(tripId) : undefined;
      if (!record) return failWith(catalogError(ADMIN_TRIP_ERRORS, 'not_found'));
      const outcome = cancelTrip(record.status, 'admin'); // N18: a MESMA regra do domínio, não uma lista copiada aqui
      if (!outcome.ok) return failWith(catalogError(ADMIN_TRIP_ERRORS, 'invalid_transition'));
      const fromStatus = record.status;
      record.status = outcome.state;
      // Sem `actorId`: o PORT não recebe identidade de admin (vem da sessão/cookie no adaptador `http`,
      // invisível aqui) — mesmo motivo de o servidor real tirar `adminId` da sessão, não do corpo.
      record.events.push({ createdAt: iso(clock()), fromStatus, toStatus: outcome.state, actorType: 'admin', actorId: null, reason });
      audit.push({ action: 'trip.cancel', targetId: record.tripId, actorRole: role, atMs: clock() });
      return succeed({ status: outcome.state });
    })();

    cancelCache.set(idempotencyKey, body, result);
    return result;
  }

  function isValidCategorySlug(value: unknown): value is GrantableDriverCategory {
    return typeof value === 'string' && (GRANTABLE_CATEGORIES as readonly string[]).includes(value);
  }

  async function setCategory(driverId: string, input: SetDriverCategoryInput, idempotencyKey: string): Promise<Result<AdminDriverCategoryGrant>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (!isIdempotencyKey(idempotencyKey)) return fail('idempotency_key_required');
    if (!isObjectBody(input)) return fail('invalid_body');
    const categorySlug = (input as { readonly categorySlug?: unknown }).categorySlug;
    const active = (input as { readonly active?: unknown }).active;
    if (!isValidCategorySlug(categorySlug)) return fail('invalid_body');
    if (typeof active !== 'boolean') return fail('invalid_body');
    if (!isValidCategoryReason((input as { readonly reason?: unknown }).reason)) return fail('validation_failed');
    const reason = input.reason.trim();

    const body = fingerprint({ driverId, categorySlug, active, reason });
    const cached = categoryCache.get(idempotencyKey);
    if (cached) return cached.fingerprint === body ? cached.result : fail('idempotency_key_reused');

    const result = ((): Result<AdminDriverCategoryGrant> => {
      if (typeof driverId !== 'string' || !knownDriverIds.has(driverId)) return failWith(catalogError(ADMIN_TRIP_ERRORS, 'not_found'));
      const grant: AdminDriverCategoryGrant = { driverId, categorySlug, active, reason, grantedAt: iso(clock()) };
      grants.set(`${driverId}:${categorySlug}`, grant);
      audit.push({ action: 'driver.category.set', targetId: driverId, actorRole: role, atMs: clock() });
      return succeed(grant);
    })();

    categoryCache.set(idempotencyKey, body, result);
    return result;
  }

  async function categories(driverId: string): Promise<Result<readonly AdminDriverCategoryGrant[]>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (typeof driverId !== 'string' || !knownDriverIds.has(driverId)) return fail('not_found');
    const found = GRANTABLE_CATEGORIES.map((slug) => grants.get(`${driverId}:${slug}`)).filter((grant): grant is AdminDriverCategoryGrant => !!grant);
    return succeed(found);
  }

  function summaryOfAlert(record: SafetyAlertRecord): AdminSafetyAlertSummary {
    return {
      alertId: record.alertId,
      tripId: record.tripId,
      raisedByRole: record.raisedByRole,
      raisedById: record.raisedById,
      ...(record.point ? { point: record.point } : {}),
      createdAt: iso(record.createdAtMs),
    };
  }

  async function safetyAlerts(input: AdminSafetyAlertListInput = {}): Promise<Result<CursorPage<AdminSafetyAlertSummary>>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (!isObjectBody(input)) return fail('invalid_body');
    const limit = input.limit ?? SAFETY_ALERT_DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > SAFETY_ALERT_MAX_LIMIT) return fail('invalid_body');

    // Mais RECENTE primeiro — mesma ordem do servidor real (`listSafetyAlertsForAdmin`, `ORDER BY created_at DESC`).
    const sorted = [...safetyAlertRecords].sort((a, b) => b.createdAtMs - a.createdAtMs || b.alertId.localeCompare(a.alertId));
    let start = 0;
    if (input.cursor !== undefined) {
      const at = sorted.findIndex((record) => record.alertId === input.cursor);
      if (at === -1) return fail('invalid_body');
      start = at + 1;
    }
    const page = sorted.slice(start, start + limit);
    const items = page.map(summaryOfAlert);
    const last = page[page.length - 1];
    const hasMore = start + limit < sorted.length;
    return succeed({ items, ...(hasMore && last ? { nextCursor: last.alertId } : {}) });
  }

  const control: MockAdminTripControl = {
    failNext(code) {
      forcedFailure = code;
    },
    setRole(next) {
      role = next;
    },
    auditLog() {
      return audit;
    },
    seedTrip(input) {
      return seedOne(input);
    },
    advanceTrip(tripId, toStatus, actor) {
      const record = trips.get(tripId);
      if (!record) return { ok: false, from: toStatus, to: toStatus, reason: 'Corrida inexistente neste mock.' };
      const result = transitionTrip(record.status, toStatus);
      if (result.ok) {
        const fromStatus = record.status;
        record.status = result.state;
        record.events.push({ createdAt: iso(clock()), fromStatus, toStatus: result.state, actorType: actor, actorId: null, reason: null });
      }
      return result;
    },
    seedSafetyAlert(input) {
      const alertId = `admin-safety-alert-${++safetyAlertCounter}`;
      safetyAlertRecords.push({
        alertId,
        tripId: input.tripId,
        raisedByRole: input.raisedByRole,
        raisedById: input.raisedById,
        ...(input.point ? { point: input.point } : {}),
        createdAtMs: input.atMs ?? clock(),
      });
      return alertId;
    },
  };

  return {
    port: { activeTrips, trip, cancel, safetyAlerts, set: setCategory, categories },
    control,
  };
}
