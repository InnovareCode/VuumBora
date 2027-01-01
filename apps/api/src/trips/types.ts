/**
 * Tipos internos da corrida no servidor (M5, fatia C4 — `docs/plano-m5.md` §2/§9/§10).
 *
 * Não importa `@vuumbora/api-client`: este pacote é consumido pelos APPS (frontend), não pela API — o
 * mesmo padrão de `routes/geo-route.ts`, que produz o JSON na mão sem importar o tipo do app. O
 * CONTRATO (campo a campo) é o de `packages/api-client/src/{trip,passenger,driver}/types.ts`; aqui só a
 * forma de banco e a forma de resposta.
 */
import type { TripStatus } from '@vuumbora/domain';
import type { DistanceSource } from './distance-measurement.js';

export type { TripStatus };

/** Linha de `trips` (snake_case, exatamente como a 0027 criou). */
export interface TripDbRow {
  readonly id: string;
  readonly passenger_id: string;
  readonly driver_id: string | null;
  readonly vehicle_id: string | null;
  readonly category_slug: string;
  readonly fare_quote_id: string;
  readonly status: TripStatus;
  readonly state_seq: number;
  readonly current_offer_id: string | null;
  readonly prefer_favorite: boolean;
  readonly matched_via: 'dispatch' | 'favorite' | null;
  readonly search_started_at: Date | null;
  readonly failure_reason: 'no_driver_found' | null;
  readonly billing_mode: 'unbilled' | 'billed';
  readonly origin_label: string;
  readonly origin_address: string;
  readonly origin_lat: number;
  readonly origin_lng: number;
  readonly origin_neighborhood: string | null;
  readonly destination_label: string;
  readonly destination_address: string;
  readonly destination_lat: number;
  readonly destination_lng: number;
  readonly destination_neighborhood: string | null;
  readonly requested_at: Date;
  readonly matched_at: Date | null;
  readonly arrived_at: Date | null;
  readonly started_at: Date | null;
  readonly completed_at: Date | null;
  readonly cancelled_at: Date | null;
  readonly cancelled_by: 'passenger' | 'driver' | 'admin' | 'system' | null;
  readonly cancellation_reason: string | null;
  readonly final_price_cents: number | null;
  readonly final_distance_m: number | null;
  readonly final_duration_s: number | null;
  /** Origem de `final_distance_m` (0036) — ver `DistanceSource`; `null` = corrida completada antes da 0036. */
  readonly final_distance_source: DistanceSource | null;
  readonly engaged_seconds: number | null;
  readonly created_at: Date;
}

/** `TripDbRow` mapeada para camelCase — o que o resto do módulo (serviço, mapeamento de resposta) consome. */
export interface TripRecord {
  readonly id: string;
  readonly passengerId: string;
  readonly driverId: string | null;
  readonly vehicleId: string | null;
  readonly categorySlug: string;
  readonly fareQuoteId: string;
  readonly status: TripStatus;
  readonly stateSeq: number;
  readonly preferFavorite: boolean;
  readonly failureReason: 'no_driver_found' | null;
  readonly billingMode: 'unbilled' | 'billed';
  readonly origin: { readonly label: string; readonly address: string; readonly lat: number; readonly lng: number; readonly neighborhood: string | null };
  readonly destination: { readonly label: string; readonly address: string; readonly lat: number; readonly lng: number; readonly neighborhood: string | null };
  readonly requestedAt: Date;
  readonly matchedAt: Date | null;
  readonly arrivedAt: Date | null;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
  readonly cancelledAt: Date | null;
  readonly cancelledBy: 'passenger' | 'driver' | 'admin' | 'system' | null;
  readonly cancellationReason: string | null;
  readonly finalPriceCents: number | null;
  readonly finalDistanceM: number | null;
  readonly finalDurationS: number | null;
  readonly finalDistanceSource: DistanceSource | null;
  readonly engagedSeconds: number | null;
  readonly createdAt: Date;
}

export function mapTripRow(row: TripDbRow): TripRecord {
  return {
    id: row.id,
    passengerId: row.passenger_id,
    driverId: row.driver_id,
    vehicleId: row.vehicle_id,
    categorySlug: row.category_slug,
    fareQuoteId: row.fare_quote_id,
    status: row.status,
    stateSeq: row.state_seq,
    preferFavorite: row.prefer_favorite,
    failureReason: row.failure_reason,
    billingMode: row.billing_mode,
    origin: { label: row.origin_label, address: row.origin_address, lat: row.origin_lat, lng: row.origin_lng, neighborhood: row.origin_neighborhood },
    destination: { label: row.destination_label, address: row.destination_address, lat: row.destination_lat, lng: row.destination_lng, neighborhood: row.destination_neighborhood },
    requestedAt: row.requested_at,
    matchedAt: row.matched_at,
    arrivedAt: row.arrived_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    cancelledAt: row.cancelled_at,
    cancelledBy: row.cancelled_by,
    cancellationReason: row.cancellation_reason,
    finalPriceCents: row.final_price_cents,
    finalDistanceM: row.final_distance_m,
    finalDurationS: row.final_duration_s,
    finalDistanceSource: row.final_distance_source,
    engagedSeconds: row.engaged_seconds,
    createdAt: row.created_at,
  };
}

/** Resumo do motorista ligado a uma linha de `drivers`/`vehicles`/`accounts`, para o snapshot do passageiro. */
export interface DriverSummaryRow {
  readonly driver_id: string;
  readonly full_name: string;
  readonly plate: string;
  readonly brand: string;
  readonly model: string;
  readonly color: string;
  /** Documento `profile_photo` aprovado. */
  readonly photo_document_id: string | null;
}

/** Resumo do passageiro (só o primeiro nome), para o snapshot do motorista. */
export interface PassengerSummaryRow {
  readonly full_name: string;
}

export const TERMINAL_STATUSES: ReadonlySet<TripStatus> = new Set(['completed', 'cancelled', 'failed']);
