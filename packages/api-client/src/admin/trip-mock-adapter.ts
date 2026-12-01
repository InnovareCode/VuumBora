/**
 * Adaptador `mock` da corrida administrativa e da categoria de motorista no painel (M5 §9/§12,
 * fatia C0b do `docs/plano-m5.md`). Papel: `ADMIN_TRIP_ROLES` (`dono`/`operacao`), `403 forbidden`
 * para o resto, antes de tudo — mesmo padrão de `document-review-mock-adapter.ts`.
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
 */
import { cancelTrip, TRIP_TRANSITIONS, transitionTrip } from '@vuumbora/domain';
import type { TripId, TripStatus, TripTransitionResult } from '@vuumbora/domain';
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
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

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

/** 10 a 500 caracteres depois do trim — mesma régua de `SuspendDriverInput.reason`. */
function isValidReason(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 10 && value.trim().length <= 500;
}

interface TripRecord {
  readonly tripId: TripId;
  status: TripStatus;
  readonly categorySlug: string;
  readonly requestedAtMs: number;
  readonly passengerFirstName: string;
  driverFirstName?: string;
  readonly events: AdminTripEvent[];
}

export interface AdminTripSeed {
  readonly tripId?: string;
  readonly status: TripStatus;
  readonly categorySlug: string;
  readonly passengerFirstName: string;
  readonly driverFirstName?: string;
  readonly requestedAtMs?: number;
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
}

export interface MockAdminTrip {
  readonly port: AdminTripPort & AdminDriverCategoriesPort;
  readonly control: MockAdminTripControl;
}

const DEFAULT_KNOWN_DRIVER_IDS: readonly string[] = ['driver-demo-1', 'driver-demo-2', 'driver-demo-3'];

function defaultSeedTrips(nowMs: number): readonly AdminTripSeed[] {
  return [
    { tripId: 'admin-demo-trip-1', status: 'searching_driver', categorySlug: 'vuumbora', passengerFirstName: 'Ana', requestedAtMs: nowMs - 10 * 60_000 },
    // N18: corrida TRAVADA em andamento — o caso de uso real desta porta.
    {
      tripId: 'admin-demo-trip-2',
      status: 'in_progress',
      categorySlug: 'conforto',
      passengerFirstName: 'Bruno',
      driverFirstName: 'Carlos',
      requestedAtMs: nowMs - 30 * 60_000,
    },
    // Já terminal: prova que `activeTrips()` a exclui mas `trip()` ainda a encontra.
    {
      tripId: 'admin-demo-trip-3',
      status: 'completed',
      categorySlug: 'vuumbora',
      passengerFirstName: 'Diana',
      driverFirstName: 'Eduardo',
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

  const cancelCache = createIdempotencyCache<Result<AdminTripDetail>>();
  const categoryCache = createIdempotencyCache<Result<AdminDriverCategoryGrant>>();

  function seedOne(seed: AdminTripSeed): TripId {
    const tripId = (seed.tripId ?? nextId()) as TripId;
    const requestedAtMs = seed.requestedAtMs ?? clock();
    const record: TripRecord = {
      tripId,
      status: seed.status,
      categorySlug: seed.categorySlug,
      requestedAtMs,
      passengerFirstName: seed.passengerFirstName,
      ...(seed.driverFirstName !== undefined ? { driverFirstName: seed.driverFirstName } : {}),
      events: [{ at: iso(requestedAtMs), toStatus: seed.status, actor: 'system' }],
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
      categorySlug: record.categorySlug,
      requestedAt: iso(record.requestedAtMs),
      passengerFirstName: record.passengerFirstName,
      ...(record.driverFirstName !== undefined ? { driverFirstName: record.driverFirstName } : {}),
    };
  }

  function detailOf(record: TripRecord): AdminTripDetail {
    return { ...summaryOf(record), events: [...record.events] };
  }

  async function activeTrips(input: AdminTripListInput = {}): Promise<Result<CursorPage<AdminTripSummary>>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (!isObjectBody(input)) return fail('invalid_body');
    if (input.status !== undefined && input.status !== 'active') return fail('invalid_body');
    const limit = input.limit ?? DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return fail('invalid_body');

    const active = [...trips.values()]
      .filter((record) => !isTerminalStatus(record.status))
      .sort((a, b) => a.requestedAtMs - b.requestedAtMs || a.tripId.localeCompare(b.tripId));

    let start = 0;
    if (input.cursor !== undefined) {
      const at = active.findIndex((record) => record.tripId === input.cursor);
      if (at === -1) return fail('invalid_cursor');
      start = at + 1;
    }
    const page = active.slice(start, start + limit);
    const items = page.map(summaryOf);
    const last = page[page.length - 1];
    const hasMore = start + limit < active.length;
    return succeed({ items, ...(hasMore && last ? { nextCursor: last.tripId } : {}) });
  }

  async function trip(tripId: TripId): Promise<Result<AdminTripDetail>> {
    const blocked = guard();
    if (blocked) return blocked;
    const record = typeof tripId === 'string' ? trips.get(tripId) : undefined;
    if (!record) return fail('not_found');
    return succeed(detailOf(record));
  }

  async function cancel(tripId: TripId, input: AdminCancelTripInput, idempotencyKey: string): Promise<Result<AdminTripDetail>> {
    const blocked = guard();
    if (blocked) return blocked;
    if (!isIdempotencyKey(idempotencyKey)) return fail('idempotency_key_required');
    if (!isObjectBody(input) || !isValidReason((input as { readonly reason?: unknown }).reason)) return fail('validation_failed');
    const reason = input.reason.trim();

    // R6 (lição da reconferência da Nova sobre `PassengerRidePort.cancel`): a impressão inclui o
    // `tripId` — sem ele, a MESMA chave usada em OUTRA corrida com o mesmo motivo bateria no cache
    // e devolveria o resultado da corrida ERRADA.
    const body = fingerprint({ tripId, reason });
    const cached = cancelCache.get(idempotencyKey);
    if (cached) return cached.fingerprint === body ? cached.result : fail('idempotency_key_reused');

    const result = ((): Result<AdminTripDetail> => {
      const record = typeof tripId === 'string' ? trips.get(tripId) : undefined;
      if (!record) return failWith(catalogError(ADMIN_TRIP_ERRORS, 'not_found'));
      const outcome = cancelTrip(record.status, 'admin'); // N18: a MESMA regra do domínio, não uma lista copiada aqui
      if (!outcome.ok) return failWith(catalogError(ADMIN_TRIP_ERRORS, 'invalid_transition'));
      const fromStatus = record.status;
      record.status = outcome.state;
      record.events.push({ at: iso(clock()), fromStatus, toStatus: outcome.state, actor: 'admin', reason });
      audit.push({ action: 'trip.cancel', targetId: record.tripId, actorRole: role, atMs: clock() });
      return succeed(detailOf(record));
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
    if (!isValidReason((input as { readonly reason?: unknown }).reason)) return fail('validation_failed');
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
        record.events.push({ at: iso(clock()), fromStatus, toStatus: result.state, actor });
      }
      return result;
    },
  };

  return {
    port: { activeTrips, trip, cancel, set: setCategory, categories },
    control,
  };
}
