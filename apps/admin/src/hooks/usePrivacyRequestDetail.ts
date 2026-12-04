import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type ApiError, type PrivacyRequestDetail } from '../api';

export interface PrivacyRequestDetailState {
  readonly data: PrivacyRequestDetail | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly errorKind: ApiError['kind'] | null;
}

const INITIAL_STATE: PrivacyRequestDetailState = { data: null, loading: true, error: null, errorKind: null };
const FORBIDDEN_STATE: PrivacyRequestDetailState = { data: null, loading: false, error: errorMessage({ kind: 'forbidden' }), errorKind: 'forbidden' };

/**
 * Detalhe de UM pedido da fila LGPD + a trilha completa (§B4). Cada chamada ao servidor é uma
 * visualização auditada (`privacy_request.viewed`) — por isso este hook nunca pré-carrega, só busca
 * quando a tela de detalhe de fato monta.
 */
export function usePrivacyRequestDetail(requestId: string) {
  const api = useApi();
  const [state, setState] = useState<PrivacyRequestDetailState>(INITIAL_STATE);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setState(INITIAL_STATE);
    const result = await api.privacy.request(requestId);
    if (id !== seq.current) return;
    if (!result.ok) {
      setState({ data: null, loading: false, error: errorMessage(result.error), errorKind: result.error.kind });
      return;
    }
    setState({ data: result.data, loading: false, error: null, errorKind: null });
  }, [api, requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Vincular sujeito e confirmar identidade já devolvem o `PrivacyRequestDetail` ATUALIZADO — aplicar
   * direto evita uma segunda chamada a `request()` só para reler o que a própria mutação já trouxe (e
   * essa segunda chamada contaria como uma visualização auditada extra, sem motivo).
   */
  const applyUpdate = useCallback((next: PrivacyRequestDetail) => {
    setState({ data: next, loading: false, error: null, errorKind: null });
  }, []);

  /** Vincular/confirmar devolveu 403 (ex.: a sessão perdeu o papel no meio da visita) — some sem outra chamada. */
  const revokeAccess = useCallback(() => {
    seq.current += 1;
    setState(FORBIDDEN_STATE);
  }, []);

  return { ...state, reload: load, applyUpdate, revokeAccess };
}
