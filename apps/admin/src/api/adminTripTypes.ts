import type { AdminRole } from './types';

/**
 * Operação ao vivo da corrida (M5, fatia C4 — `docs/plano-m5.md` §9/N18), tela C15.
 *
 * ESPELHO manual do que `apps/api/src/trips/admin-route.ts` e `admin-service.ts` DEVOLVEM de verdade —
 * não de `@vuumbora/api-client/admin` (`AdminTripPort`/`AdminTripSummary`/`AdminTripEvent` daquele
 * pacote têm outros nomes de campo — `passengerFirstName`, `categorySlug`, `actor` como objeto — que a
 * rota real NUNCA produz; nenhum adaptador HTTP daquele pacote existe para esta porta). Mesma razão de
 * não importar o pacote em runtime que `documentReviewTypes.ts` já documenta (Dockerfile/COPY).
 *
 *   GET  /v1/admin/trips?status=active        → AdminTripSummary[]   (mais recente primeiro)
 *   GET  /v1/admin/trips/:id                   → AdminTripDetail (summary + origem/destino + linha do tempo)
 *   POST /v1/admin/trips/:id/cancel [operacao]  → { status }       (saída administrativa de `in_progress`
 *                                                                    e das fases anteriores — N18 permite
 *                                                                    `admin` a partir de qualquer fase não
 *                                                                    terminal, não só `in_progress`)
 *
 * Papel: `dono`/`operacao`, mesma matriz de `ADMIN_TRIP_ROLES`/`canOperateTrips` do pacote (os VALORES
 * batem; a FORMA dos dados, não).
 */

/** `TripStatus` de `@vuumbora/domain`, espelhado (o admin não importa o domínio em runtime). */
export const TRIP_STATUSES = [
  'requested',
  'searching_driver',
  'driver_assigned',
  'driver_en_route',
  'driver_arrived',
  'in_progress',
  'completed',
  'cancelled',
  'failed',
] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

/** Status que `GET /trips?status=active` nunca devolve (filtro do servidor). */
export const TERMINAL_TRIP_STATUSES: readonly TripStatus[] = ['completed', 'cancelled', 'failed'];

/** Quem registrou o evento na linha do tempo (`trip_events.actor_type`). */
export const TRIP_EVENT_ACTOR_TYPES = ['passenger', 'driver', 'system', 'admin'] as const;
export type TripEventActorType = (typeof TRIP_EVENT_ACTOR_TYPES)[number];

/** Quem opera a corrida ao vivo — espelha `ADMIN_TRIP_ROLES` do pacote (`@vuumbora/api-client/admin`). */
export const ADMIN_TRIP_ROLES: readonly AdminRole[] = ['dono', 'operacao'];

export function canOperateTrips(role: AdminRole | null | undefined): boolean {
  return !!role && ADMIN_TRIP_ROLES.includes(role);
}

/** Item da lista (`GET /trips?status=active`). Sem nome: a rota só devolve o ID da conta. */
export interface AdminTripSummary {
  readonly tripId: string;
  readonly status: TripStatus;
  readonly passengerId: string;
  readonly driverId: string | null;
  readonly categoryId: string;
  /** ISO 8601 — quando a corrida foi pedida. */
  readonly requestedAt: string;
}

/** Uma linha de `trip_events`: acréscimo puro, nunca editada. */
export interface AdminTripEvent {
  readonly fromStatus: TripStatus | null;
  readonly toStatus: TripStatus;
  readonly actorType: TripEventActorType;
  readonly actorId: string | null;
  readonly reason: string | null;
  /** ISO 8601. */
  readonly createdAt: string;
}

export interface AdminTripDetail extends AdminTripSummary {
  readonly origin: { readonly label: string; readonly address: string };
  readonly destination: { readonly label: string; readonly address: string };
  /** Mais antigo primeiro. */
  readonly events: readonly AdminTripEvent[];
  /** Nota e comentário do passageiro; `null` sem avaliação (ou servidor anterior à 1.11.0). */
  readonly rating: { readonly stars: number; readonly comment: string | null } | null;
}

/** `POST /trips/:id/cancel`. O motivo é OBRIGATÓRIO — 1 a 300 caracteres depois do trim
 * (`cancelBodySchema` de `admin-route.ts`; NÃO é a régua de 10-500 de `SuspendDriverInput`). */
export interface AdminCancelTripInput {
  readonly reason: string;
}

export const CANCEL_REASON_MIN_LENGTH = 1;
export const CANCEL_REASON_MAX_LENGTH = 300;

export interface AdminCancelTripResult {
  readonly status: TripStatus;
}

/** `code` de validação → campo do formulário. A rota manda só `{ code, message }`, sem `fields`. */
export const ADMIN_TRIP_FIELD_BY_CODE: Readonly<Record<string, string>> = {
  validation_failed: 'reason',
};
