import { useEffect, useState } from 'react';

interface Baseline {
  readonly key: string;
  readonly distanceM: number;
}

/**
 * "Trajeto em uma linha" (docs/visual-seis-regras.md): a fração 0..1 andada do trecho, SÓ quando há
 * posição real — nunca inventada. A fonte de verdade é a distância que falta (`distanceRemainingM`,
 * de `useDriverRouteNavigation`/equivalente do passageiro): a 1ª leitura de cada trecho (`resetKey`,
 * ex. `${tripId}:${leg}`) vira a "distância total" e o progresso é `1 - atual/total`. Troca de
 * `resetKey` (trecho novo: pickup → destino) zera a base — nunca compara a distância de um trecho
 * com a base do outro.
 *
 * `distanceRemainingM: null` (sem rota calculada, offline) ou `resetKey: null` (fora do trecho) →
 * devolve `null`: quem desenha a barra a deixa parada e sem carrinho, como a regra pede.
 */
export function useRouteProgress(distanceRemainingM: number | null, resetKey: string | null): number | null {
  const [baseline, setBaseline] = useState<Baseline | null>(null);

  useEffect(() => {
    if (resetKey === null) {
      setBaseline(null);
      return;
    }
    setBaseline((prev) => {
      if (prev !== null && prev.key === resetKey) return prev;
      return distanceRemainingM !== null ? { key: resetKey, distanceM: distanceRemainingM } : null;
    });
  }, [resetKey, distanceRemainingM]);

  if (resetKey === null || distanceRemainingM === null || baseline === null || baseline.key !== resetKey) return null;
  if (baseline.distanceM <= 0) return 1;
  return Math.min(1, Math.max(0, 1 - distanceRemainingM / baseline.distanceM));
}
