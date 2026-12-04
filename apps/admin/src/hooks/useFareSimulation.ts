import { useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import { errorMessage, type FareSimulationResult, type FareSimulationRoute, type FareTableDraft } from '../api';

type State = { readonly status: 'idle' } | { readonly status: 'loading' } | { readonly status: 'error'; readonly error: string } | { readonly status: 'ready'; readonly data: FareSimulationResult };

/**
 * Simulador (G5): preço ao passageiro e ganho do motorista (20%/25%) para o rascunho ATUAL do
 * formulário — nunca a versão vigente salva. Chama `api.fare.simulate` de novo 300 ms depois da última
 * mudança (rascunho ou rotas), para não disparar uma chamada por tecla digitada; `requestId` descarta
 * resposta velha se uma chamada mais nova já estiver em voo.
 */
export function useFareSimulation(draft: FareTableDraft, routes: readonly FareSimulationRoute[]): State {
  const api = useApi();
  const [state, setState] = useState<State>({ status: 'idle' });
  const requestId = useRef(0);

  useEffect(() => {
    if (routes.length === 0 || draft.categories.length === 0) {
      setState({ status: 'idle' });
      return;
    }
    const id = ++requestId.current;
    const timer = setTimeout(() => {
      setState({ status: 'loading' });
      api.fare.simulate({ versionDraft: draft, routes }).then((result) => {
        if (id !== requestId.current) return;
        setState(result.ok ? { status: 'ready', data: result.data } : { status: 'error', error: errorMessage(result.error) });
      });
    }, 300);
    return () => clearTimeout(timer);
    // `draft`/`routes` são recriados a cada tecla no formulário pai — comparar por JSON evita refazer a
    // simulação (e o debounce) quando o CONTEÚDO não mudou, só a referência do objeto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, JSON.stringify(draft), JSON.stringify(routes)]);

  return state;
}
