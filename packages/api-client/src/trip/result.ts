/**
 * Construtores de `Result`/`ApiError` das portas de corrida (B6 da conferência da Nova:
 * `docs/contratos/conferencia-f08-nova.md`). `ApiErrorKind` (`packages/api-client/src/index.ts`)
 * continua com `reason: string` — não é tocado aqui, porque `identity` e `waitlist` já dependem
 * dele com valores arbitrários do servidor (mudar o tipo ali quebraria os dois). A segurança de
 * tipo mora NESTE arquivo: cada operação tem seu próprio construtor, com uma união FECHADA de
 * `reason` — passar um valor fora da união não compila. É o mecanismo pedido no achado B6.
 *
 * **R8 (texto, reconferência da Nova):** o adaptador `http` (quando existir) transforma qualquer
 * `reason` que o servidor mande FORA destas uniões em `kind: 'unknown'` — nunca repassa um valor
 * não documentado aqui para a tela como se fosse um dos reconhecidos.
 */
import type { ApiError, Result } from '../index';

export function succeed<T>(data: T, origin: 'mock' | 'real' = 'mock'): Result<T> {
  return { ok: true, data, origin };
}

export function failWith(error: ApiError): { readonly ok: false; readonly error: ApiError } {
  return { ok: false, error };
}

export const notFound = (): ApiError => ({ kind: 'not_found' });

export const validation = (fields: Readonly<Record<string, string>>): ApiError => ({ kind: 'validation', fields });

/** `POST /v1/quotes`. */
export type QuoteConflictReason = 'outside_service_area';
export const quoteConflict = (reason: QuoteConflictReason): ApiError => ({ kind: 'conflict', reason });

/** `POST /v1/trips`. */
export type RequestConflictReason =
  | 'quote_expired'
  | 'category_unavailable'
  | 'active_trip_exists'
  | 'payment_pending'
  | 'idempotency_key_reused';
export const requestConflict = (reason: RequestConflictReason): ApiError => ({ kind: 'conflict', reason });

/**
 * `POST /v1/trips`, N17 (`docs/plano-m5.md`): fora da homologação (`ALLOW_UNBILLED_TRIPS=false`),
 * a corrida sem cobrança do M5 simplesmente não existe ainda — `503`, não `409` (não é um conflito
 * desta requisição, é o serviço inteiro indisponível até o M6). `retryable: true` porque o mesmo
 * pedido pode valer depois (ex.: ambiente trocou de homologação para produção é raro, mas o inverso
 * — um teste rodando sem a flag ligada por engano — é o caso real).
 */
export const tripsNotAvailable = (): ApiError => ({ kind: 'unavailable', retryable: true, code: 'trips_not_available' });

/** `POST /v1/trips/:id/cancel` e `POST /v1/driver/trips/:id/cancel`. */
export type CancelConflictReason = 'invalid_transition' | 'idempotency_key_reused';
export const cancelConflict = (reason: CancelConflictReason): ApiError => ({ kind: 'conflict', reason });

/** `POST /v1/driver/offers/:id/accept`. */
export type AcceptConflictReason = 'offer_taken' | 'offer_expired' | 'idempotency_key_reused';
export const acceptConflict = (reason: AcceptConflictReason): ApiError => ({ kind: 'conflict', reason });

/**
 * `PUT /v1/driver/availability` (§3 do `docs/plano-m3-m4.md`, fatia K0): `document_expired` substituiu
 * o antigo `not_eligible`. Leva também o `code` (= `reason`), como o adaptador `http` entrega um 409.
 */
export type AvailabilityConflictReason =
  | 'driver_not_approved'
  | 'document_expired'
  | 'offer_pending'
  | 'cancel_pause'
  | 'photo_required'
  | 'photo_under_review'
  | 'selfie_required';
export const availabilityConflict = (reason: AvailabilityConflictReason): ApiError => ({ kind: 'conflict', reason, code: reason });

/** `POST /v1/driver/trips/:id/{arrived,start,complete}` (C1). */
export type DriverActionConflictReason = 'invalid_transition' | 'too_far_from_pickup' | 'idempotency_key_reused';
export const driverActionConflict = (reason: DriverActionConflictReason): ApiError => ({ kind: 'conflict', reason });

/** `PUT /v1/favorite-driver` (M5 §9): nunca houve corrida CONCLUÍDA com este motorista. */
export type FavoriteConflictReason = 'no_completed_trip_with_driver';
export const favoriteConflict = (reason: FavoriteConflictReason): ApiError => ({ kind: 'conflict', reason });

/**
 * `POST /v1/trips/:id/rating` (M5 §9): `not_completed` (a corrida existe mas não terminou em
 * `completed` — ativa, cancelada ou falha), `already_rated` (uma vez só) ou `rating_window_closed`
 * (passou de `RATING_WINDOW_DAYS`, `@vuumbora/domain`).
 */
export type RateConflictReason = 'not_completed' | 'already_rated' | 'rating_window_closed' | 'idempotency_key_reused';
export const rateConflict = (reason: RateConflictReason): ApiError => ({ kind: 'conflict', reason });

/**
 * `GET /v1/trips/:id/receipt` (M5 §9): a corrida é do passageiro, mas ainda não chegou a uma fase
 * TERMINAL (`completed`, `cancelled` ou `failed`) — ainda não há comprovante dela. Mesmo nome
 * `not_completed` do `RateConflictReason`, mas o sentido NÃO é igual: aqui qualquer fase terminal
 * já libera o comprovante (uma corrida cancelada também tem comprovante); em `rate()`, só
 * `completed` basta (só se avalia quem concluiu a corrida).
 */
export type ReceiptConflictReason = 'not_completed';
export const receiptConflict = (reason: ReceiptConflictReason): ApiError => ({ kind: 'conflict', reason });

/** `POST /v1/trips/:id/sos` e `POST /v1/driver/trips/:id/sos` (M5 §8). */
export type SafetyConflictReason = 'idempotency_key_reused';
export const safetyConflict = (reason: SafetyConflictReason): ApiError => ({ kind: 'conflict', reason });

/** `POST /v1/trips/:id/share` (M5 §9/C12). */
export type ShareConflictReason = 'idempotency_key_reused';
export const shareConflict = (reason: ShareConflictReason): ApiError => ({ kind: 'conflict', reason });

/**
 * `POST /v1/trips/:id/driver-mismatch` (0065, `docs/contrato-foto-motorista.md`): `invalid_transition`
 * é sem motorista atribuído OU corrida já encerrada (o servidor junta as duas checagens num só
 * código — `apps/api/src/trips/relation-service.ts::raiseSafetyAlert`).
 */
export type DriverMismatchConflictReason = 'invalid_transition' | 'idempotency_key_reused';
export const driverMismatchConflict = (reason: DriverMismatchConflictReason): ApiError => ({ kind: 'conflict', reason });
