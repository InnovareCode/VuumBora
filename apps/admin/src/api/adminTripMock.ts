import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import type { AdminTripPort } from './adminTrip';
import { ADMIN_TRIP_ROLES, type AdminTripDetail, type AdminTripEvent, type AdminTripSummary, type TripStatus } from './adminTripTypes';

/**
 * Mock EXPLÍCITO da operação ao vivo (nunca fallback silencioso — ver `src/api/index.ts`). Sem servidor
 * real para esta porta na mesma máquina de dev, o painel ainda precisa de dado para construir a tela.
 *
 * Mesma regra de cancelamento do domínio (`CANCELLABLE_FROM.admin` em `@vuumbora/domain/trip-lifecycle`,
 * N18) — reescrita aqui, sem importar o pacote: `admin` cancela de qualquer fase NÃO terminal
 * (`requested` … `in_progress`), não só `in_progress`.
 */

const CANCELLABLE_BY_ADMIN: readonly TripStatus[] = [
  'requested',
  'searching_driver',
  'driver_assigned',
  'driver_en_route',
  'driver_arrived',
  'in_progress',
];

interface MockTrip {
  readonly tripId: string;
  status: TripStatus;
  readonly passengerId: string;
  driverId: string | null;
  readonly categoryId: string;
  readonly requestedAt: string;
  readonly origin: { readonly label: string; readonly address: string };
  readonly destination: { readonly label: string; readonly address: string };
  events: AdminTripEvent[];
}

function seedTrips(now: number): MockTrip[] {
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
  return [
    {
      tripId: '11111111-1111-4111-8111-111111111111',
      status: 'in_progress',
      passengerId: 'a1a1a1a1-0000-4000-8000-000000000001',
      driverId: 'd1d1d1d1-0000-4000-8000-000000000001',
      categoryId: 'vuumbora',
      requestedAt: hoursAgo(1.2),
      origin: { label: 'Casa', address: 'Rua das Flores, 100 — Petrópolis, Natal' },
      destination: { label: 'Trabalho', address: 'Av. Engenheiro Roberto Freire, 2000 — Capim Macio, Natal' },
      events: [
        { fromStatus: null, toStatus: 'requested', actorType: 'passenger', actorId: 'a1a1a1a1-0000-4000-8000-000000000001', reason: null, createdAt: hoursAgo(1.2) },
        { fromStatus: 'requested', toStatus: 'searching_driver', actorType: 'system', actorId: null, reason: null, createdAt: hoursAgo(1.18) },
        { fromStatus: 'searching_driver', toStatus: 'driver_assigned', actorType: 'system', actorId: null, reason: null, createdAt: hoursAgo(1.1) },
        { fromStatus: 'driver_assigned', toStatus: 'driver_en_route', actorType: 'driver', actorId: 'd1d1d1d1-0000-4000-8000-000000000001', reason: null, createdAt: hoursAgo(1.05) },
        { fromStatus: 'driver_en_route', toStatus: 'driver_arrived', actorType: 'driver', actorId: 'd1d1d1d1-0000-4000-8000-000000000001', reason: null, createdAt: hoursAgo(0.9) },
        { fromStatus: 'driver_arrived', toStatus: 'in_progress', actorType: 'driver', actorId: 'd1d1d1d1-0000-4000-8000-000000000001', reason: null, createdAt: hoursAgo(0.85) },
      ],
    },
    {
      tripId: '22222222-2222-4222-8222-222222222222',
      status: 'searching_driver',
      passengerId: 'a2a2a2a2-0000-4000-8000-000000000002',
      driverId: null,
      categoryId: 'conforto',
      requestedAt: hoursAgo(0.05),
      origin: { label: 'Shopping Midway', address: 'Av. Senador Salgado Filho, 2234 — Candelária, Natal' },
      destination: { label: 'Aeroporto', address: 'Aeroporto Internacional de Natal, São Gonçalo do Amarante' },
      events: [
        { fromStatus: null, toStatus: 'requested', actorType: 'passenger', actorId: 'a2a2a2a2-0000-4000-8000-000000000002', reason: null, createdAt: hoursAgo(0.05) },
        { fromStatus: 'requested', toStatus: 'searching_driver', actorType: 'system', actorId: null, reason: null, createdAt: hoursAgo(0.04) },
      ],
    },
    {
      tripId: '33333333-3333-4333-8333-333333333333',
      status: 'driver_en_route',
      passengerId: 'a3a3a3a3-0000-4000-8000-000000000003',
      driverId: 'd3d3d3d3-0000-4000-8000-000000000003',
      categoryId: 'vuumbora',
      requestedAt: hoursAgo(0.3),
      origin: { label: 'Universidade', address: 'Av. Sen. Salgado Filho, s/n — Lagoa Nova, Natal' },
      destination: { label: 'Casa', address: 'Rua Apodi, 500 — Tirol, Natal' },
      events: [
        { fromStatus: null, toStatus: 'requested', actorType: 'passenger', actorId: 'a3a3a3a3-0000-4000-8000-000000000003', reason: null, createdAt: hoursAgo(0.3) },
        { fromStatus: 'requested', toStatus: 'searching_driver', actorType: 'system', actorId: null, reason: null, createdAt: hoursAgo(0.29) },
        { fromStatus: 'searching_driver', toStatus: 'driver_assigned', actorType: 'system', actorId: null, reason: null, createdAt: hoursAgo(0.22) },
        { fromStatus: 'driver_assigned', toStatus: 'driver_en_route', actorType: 'driver', actorId: 'd3d3d3d3-0000-4000-8000-000000000003', reason: null, createdAt: hoursAgo(0.2) },
      ],
    },
  ];
}

export interface MockAdminTripOptions {
  /** Papel de quem chama, lido a CADA chamada — o 403 por papel aparece igual ao do servidor. */
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
  readonly nextEventId?: () => string;
}

/** `port` + o gancho que o mock de bloqueio de passageiro (`adminPassengerMock.ts`) usa para cancelar a
 * corrida não terminal do passageiro bloqueado — mesmo efeito do `blockPassenger` real (ver o cabeçalho de
 * `services/passenger-moderation-service.ts`), sem o mock de passageiro precisar conhecer a lista de
 * corridas por dentro. */
export interface MockAdminTripHandle {
  readonly port: AdminTripPort;
  /** Corrida não terminal mais recente do passageiro, cancelada com o motivo FIXO do bloqueio. `null` = nenhuma. */
  readonly cancelActiveTripForPassenger: (passengerId: string, reason: string) => string | null;
}

function toSummary(trip: MockTrip): AdminTripSummary {
  return { tripId: trip.tripId, status: trip.status, passengerId: trip.passengerId, driverId: trip.driverId, categoryId: trip.categoryId, requestedAt: trip.requestedAt };
}

function toDetail(trip: MockTrip): AdminTripDetail {
  return { ...toSummary(trip), origin: trip.origin, destination: trip.destination, events: trip.events, rating: null };
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const NOT_FOUND: ApiError = { kind: 'not_found' };

/** Mesma lista por dentro, agora com o gancho `cancelActiveTripForPassenger` (ver `MockAdminTripHandle`). */
export function createMockAdminTripHandle(options: MockAdminTripOptions): MockAdminTripHandle {
  const now = options.now ?? (() => Date.now());
  const trips = seedTrips(now());
  const replies = new Map<string, Result<unknown>>();

  function denied(): boolean {
    return !ADMIN_TRIP_ROLES.includes((options.role() ?? 'suporte') as AdminRole);
  }

  const port: AdminTripPort = {
    async activeTrips() {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const active = trips.filter((t) => t.status !== 'completed' && t.status !== 'cancelled' && t.status !== 'failed');
      active.sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt));
      return { ok: true, data: active.map(toSummary), origin: 'mock' };
    },
    async trip(tripId) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const trip = trips.find((t) => t.tripId === tripId);
      if (!trip) return { ok: false, error: NOT_FOUND };
      return { ok: true, data: toDetail(trip), origin: 'mock' };
    },
    async cancel(tripId, input, idempotencyKey) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const cached = replies.get(idempotencyKey);
      if (cached) return cached as Result<{ readonly status: TripStatus }>;

      const trip = trips.find((t) => t.tripId === tripId);
      if (!trip) {
        const result: Result<{ readonly status: TripStatus }> = { ok: false, error: NOT_FOUND };
        return result;
      }
      const trimmed = input.reason.trim();
      if (trimmed.length < 1 || trimmed.length > 300) {
        return { ok: false, error: { kind: 'validation', fields: { reason: 'Informe o motivo (até 300 caracteres).' } } };
      }
      if (!CANCELLABLE_BY_ADMIN.includes(trip.status)) {
        return { ok: false, error: { kind: 'conflict', reason: 'invalid_transition' } };
      }

      const fromStatus = trip.status;
      trip.status = 'cancelled';
      trip.events.push({ fromStatus, toStatus: 'cancelled', actorType: 'admin', actorId: 'mock-admin', reason: trimmed, createdAt: new Date(now()).toISOString() });
      const result: Result<{ readonly status: TripStatus }> = { ok: true, data: { status: 'cancelled' }, origin: 'mock' };
      replies.set(idempotencyKey, result);
      return result;
    },
  };

  function cancelActiveTripForPassenger(passengerId: string, reason: string): string | null {
    const trip = trips.find((t) => t.passengerId === passengerId && CANCELLABLE_BY_ADMIN.includes(t.status));
    if (!trip) return null;
    const fromStatus = trip.status;
    trip.status = 'cancelled';
    trip.events.push({ fromStatus, toStatus: 'cancelled', actorType: 'admin', actorId: 'mock-admin', reason, createdAt: new Date(now()).toISOString() });
    return trip.tripId;
  }

  return { port, cancelActiveTripForPassenger };
}

/** Só o `port`, para quem (testes antigos, outras portas) não precisa do gancho de bloqueio de passageiro. */
export function createMockAdminTripAdapter(options: MockAdminTripOptions): AdminTripPort {
  return createMockAdminTripHandle(options).port;
}
