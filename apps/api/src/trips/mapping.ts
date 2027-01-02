/**
 * `TripRecord` (banco) → DTO de resposta (contrato `PassengerTripSnapshot`/`DriverTripSnapshot`/histórico,
 * `packages/api-client/src/{passenger,driver}/types.ts`). Funções PURAS — quem chama já buscou motorista,
 * passageiro e preço; nenhuma consulta ao banco aqui, para o mapeamento ser testável sem conexão.
 *
 * `estimatedPayout`/`payout`: até o M6 decidir o repasse variável (D-23), o valor é o preço FECHADO da
 * cotação (`fare_quotes.price_cents`), sem desconto de taxa — simplificação CONSCIENTE (dívida registrada
 * no handoff da C4): não é o valor final que o motorista vai receber quando a taxa entrar.
 */
import { isPickupCodeVisible, toApproximatePlace } from '@vuumbora/domain';
import { driverPhotoUrl } from '../lib/driver-photo-url.js';
import type { DriverSummaryRow, PassengerSummaryRow, TripRecord } from './types.js';

/** Exportada (não só local): `relation-service.ts` (favorito/link público) reusa, em vez de duplicar. */
export function firstNameOf(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? fullName;
}

export interface PlaceDto {
  readonly label: string;
  readonly address: string;
  readonly point: { readonly latitude: number; readonly longitude: number };
  readonly neighborhood?: string;
}

function placeOf(side: TripRecord['origin'] | TripRecord['destination']): PlaceDto {
  return {
    label: side.label,
    address: side.address,
    point: { latitude: side.lat, longitude: side.lng },
    ...(side.neighborhood ? { neighborhood: side.neighborhood } : {}),
  };
}

export interface TripDriverSummaryDto {
  readonly driverId: string;
  readonly firstName: string;
  readonly plate: string;
  readonly vehicleModel?: string;
  readonly vehicleColor?: string;
  readonly photoUrl?: string;
}

function driverSummaryOf(driver: DriverSummaryRow): TripDriverSummaryDto {
  const photoUrl = driverPhotoUrl(driver.photo_document_id);
  return {
    driverId: driver.driver_id, firstName: firstNameOf(driver.full_name), plate: driver.plate, vehicleModel: driver.model, vehicleColor: driver.color,
    ...(photoUrl ? { photoUrl } : {}),
  };
}

export interface PassengerTripSnapshotDto {
  readonly tripId: string;
  readonly status: TripRecord['status'];
  readonly seq: number;
  readonly driver?: TripDriverSummaryDto;
  readonly pickupCode?: string;
  readonly failureReason?: 'no_driver_found';
  /** Hora em que o passageiro embarcou (início da viagem). */
  readonly startedAt?: string;
}

/** Só `GET /v1/trips/current` (lida uma vez, ao abrir o app) leva o trajeto; `GET /v1/trips/:id` é consultada em laço e não carrega endereço. */
export interface PassengerCurrentTripDto extends PassengerTripSnapshotDto {
  /** Duração da viagem na cotação: com o app reaberto antes do embarque, é dela que sai a previsão de chegada. */
  readonly tripDurationS?: number;
  readonly origin: PlaceDto;
  readonly destination: PlaceDto;
}

export function toPassengerCurrentTrip(trip: TripRecord, driver: DriverSummaryRow | null, pickupCode: string | null, tripDurationS: number | undefined): PassengerCurrentTripDto {
  return {
    ...toPassengerSnapshot(trip, driver, pickupCode),
    origin: placeOf(trip.origin),
    destination: placeOf(trip.destination),
    ...(tripDurationS !== undefined ? { tripDurationS } : {}),
  };
}

export function toPassengerSnapshot(trip: TripRecord, driver: DriverSummaryRow | null, pickupCode: string | null): PassengerTripSnapshotDto {
  return {
    tripId: trip.id,
    status: trip.status,
    seq: trip.stateSeq,
    ...(driver ? { driver: driverSummaryOf(driver) } : {}),
    ...(isPickupCodeVisible(trip.status) && pickupCode ? { pickupCode } : {}),
    ...(trip.status === 'failed' && trip.failureReason ? { failureReason: trip.failureReason } : {}),
    ...(trip.startedAt ? { startedAt: trip.startedAt.toISOString() } : {}),
  };
}

export interface DriverTripSnapshotDto {
  readonly tripId: string;
  readonly status: TripRecord['status'];
  readonly seq: number;
  readonly pickup: PlaceDto;
  readonly destination: PlaceDto;
  readonly categoryId: string;
  readonly estimatedPayout: { readonly amountCents: number; readonly currency: 'BRL' };
  readonly passenger?: { readonly firstName: string };
  readonly arrivedAt?: string;
  readonly startedAt?: string;
  /** Duração da viagem na cotação. */
  readonly tripDurationS?: number;
}

export function toDriverSnapshot(trip: TripRecord, passenger: PassengerSummaryRow | null, quotePriceCents: number, tripDurationS: number | undefined): DriverTripSnapshotDto {
  return {
    tripId: trip.id,
    status: trip.status,
    seq: trip.stateSeq,
    pickup: placeOf(trip.origin),
    destination: placeOf(trip.destination),
    categoryId: trip.categorySlug,
    estimatedPayout: { amountCents: quotePriceCents, currency: 'BRL' },
    ...(passenger ? { passenger: { firstName: firstNameOf(passenger.full_name) } } : {}),
    ...(trip.arrivedAt ? { arrivedAt: trip.arrivedAt.toISOString() } : {}),
    ...(trip.startedAt ? { startedAt: trip.startedAt.toISOString() } : {}),
    ...(tripDurationS !== undefined ? { tripDurationS } : {}),
  };
}

export interface PassengerTripHistoryEntryDto {
  readonly tripId: string;
  readonly status: TripRecord['status'];
  readonly requestedAt: string;
  readonly endedAt: string;
  readonly origin: PlaceDto;
  readonly destination: PlaceDto;
  readonly categoryId: string;
  readonly distanceM: number;
  readonly durationS: number;
  readonly fare?: { readonly amountCents: number; readonly currency: 'BRL' };
  readonly driver?: TripDriverSummaryDto;
}

/** `distanceM`/`durationS` vêm da cotação consumida (a MESMA rota precificada, D-06) — nunca recalculados aqui. */
export function toPassengerHistoryEntry(
  trip: TripRecord,
  driver: DriverSummaryRow | null,
  route: { readonly distanceM: number; readonly durationS: number },
): PassengerTripHistoryEntryDto {
  const endedAt = trip.completedAt ?? trip.cancelledAt ?? trip.createdAt;
  return {
    tripId: trip.id,
    status: trip.status,
    requestedAt: trip.requestedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    origin: placeOf(trip.origin),
    destination: placeOf(trip.destination),
    categoryId: trip.categorySlug,
    distanceM: route.distanceM,
    durationS: route.durationS,
    ...(trip.status === 'completed' && trip.finalPriceCents !== null ? { fare: { amountCents: trip.finalPriceCents, currency: 'BRL' as const } } : {}),
    ...(driver ? { driver: driverSummaryOf(driver) } : {}),
  };
}

export interface DriverTripHistoryEntryDto {
  readonly tripId: string;
  readonly status: TripRecord['status'];
  readonly assignedAt: string;
  readonly endedAt: string;
  readonly pickup: ReturnType<typeof toApproximatePlace>;
  readonly destination: ReturnType<typeof toApproximatePlace>;
  readonly categoryId: string;
  readonly distanceM: number;
  readonly durationS: number;
  readonly payout?: { readonly amountCents: number; readonly currency: 'BRL' };
}

/** PP-14: só bairro + ponto arredondado dos dois lados, nunca o endereço exato — mesmo tempo depois da corrida. */
export function toDriverHistoryEntry(
  trip: TripRecord,
  route: { readonly distanceM: number; readonly durationS: number },
  quotePriceCents: number,
): DriverTripHistoryEntryDto {
  const endedAt = trip.completedAt ?? trip.cancelledAt ?? trip.createdAt;
  return {
    tripId: trip.id,
    status: trip.status,
    assignedAt: (trip.matchedAt ?? trip.requestedAt).toISOString(),
    endedAt: endedAt.toISOString(),
    pickup: toApproximatePlace(placeOf(trip.origin)),
    destination: toApproximatePlace(placeOf(trip.destination)),
    categoryId: trip.categorySlug,
    distanceM: route.distanceM,
    durationS: route.durationS,
    ...(trip.status === 'completed' ? { payout: { amountCents: quotePriceCents, currency: 'BRL' as const } } : {}),
  };
}
