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
export { createSafetyHttpAdapter, raiseAlertWithRetry, SAFETY_ALERT_ERRORS } from './safety-http';
export type { SafetyHttpOptions } from './safety-http';
export { createConversationController, createMockTripMessages, createTripMessageHttpAdapter, TRIP_MESSAGE_ERRORS, TRIP_MESSAGE_MAX_LENGTH } from './messages';
export type {
  ConversationController,
  ConversationEntry,
  ConversationEntryStatus,
  ConversationState,
  MockTripMessages,
  TripConversation,
  TripMessage,
  TripMessageHttpOptions,
  TripMessagePort,
} from './messages';
export { createMockRealtimeConnection } from './realtime-mock';
export type { MockRealtimeConnection, MockRealtimeConnectionControl, MockRealtimeConnectionOptions } from './realtime-mock';
/** C7: a conexão `http` real (`/v1/realtime`), e o `TripRealtimePort` genérico por cima dela (resync + polling de reserva). */
export { createRealtimeConnection } from './realtime-http';
export type { RealtimeHttpOptions, RealtimeSocketFactory, RealtimeSocketLike } from './realtime-http';
export { createTripRealtimeSubscriber } from './realtime-subscription';
export type { TripRealtimeSubscriberOptions, TripStatusSnapshot } from './realtime-subscription';
export { DISPATCH_LOCATION_ERRORS, DISPATCH_OFFER_ERRORS, DRIVER_ROUTE_NAVIGATION_ERRORS, DRIVER_TRIP_ERRORS, PASSENGER_TRIP_ERRORS } from './trip-errors';
export type {
  DispatchLocationErrorCode,
  DispatchOfferErrorCode,
  DriverRouteNavigationErrorCode,
  DriverTripErrorCode,
  PassengerTripErrorCode,
} from './trip-errors';
export {
  acceptConflict,
  availabilityConflict,
  cancelConflict,
  driverActionConflict,
  driverMismatchConflict,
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
  DriverMismatchConflictReason,
  FavoriteConflictReason,
  QuoteConflictReason,
  RateConflictReason,
  RequestConflictReason,
  SafetyConflictReason,
} from './result';
