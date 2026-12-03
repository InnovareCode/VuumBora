import type { Result } from './result';
import { createHttpRequester } from './client';
import type { SafetyAlertListInput, SafetyAlertListPage } from './safetyAlertTypes';
import { parseSafetyAlertListResponse, type Parsed } from './safetyAlertResponses';

/**
 * Quadro `ops.sos` (§8/C15) — `GET /v1/admin/safety-alerts?cursor&limit`
 * (`apps/api/src/trips/admin-route.ts`). Papel `dono`/`operacao` (403 para os demais, antes de
 * qualquer outra checagem — mesma régua de `AdminTripPort`).
 */
export interface SafetyAlertPort {
  /** `400 invalid_body`/`validation_failed` (cursor inválido). Mais recente primeiro. */
  list(input?: SafetyAlertListInput): Promise<Result<SafetyAlertListPage>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta dos alertas de SOS incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpSafetyAlertAdapter(baseUrl: string): SafetyAlertPort {
  const request = createHttpRequester(baseUrl);

  return {
    async list(input = {}) {
      const query = new URLSearchParams();
      if (input.cursor) query.set('cursor', input.cursor);
      if (input.limit !== undefined) query.set('limit', String(input.limit));
      const qs = query.toString();
      const result = await request<unknown>({ path: `/v1/admin/safety-alerts${qs ? `?${qs}` : ''}` });
      return finish(result, parseSafetyAlertListResponse);
    },
  };
}
