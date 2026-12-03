import type { Result } from './result';
import { createHttpRequester } from './client';
import { ADMIN_TRIP_FIELD_BY_CODE, type AdminCancelTripInput, type AdminCancelTripResult, type AdminTripDetail, type AdminTripSummary } from './adminTripTypes';
import { parseAdminCancelTripResponse, parseAdminTripDetailResponse, parseAdminTripListResponse, type Parsed } from './adminTripResponses';

/**
 * Operação ao vivo da corrida (C15) — `GET /v1/admin/trips`, `GET /v1/admin/trips/:id`,
 * `POST /v1/admin/trips/:id/cancel` (`apps/api/src/trips/admin-route.ts`). Papel `dono`/`operacao`
 * (403 para os demais, antes de qualquer outra checagem).
 */
export interface AdminTripPort {
  /** Mais recente primeiro. Sem paginação (lista operacional, teto fixo no servidor). */
  activeTrips(): Promise<Result<readonly AdminTripSummary[]>>;
  /** `404 not_found`. */
  trip(tripId: string): Promise<Result<AdminTripDetail>>;
  /**
   * `404 not_found` · `409 conflict` (`reason: 'invalid_transition'`, corrida já terminal) ·
   * `400 validation_failed` (`fields.reason`).
   */
  cancel(tripId: string, input: AdminCancelTripInput, idempotencyKey: string): Promise<Result<AdminCancelTripResult>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta da operação de corrida incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpAdminTripAdapter(baseUrl: string): AdminTripPort {
  const request = createHttpRequester(baseUrl);
  const fieldByCode = ADMIN_TRIP_FIELD_BY_CODE;

  return {
    async activeTrips() {
      const result = await request<unknown>({ path: '/v1/admin/trips?status=active', fieldByCode });
      return finish(result, parseAdminTripListResponse);
    },
    async trip(tripId) {
      const result = await request<unknown>({ path: `/v1/admin/trips/${encodeURIComponent(tripId)}`, fieldByCode });
      return finish(result, parseAdminTripDetailResponse);
    },
    async cancel(tripId, input, idempotencyKey) {
      const result = await request<unknown>({
        path: `/v1/admin/trips/${encodeURIComponent(tripId)}/cancel`,
        method: 'POST',
        body: { reason: input.reason },
        idempotencyKey,
        fieldByCode,
      });
      return finish(result, parseAdminCancelTripResponse);
    },
  };
}
