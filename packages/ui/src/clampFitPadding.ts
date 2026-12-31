export interface FitPadding {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/**
 * Menor área livre em que os pontos ainda são enquadrados. Era 40 — só o bastante pra NÃO estourar
 * (`NaN`/"Invalid LngLat"), mas com um painel bem alto (P09, DriverInfoCard + barra de trajeto, a
 * 320×568) a folga sobrevivia a essa conta sem ativar o clamp e ainda assim sobrava só uns 44px de
 * área livre — zoom/centro saíam tecnicamente válidos, mas os 3 ícones (origem, carro, destino)
 * caíam amontoados num canto, ilegíveis (achado do dono em zoom, 31/12/2026). 120: uma faixa que
 * ainda dá pra separar os pontos de verdade, não só evitar a exceção.
 */
const MIN_FREE = 120;

function clampPair(start: number, end: number, size: number): readonly [number, number] {
  const max = Math.max(size - MIN_FREE, 0);
  const total = start + end;
  if (total <= max) return [start, end];
  const scale = max / total;
  return [start * scale, end * scale];
}

/**
 * Limita a folga do enquadramento ao tamanho real do mapa. Com zoom ou letra de 200% o painel toma quase a tela toda e a
 * soma das folgas passava da altura do mapa: o mapbox-gl calculava um centro `NaN` e lançava `Invalid LngLat object`.
 * Encolhe os dois lados na mesma proporção, para o conteúdo seguir na faixa livre. Tamanho ainda não medido (0): devolve igual.
 */
export function clampFitPadding(padding: FitPadding, size: { readonly width: number; readonly height: number }): FitPadding {
  if (size.width <= 0 || size.height <= 0) return padding;
  const [top, bottom] = clampPair(padding.top, padding.bottom, size.height);
  const [left, right] = clampPair(padding.left, padding.right, size.width);
  return { top, bottom, left, right };
}
