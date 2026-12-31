/**
 * F2 (`docs/plano-navegacao-no-app.md`): liga a tela (`/corrida`) à rota real do motorista
 * (`DriverTripPort.route`, F1) e ao motor de guiamento (F3, `./guidance/`) — nunca o contrário: esta
 * tela não sabe decodificar polyline nem decidir "saiu da rota" sozinha.
 *
 * **Nunca pede rota a cada leitura de GPS.** Só duas vezes: ao ENTRAR no trecho (`reason: 'initial'`,
 * uma vez por `tripId`+`leg` — pickup e destino são rotas DIFERENTES, nunca a mesma rota reaproveitada)
 * e quando o motor marca `offRoute` (`reason: 'reroute'`), respeitando um intervalo mínimo de 15 s
 * entre pedidos (seção 2 do plano) — uma leitura de GPS a mais só atualiza `remaining` localmente,
 * pelo motor, sem rede nenhuma.
 *
 * **Sem rota, em silêncio.** `null` (`driver_arrived`), `409 trip_state`, `429`/`503` ou qualquer erro:
 * esta função não lança, não alerta — devolve `routeLine: undefined`/`remaining: null` e quem chama
 * (`corrida.tsx`) cai no cálculo em linha reta de sempre (seção 2: "sem rota, a tela continua como
 * hoje"). A rota só existe em memória React: nada vai para AsyncStorage nem disco, e ela é esquecida
 * sozinha quando o trecho muda (`legKey`) — nunca sobrevive de um trecho para o outro.
 */
import { useEffect, useRef, useState } from 'react';
import type { GeoPoint, TripId } from '@vuumbora/domain';
import type { DriverRouteLeg, DriverRouteReason, LocationFix } from '@vuumbora/api-client/driver';
import { getDriverTripPort } from '../ride/driverRideClient';
import { createGuidanceEngine, type GuidanceEngine, type GuidanceState } from './guidance';

/** Seção 2 do plano: nunca menos que isto entre dois pedidos, inclusive o `initial` que falhou (senão ele se repetiria a cada leitura de GPS). */
const MIN_REQUEST_INTERVAL_MS = 15_000;

export interface DriverRouteRemaining {
  readonly distanceRemainingM: number;
  readonly durationRemainingS: number;
}

/**
 * `'loading'`: ainda esperando o 1º `initial` resolver. `'ready'`: existe um motor de guiamento (mesmo que um
 * `reroute` tenha falhado depois — a rota VELHA continua valendo, seção 2 do plano: "sem rede, mantém a rota
 * velha"). `'unavailable'`: o `initial` falhou ou voltou `data: null` e NENHUM motor chegou a existir — é o
 * único caso em que o modo navegação (F4) mostra "sem rota calculada".
 */
export type DriverRouteStatus = 'loading' | 'ready' | 'unavailable';

export interface DriverRouteNavigation {
  /** O que falta do traço, pronto para `RideRouteMap.routeLine` — `undefined` sem rota (fallback de sempre). */
  readonly routeLine: readonly GeoPoint[] | undefined;
  /** `null` sem rota calculada ainda: quem chama usa a distância em linha reta de sempre. */
  readonly remaining: DriverRouteRemaining | null;
  /** Estado COMPLETO do motor na última leitura — F4 (faixa de instrução, câmera no rumo do carro). `null` como `remaining`. */
  readonly guidance: GuidanceState | null;
  readonly routeStatus: DriverRouteStatus;
}

export function useDriverRouteNavigation(tripId: TripId | null, leg: DriverRouteLeg | null, fix: LocationFix | null): DriverRouteNavigation {
  const [routeLine, setRouteLine] = useState<readonly GeoPoint[] | undefined>(undefined);
  const [remaining, setRemaining] = useState<DriverRouteRemaining | null>(null);
  const [guidance, setGuidance] = useState<GuidanceState | null>(null);
  const [routeStatus, setRouteStatus] = useState<DriverRouteStatus>('loading');
  const engineRef = useRef<GuidanceEngine | null>(null);
  const lastRequestAtRef = useRef(0);
  const requestingRef = useRef(false);
  const legKey = tripId !== null && leg !== null ? `${tripId}:${leg}` : null;
  // Valor do render ATUAL, lido depois de um `await` (fora de qualquer closure de efeito) — é o que
  // detecta "o trecho mudou enquanto a resposta vinha" em `requestRoute`, abaixo.
  const legKeyRef = useRef<string | null>(null);
  legKeyRef.current = legKey;

  // Trecho novo (corrida nova, pickup -> destino, ou saiu de uma fase com rota): a rota anterior era
  // de um trecho que já passou — nunca mostrar a rota de pickup com o destino em `in_progress`.
  useEffect(() => {
    engineRef.current = null;
    lastRequestAtRef.current = 0;
    requestingRef.current = false;
    setRouteLine(undefined);
    setRemaining(null);
    setGuidance(null);
    setRouteStatus('loading');
  }, [legKey]);

  useEffect(() => {
    if (legKey === null || tripId === null || fix === null || requestingRef.current) return;
    const now = Date.now();
    const canRequest = now - lastRequestAtRef.current >= MIN_REQUEST_INTERVAL_MS;

    if (!engineRef.current) {
      if (canRequest) void requestRoute(legKey, tripId, fix, 'initial', now);
      return;
    }

    const state = engineRef.current.update(fix, now);
    setGuidance(state);
    setRouteLine(state.ahead);
    setRemaining({ distanceRemainingM: state.distanceRemainingM, durationRemainingS: state.durationRemainingS });

    if (state.offRoute && canRequest) {
      void requestRoute(legKey, tripId, fix, 'reroute', now);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só o trecho e o fix novo decidem rodar; `requestRoute` fecha sobre refs estáveis e não lê closures velhas (recebe tudo por parâmetro).
  }, [legKey, fix]);

  async function requestRoute(key: string, id: TripId, atFix: LocationFix, reason: DriverRouteReason, now: number): Promise<void> {
    requestingRef.current = true;
    lastRequestAtRef.current = now;
    const result = await getDriverTripPort().route(id, {
      position: { lat: atFix.point.latitude, lng: atFix.point.longitude },
      reason,
      ...(atFix.heading !== undefined ? { bearing: atFix.heading } : {}),
    });
    requestingRef.current = false;
    if (legKeyRef.current !== key) return; // o trecho mudou enquanto a resposta vinha (o efeito acima já limpou o estado) — descarta
    if (!result.ok || result.data === null) {
      // `initial` sem motor nenhum ainda: "sem rota calculada" de verdade (F4). Um `reroute` que falha com um motor já
      // rodando NÃO baixa para `unavailable` — a rota velha continua valendo (seção 2 do plano, "mantém a rota velha").
      if (!engineRef.current) setRouteStatus('unavailable');
      return;
    }
    engineRef.current = createGuidanceEngine(result.data);
    const state = engineRef.current.update(atFix, Date.now());
    setRouteStatus('ready');
    setGuidance(state);
    setRouteLine(state.ahead);
    setRemaining({ distanceRemainingM: state.distanceRemainingM, durationRemainingS: state.durationRemainingS });
  }

  return { routeLine, remaining, guidance, routeStatus };
}
