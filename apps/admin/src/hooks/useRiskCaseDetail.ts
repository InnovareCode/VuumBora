import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type ApiError, type RiskCaseDetail } from '../api';

export interface RiskCaseDetailState {
  readonly data: RiskCaseDetail | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly errorKind: ApiError['kind'] | null;
}

const INITIAL_STATE: RiskCaseDetailState = { data: null, loading: true, error: null, errorKind: null };
const FORBIDDEN_STATE: RiskCaseDetailState = { data: null, loading: false, error: errorMessage({ kind: 'forbidden' }), errorKind: 'forbidden' };

/**
 * Detalhe de UM caso do antifraude (§A6). Cada chamada ao servidor é uma visualização auditada
 * (`risk_case.viewed`) — por isso este hook nunca pré-carrega, só busca quando a tela de detalhe de
 * fato monta. `reload` depois de resolver traz a versão nova (concorrência otimista).
 */
export function useRiskCaseDetail(caseId: string) {
  const api = useApi();
  const [state, setState] = useState<RiskCaseDetailState>(INITIAL_STATE);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setState(INITIAL_STATE);
    const result = await api.risk.caseDetail(caseId);
    if (id !== seq.current) return;
    if (!result.ok) {
      setState({ data: null, loading: false, error: errorMessage(result.error), errorKind: result.error.kind });
      return;
    }
    setState({ data: result.data, loading: false, error: null, errorKind: null });
  }, [api, caseId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Resolver devolveu 403 (ex.: a sessão perdeu o papel no meio da visita) — a tela some com o conteúdo sem outra chamada. */
  const revokeAccess = useCallback(() => {
    seq.current += 1;
    setState(FORBIDDEN_STATE);
  }, []);

  return { ...state, reload: load, revokeAccess };
}
