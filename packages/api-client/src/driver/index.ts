/**
 * Portas do MOTORISTA. Nunca importar em apps/passenger.
 *
 *   const { offerPort, tripPort, journeyPort, locationPort, control } = createMockDriverRidePort();
 *   await journeyPort.setAvailability({ online: true, point });
 *   const rideOffer = control.offer({ pickup, destination, categoryId, estimatedPayout });
 *   const accepted = await offerPort.accept(rideOffer, idempotencyKey);
 *   const arrived = await tripPort.arrived(accepted.data.tripId, idempotencyKey); // ver README
 */
export type {
  DeclineReason,
  DriverAvailabilityInput,
  DriverCancelReason,
  DriverAvailabilitySnapshot,
  DriverJourneyPort,
  DriverLocationPort,
  DriverManeuver,
  DriverManeuverModifier,
  DriverManeuverType,
  DriverOfferPort,
  DriverPreferences,
  DriverPreferencesPort,
  DriverRealtimeConnection,
  DriverRealtimeServerEvent,
  DriverRoute,
  DriverRouteInput,
  DriverRouteLeg,
  DriverRoutePoint,
  DriverRouteReason,
  DriverRouteStep,
  DriverRouteVoiceInstruction,
  DriverStartTripInput,
  DriverSummaryPort,
  DriverTodaySummary,
  DriverTripHistoryEntry,
  DriverTripHistoryInput,
  DriverTripHistoryPort,
  DriverTripPort,
  DriverTripSnapshot,
  LocationFix,
  OfferEvent,
} from './types';

/** M3 (fatia K0 do `docs/plano-m3-m4.md`): vínculo, etapa 2, veículo, verificação e documentos. */
export { DRIVER_AVAILABILITY_ERRORS, DRIVER_IDENTITY_CHECK_ERRORS, DRIVER_ONBOARDING_ERRORS } from './onboarding-types';
export type {
  DriverAvailabilityErrorCode,
  DocumentUploadPort,
  DocumentUploadRequest,
  DocumentUploadTarget,
  DriverIdentityCheckErrorCode,
  DriverIdentityCheckPort,
  DriverOnboardingErrorCode,
  DriverOnboardingInput,
  DriverOnboardingPort,
  DriverVerification,
  IdentityCheckUploadRequest,
  IdentityCheckUploadTarget,
  LinkApplicationResult,
  UploadSource,
} from './onboarding-types';
export type {
  CnhCategory,
  DocumentRejection,
  DocumentRequirement,
  DriverAddress,
  DriverCnh,
  DriverDocumentSummary,
  DriverVehicleInput,
} from '../documents/types';
export { createMockDriverOnboarding } from './onboarding-mock-adapter';
/** D4: os mesmos contratos contra a API real (`/v1/driver/*`), com o token do `SessionManager`. */
export {
  createDocumentUploadHttpAdapter,
  createDriverIdentityCheckHttpAdapter,
  createDriverJourneyHttpAdapter,
  createDriverOnboardingHttpAdapter,
} from './onboarding-http-adapter';
export type { DocumentUploadHttpOptions, DriverHttpOptions } from './onboarding-http-adapter';
export type { MockDriverOnboarding, MockDriverOnboardingControl, MockDriverOnboardingOptions, MockReviewDecision } from './onboarding-mock-adapter';
export { createDocumentStore } from '../documents/mock-store';
export type { DocumentStore, DocumentStoreOptions } from '../documents/mock-store';

/** Selfie de CONFERÊNCIA (`docs/contrato-foto-motorista.md`, 01/01/2027) — distinta do mock do cadastro acima. */
export { createMockDriverIdentityCheck } from './identity-check-mock-adapter';
export type {
  IdentityCheckReason,
  MockDriverIdentityCheck,
  MockDriverIdentityCheckControl,
  MockDriverIdentityCheckOptions,
} from './identity-check-mock-adapter';

export { createMockDriverRidePort } from './mock-adapter';
export type {
  MockDriverRide,
  MockDriverRideControl,
  MockDriverRideOptions,
  OfferInput,
} from './mock-adapter';

/** C7: `DriverTripPort`/`DriverOfferPort`/`DriverTripHistoryPort`/`DriverLocationPort` contra a API real. */
export { createDriverOfferHttpAdapter, createDriverSummaryHttpAdapter, createDriverTripHistoryHttpAdapter, createDriverTripHttpAdapter } from './ride-http-adapter';
export type { DispatchOfferHttpOptions, DriverSummaryHttpOptions, DriverTripHttpOptions } from './ride-http-adapter';
export { createDriverLocationHttpAdapter } from './location-http-adapter';
export type { DriverLocationHttpOptions } from './location-http-adapter';
export { createLocationSender } from './location-sender';
export type { LocationSender, LocationSenderOptions } from './location-sender';
