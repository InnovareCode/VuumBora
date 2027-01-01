import type { Result } from './result';
import { createHttpRequester } from './client';
import { localViewUrlExpiry } from './documentReview';
import type { IdentityCheckDecisionResult, IdentityCheckListPage, IdentityCheckViewResult, IdentityDecision } from './identityCheckTypes';
import { parseIdentityCheckDecisionResponse, parseIdentityCheckListResponse, parseIdentityCheckViewResponse, type Parsed } from './identityCheckResponses';

/**
 * Conferência de selfie do motorista (`docs/contrato-foto-motorista.md`, "Painel") — rotas
 * `/v1/admin/identity-checks*`, sessão de admin com CSRF. Papel `dono`/`revisor_documentos`
 * (`IDENTITY_CHECK_ROLES`); `403 forbidden` para os demais, antes de qualquer outra checagem.
 */
export interface IdentityCheckPort {
  /** `400 invalid_body`. Sem paginação — a fila é curta por natureza. */
  list(): Promise<Result<IdentityCheckListPage>>;
  /**
   * `404 not_found`. CADA chamada é uma visualização auditada, igual ao documento (N5): só no clique de
   * quem vai olhar. A URL devolvida não vai para cache, log nem estado persistido.
   */
  view(checkId: string): Promise<Result<IdentityCheckViewResult>>;
  /** `404` · `409 invalid_transition` (já decidida com outra resposta) · `403 own_registration`. */
  decide(checkId: string, decision: IdentityDecision, idempotencyKey: string): Promise<Result<IdentityCheckDecisionResult>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta da conferência de selfies incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpIdentityCheckAdapter(baseUrl: string): IdentityCheckPort {
  const request = createHttpRequester(baseUrl);

  return {
    async list() {
      const result = await request<unknown>({ path: '/v1/admin/identity-checks' });
      return finish(result, parseIdentityCheckListResponse);
    },
    async view(checkId) {
      // POST (não GET): grava trilha no servidor, igual ao `view-url` de documento — mesma conta de
      // relógio local (`localViewUrlExpiry`) para o link não "vencer" na chegada por um relógio adiantado.
      const arrival: { receivedAtMs: number; serverDate: string | null } = { receivedAtMs: 0, serverDate: null };
      const result = await request<unknown>({
        path: `/v1/admin/identity-checks/${encodeURIComponent(checkId)}/view`,
        method: 'POST',
        onResponse: (response) => {
          arrival.receivedAtMs = Date.now();
          arrival.serverDate = response.headers.get('Date');
        },
      });
      const parsed = finish(result, parseIdentityCheckViewResponse);
      if (!parsed.ok) return parsed;
      const expiresAt = localViewUrlExpiry(parsed.data.expiresAt, arrival.receivedAtMs || Date.now(), arrival.serverDate);
      return { ...parsed, data: { ...parsed.data, expiresAt } };
    },
    async decide(checkId, decision, idempotencyKey) {
      const result = await request<unknown>({
        path: `/v1/admin/identity-checks/${encodeURIComponent(checkId)}/decide`,
        method: 'POST',
        body: { decision },
        idempotencyKey,
      });
      return finish(result, parseIdentityCheckDecisionResponse);
    },
  };
}
