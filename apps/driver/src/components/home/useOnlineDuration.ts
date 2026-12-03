import { useEffect, useRef, useState } from 'react';

const TICK_MS = 1000;

/**
 * Tempo acumulado em que `online` esteve `true` desde que a Home montou (D-17,
 * `docs/padrao-premium-telas.md:637`): substitui a antiga "Taxa de aceitação"
 * fabricada por um FATO real do próprio motorista, sem depender de nenhum endpoint
 * (M11/ganhos não existe, e nunca existiu um para taxa de aceitação). Soma por
 * segmentos — liga/desliga quantas vezes for preciso no dia — mas não persiste
 * entre reaberturas do app: ainda não há onde guardar "hoje" sem servidor. Isso é
 * honesto por desenho: zero até o motorista ficar online pela 1ª vez, nunca um
 * número inventado.
 */
export function useOnlineDurationSeconds(online: boolean): number {
  const [, forceTick] = useState(0);
  const accumulatedMsRef = useRef(0);
  const sinceMsRef = useRef<number | null>(null);

  useEffect(() => {
    if (!online) return undefined;
    sinceMsRef.current = Date.now();
    const timer = setInterval(() => forceTick((n) => n + 1), TICK_MS);
    return () => {
      clearInterval(timer);
      if (sinceMsRef.current !== null) {
        accumulatedMsRef.current += Date.now() - sinceMsRef.current;
        sinceMsRef.current = null;
      }
    };
  }, [online]);

  const liveMs = sinceMsRef.current !== null ? Date.now() - sinceMsRef.current : 0;
  return Math.floor((accumulatedMsRef.current + liveMs) / 1000);
}

/** "0 min", "45 min", "1h 20min" — nunca negativo, nunca com segundos (ficha M05). */
export function formatOnlineDuration(totalSeconds: number): string {
  const minutes = Math.max(0, Math.floor(totalSeconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}min`;
}
