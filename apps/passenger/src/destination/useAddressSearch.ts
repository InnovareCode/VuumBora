import { useEffect, useRef, useState } from 'react';
import type { ApiError } from '@vuumbora/api-client';
import type { GeoSearchResult } from '@vuumbora/api-client/passenger';
import { geoPort } from '../geo/geoClient';

export type AddressSearchStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error' | 'offline';

export interface AddressSearchState {
  readonly status: AddressSearchStatus;
  readonly results: readonly GeoSearchResult[];
  /** Só em `error`. */
  readonly error?: ApiError | undefined;
  /** O dado veio do adaptador `mock` (a tela mostra o selo "endereços de exemplo"). */
  readonly fromMock: boolean;
}

/**
 * Teto do texto da busca: o servidor recusa acima de 100 caracteres com `400 invalid_body`, e repetir não resolve (achado da
 * Íris na G6: "Tentar de novo" repetia o 400 para sempre). O campo da P04 usa este `maxLength`, e a busca corta aqui também.
 */
export const SEARCH_MAX_LENGTH = 100;

/** Ficha P04 §5: a busca só sai 300 ms depois de a digitação parar. */
const DEBOUNCE_MS = 300;
/** Mesmo teto do servidor (`GET /v1/geo/search`, até 8 resultados). */
const MAX_RESULTS = 8;

const IDLE: AddressSearchState = { status: 'idle', results: [], fromMock: false };

/**
 * Busca de endereço PELO SERVIDOR (N6), em UMA chamada (`kind: 'any'`): o servidor junta pontos próprios, endereços e
 * lugares, já ordenados e sem repetição, e a busca conta uma vez só no limite por conta.
 */
export function useAddressSearch(query: string, options: { readonly enabled: boolean; readonly online: boolean; readonly nearLat?: number; readonly nearLng?: number }): AddressSearchState & { retry(): void } {
  const [state, setState] = useState<AddressSearchState>(IDLE);
  const [attempt, setAttempt] = useState(0);
  const { enabled, online, nearLat, nearLng } = options;
  // A posição só desempata a ordem: chegar (ou mudar) a posição NÃO refaz a busca — senão a busca recomeça, com o
  // debounce, toda vez que a localização responde depois de a tela abrir. Lida na hora da chamada.
  const nearRef = useRef<{ readonly lat: number; readonly lng: number } | undefined>(undefined);
  nearRef.current = nearLat !== undefined && nearLng !== undefined ? { lat: nearLat, lng: nearLng } : undefined;
  // O debounce é para a DIGITAÇÃO: um texto que já chega preenchido (ao abrir a tela) busca na hora.
  const firstRun = useRef(true);

  useEffect(() => {
    const isFirstRun = firstRun.current;
    firstRun.current = false;
    const trimmed = query.trim().slice(0, SEARCH_MAX_LENGTH).trim();
    if (!enabled || !trimmed) {
      setState(IDLE);
      return;
    }
    let cancelled = false;
    const delay = isFirstRun ? 0 : DEBOUNCE_MS;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      if (!online) {
        setState({ status: 'offline', results: [], fromMock: false });
        return;
      }
      setState({ status: 'loading', results: [], fromMock: false });
      const near = nearRef.current ? { near: nearRef.current } : {};
      const result = await geoPort.search({ q: trimmed, kind: 'any', ...near });
      if (cancelled) return;
      if (!result.ok) {
        setState({ status: 'error', results: [], error: result.error, fromMock: false });
        return;
      }
      const results = result.data.results.slice(0, MAX_RESULTS);
      setState({ status: results.length > 0 ? 'ready' : 'empty', results, fromMock: result.origin === 'mock' });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, enabled, online, attempt]);

  return { ...state, retry: () => setAttempt((value) => value + 1) };
}
