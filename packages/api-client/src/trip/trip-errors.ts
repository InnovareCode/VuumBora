/**
 * Catálogos de erro das rotas de CORRIDA do M5 (fatia C7), espelhando `apps/api/src/trips/{passenger,
 * driver-trip}-route.ts` e `apps/api/src/dispatch/{offer,location}-route.ts` — os `ERRORS` de cada rota lá,
 * aqui, para o adaptador `http` montar o mesmo `ApiError` do mock (`createMockPassengerRidePort`/
 * `createMockDriverRidePort`) via `apiErrorFromServerReply`.
 *
 * Nenhuma entrada declara `field`: diferente de M3/M4 (um `code` = um campo fixo), as rotas de corrida
 * usam `code: 'validation_failed'` para QUALQUER campo (`pickupCode`, `reason`, `from`, `cursor`,
 * `paymentMethodId`...) e mandam o campo certo em `error.fields` — `apiErrorFromServerReply` já lê isso
 * direto do envelope (ver `server-error.ts::recordOfFields`), então o mapa estático não tem o que fazer
 * aqui.
 */
import type { ErrorCatalog } from '../server-error';

/** `apps/api/src/trips/passenger-route.ts` — compartilhado por `POST /v1/trips`, `/current`, `/:id`, `/:id/cancel` e `GET /v1/trips`. */
export const PASSENGER_TRIP_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  validation_failed: { status: 400, message: 'Verifique os campos destacados.' },
  idempotency_key_required: { status: 400, message: 'Informe o cabeçalho Idempotency-Key.' },
  not_passenger_account: { status: 403, message: 'Esta conta não é de passageiro.' },
  not_found: { status: 404, message: 'Corrida ou cotação não encontrada.' },
  quote_expired: { status: 409, message: 'O preço venceu. Calcule de novo.' },
  category_unavailable: { status: 409, message: 'Esta categoria não está disponível agora.' },
  active_trip_exists: { status: 409, message: 'Você já tem uma corrida em andamento.' },
  invalid_transition: { status: 409, message: 'Esta corrida não pode mais ser cancelada.' },
  not_completed: { status: 409, message: 'Esta corrida ainda não terminou.' },
  already_rated: { status: 409, message: 'Esta corrida já foi avaliada.' },
  rating_window_closed: { status: 409, message: 'O prazo para avaliar esta corrida já passou.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave de idempotência já foi usada com outro conteúdo.' },
  trips_not_available: { status: 503, message: 'As corridas ainda não estão disponíveis.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type PassengerTripErrorCode = keyof typeof PASSENGER_TRIP_ERRORS;

/** `apps/api/src/trips/driver-trip-route.ts` — compartilhado por todas as rotas de corrida do motorista depois do aceite. */
export const DRIVER_TRIP_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  validation_failed: { status: 400, message: 'Verifique os campos destacados.' },
  idempotency_key_required: { status: 400, message: 'Informe o cabeçalho Idempotency-Key.' },
  not_driver_account: { status: 403, message: 'Esta conta não é de motorista.' },
  not_found: { status: 404, message: 'Corrida não encontrada.' },
  invalid_transition: { status: 409, message: 'Esta corrida não está na fase esperada.' },
  too_far_from_pickup: { status: 409, message: 'Você ainda não está no local do embarque.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave de idempotência já foi usada com outro conteúdo.' },
  rate_limited: { status: 429, message: 'Muitas tentativas. Peça o código ao passageiro de novo ou cancele.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type DriverTripErrorCode = keyof typeof DRIVER_TRIP_ERRORS;

/**
 * F1 (navegação do motorista, `docs/plano-navegacao-no-app.md` §2) — `POST /v1/driver/trips/:id/route`.
 * Catálogo PRÓPRIO (não `DRIVER_TRIP_ERRORS` acima): `not_found`/`invalid_body` aqui falam de ROTA de
 * navegação, e `trip_state`/`invalid_position`/`route_unavailable` só existem nesta rota.
 */
export const DRIVER_ROUTE_NAVIGATION_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  invalid_position: { status: 400, message: 'Posição inválida.', field: 'position' },
  not_driver_account: { status: 403, message: 'Esta conta não é de motorista.' },
  not_found: { status: 404, message: 'Corrida não encontrada.' },
  trip_state: { status: 409, message: 'Esta corrida não está numa fase com rota para mostrar.' },
  rate_limited: { status: 429, message: 'Muitas chamadas seguidas. Aguarde um pouco.' },
  route_unavailable: { status: 503, message: 'Não conseguimos calcular a rota agora.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type DriverRouteNavigationErrorCode = keyof typeof DRIVER_ROUTE_NAVIGATION_ERRORS;

/** `apps/api/src/dispatch/offer-route.ts` — `GET /v1/driver/offers/current`, `/accept`, `/decline`. */
export const DISPATCH_OFFER_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  idempotency_key_required: { status: 400, message: 'Informe o cabeçalho Idempotency-Key.' },
  not_found: { status: 404, message: 'Oferta não encontrada.' },
  offer_expired: { status: 409, message: 'Esta oferta não está mais disponível.' },
  offer_taken: { status: 409, message: 'Esta oferta já foi aceita.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave de idempotência já foi usada com outro conteúdo.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type DispatchOfferErrorCode = keyof typeof DISPATCH_OFFER_ERRORS;

/** `apps/api/src/dispatch/location-route.ts` — `POST /v1/driver/locations`. */
export const DISPATCH_LOCATION_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  rate_limited: { status: 429, message: 'Muitas requisições. Aguarde um pouco.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type DispatchLocationErrorCode = keyof typeof DISPATCH_LOCATION_ERRORS;
