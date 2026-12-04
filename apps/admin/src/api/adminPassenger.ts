import type { Result } from './result';
import { createHttpRequester } from './client';
import { ADMIN_PASSENGER_FIELD_BY_CODE, type BlockPassengerInput, type PassengerBlock, type PassengerUnblock } from './adminPassengerTypes';
import { parsePassengerBlockResponse, parsePassengerUnblockResponse, type Parsed } from './adminPassengerResponses';

/**
 * Bloqueio/desbloqueio de CONTA de passageiro (A-BLOQ) — `apps/api/src/routes/admin-passenger-route.ts`.
 * Papel `dono`/`operacao` (403 para os demais, antes de qualquer outra checagem). SEM step-up.
 */
export interface AdminPassengerPort {
  /**
   * `404 not_found` · `403 own_registration` (o admin é o próprio passageiro) · `400 validation_failed`
   * (`fields.reason`). Já bloqueado devolve o bloqueio ORIGINAL, sem gravar de novo.
   */
  block(passengerId: string, input: BlockPassengerInput, idempotencyKey: string): Promise<Result<PassengerBlock>>;
  /** `404 not_found` · `403 own_registration` · `409 passenger_not_blocked`. Já desbloqueado devolve a reversão ORIGINAL. */
  unblock(passengerId: string, idempotencyKey: string): Promise<Result<PassengerUnblock>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta do bloqueio de passageiro incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpAdminPassengerAdapter(baseUrl: string): AdminPassengerPort {
  const request = createHttpRequester(baseUrl);
  const fieldByCode = ADMIN_PASSENGER_FIELD_BY_CODE;

  return {
    async block(passengerId, input, idempotencyKey) {
      const result = await request<unknown>({
        path: `/v1/admin/passengers/${encodeURIComponent(passengerId)}/block`,
        method: 'POST',
        body: { reason: input.reason },
        idempotencyKey,
        fieldByCode,
      });
      return finish(result, parsePassengerBlockResponse);
    },
    async unblock(passengerId, idempotencyKey) {
      const result = await request<unknown>({
        path: `/v1/admin/passengers/${encodeURIComponent(passengerId)}/unblock`,
        method: 'POST',
        idempotencyKey,
        fieldByCode,
      });
      return finish(result, parsePassengerUnblockResponse);
    },
  };
}
