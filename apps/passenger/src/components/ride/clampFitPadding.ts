export interface FitPadding {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/** Menor área livre em que os pontos ainda são enquadrados. */
const MIN_FREE = 40;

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
