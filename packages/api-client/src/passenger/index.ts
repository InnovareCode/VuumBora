/**
 * Portas do PASSAGEIRO. Nunca importar em apps/driver.
 *
 *   const { port, control } = createMockPassengerRidePort();
 *   const quoted = await port.quote({ origin, destination });
 *   const requested = await port.request({ quoteId, paymentMethodId }, idempotencyKey);
 *   const unsubscribe = port.subscribe(tripId, onEvent);
 *   control.advance(tripId, 'searching_driver'); // ver README
 */
export type {
  CancelReason,
  CategoryAvailability,
  CategoryQuote,
  FavoriteDriverPort,
  PassengerRidePort,
  PassengerTripHistoryEntry,
  PassengerTripHistoryInput,
  PassengerTripSnapshot,
  PlacesPort,
  Quote,
  QuoteInput,
  RateTripInput,
  RequestRideInput,
  SetFavoriteDriverInput,
  TripDriverSummary,
} from './types';

export { createMockPassengerRidePort } from './mock-adapter';
export type { MockPassengerRide, MockPassengerRideControl, MockPassengerRideOptions } from './mock-adapter';
/** C7: `PassengerRidePort` contra a API real. */
export { createPassengerRideHttpAdapter } from './ride-http-adapter';
export type { PassengerRideHttpOptions } from './ride-http-adapter';

/** Casa, trabalho e favoritos (0068). */
export { createMockSavedPlaces, createSavedPlacesHttpAdapter, SAVED_PLACE_ERRORS, SAVED_PLACE_NAME_MAX_LENGTH, SAVED_PLACES_MAX } from './saved-places';
export type { SavedPlace, SavedPlaceKind, SavedPlacesPort } from './saved-places';

export { createMockPlacesPort } from './places-mock-adapter';
export type { MockPlacesOptions } from './places-mock-adapter';

/** M4 (fatia K0 do `docs/plano-m3-m4.md`): busca pelo servidor, área, categorias e cotação assinada. */
export { GEO_QUOTE_ERRORS } from './geo-types';
export type {
  FareQuote,
  FareQuoteInput,
  FareQuotePort,
  FareQuoteResult,
  GeoPort,
  GeoQuoteErrorCode,
  GeoSearchInput,
  GeoSearchKind,
  GeoSearchResult,
  GeoSearchSource,
  LatLng,
  QuotePoint,
  QuoteRoute,
  ReverseGeocodeResult,
  RideCategory,
  ServiceArea,
} from './geo-types';
export { createMockPassengerGeo, MOCK_GEO_PLACES } from './geo-mock-adapter';
/** G3/G4: o adaptador `http` das mesmas portas (mesmos erros do mock). */
export { createPassengerGeoHttpAdapter } from './geo-http-adapter';
export type { PassengerGeoHttpOptions } from './geo-http-adapter';
export type { MockFareVersion, MockGeoPlace, MockPassengerGeo, MockPassengerGeoControl, MockPassengerGeoOptions } from './geo-mock-adapter';
export { MOCK_RIDE_CATEGORIES, MOCK_SERVICE_AREA, MOCK_TEST_FARE_VERSION } from '../geo/mock-data';
export type { MockRideCategory } from '../geo/mock-data';
