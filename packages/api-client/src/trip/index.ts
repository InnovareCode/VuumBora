/**
 * `@vuumbora/api-client/trip` — o que `./passenger` e `./driver` precisam concordar sobre uma
 * corrida (status base, eventos de tempo real, idempotência). Nenhum perfil importa o subcaminho
 * do outro: o que é comum mora aqui.
 */
export type {
  CancelActor,
  FavoriteDriver,
  RealtimeCloseReason,
  RealtimeConnection,
  RealtimeConnectionState,
  RealtimeServerEvent,
  SafetyAlertInput,
  SafetyAlertResult,
  SafetyPort,
  TripBaseSnapshot,
  TripEvent,
  TripFailureReason,
  TripHistoryPage,
  TripRealtimePort,
} from './types';
export { createTripStore, DRIVER_ASSIGNED_STATUSES } from './mock-store';
export type { TripStore, TripStoreRecord } from './mock-store';
export { createIdempotencyCache, fingerprint } from './idempotency';
export type { IdempotencyCache, IdempotencyRecord } from './idempotency';
export { createMockSafetyPort } from './safety-mock';
export type { MockSafetyOptions } from './safety-mock';
export { createMockRealtimeConnection } from './realtime-mock';
export type { MockRealtimeConnection, MockRealtimeConnectionControl, MockRealtimeConnectionOptions } from './realtime-mock';
export {
  acceptConflict,
  availabilityConflict,
  cancelConflict,
  driverActionConflict,
  failWith,
  favoriteConflict,
  notFound,
  quoteConflict,
  rateConflict,
  requestConflict,
  safetyConflict,
  succeed,
  tripsNotAvailable,
  validation,
} from './result';
export type {
  AcceptConflictReason,
  AvailabilityConflictReason,
  CancelConflictReason,
  DriverActionConflictReason,
  FavoriteConflictReason,
  QuoteConflictReason,
  RateConflictReason,
  RequestConflictReason,
  SafetyConflictReason,
} from './result';
