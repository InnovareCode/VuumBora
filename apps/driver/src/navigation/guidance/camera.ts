/**
 * Câmera do MODO NAVEGAÇÃO (F4, `docs/plano-navegacao-no-app.md` §3): "inclinação de ~50° com rumo para
 * cima... o zoom varia com a velocidade, de 17 parado a 15 acima de 60 km/h" e "o carro no terço de baixo".
 * Puro: nenhuma função aqui toca `@rnmapbox/maps` nem `@vuumbora/ui` — `RideRouteMap.tsx` é quem aplica
 * estes números na `Camera` de verdade (a forma de `CameraPadding` é a mesma de `FitPadding`, de propósito).
 * Testável com `node:test`.
 */

export interface CameraPadding {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/** Inclinação fixa do modo navegação — "reduzir movimento" não muda o ÂNGULO, só a animação da transição. */
export const NAVIGATION_PITCH_DEG = 50;

const ZOOM_STOPPED = 17;
const ZOOM_FAST = 15;
const KMH_TO_MPS = 1000 / 3600;
const FAST_SPEED_MPS = 60 * KMH_TO_MPS; // ~16,67 m/s — "acima de 60 km/h" já é o zoom mínimo.

/** 17 parado, 15 a partir de 60 km/h, interpolado linear entre os dois — `speedMps` ausente conta como parado. */
export function navigationZoom(speedMps: number | undefined): number {
  const speed = Math.max(0, speedMps ?? 0);
  const t = Math.min(1, speed / FAST_SPEED_MPS);
  return ZOOM_STOPPED - t * (ZOOM_STOPPED - ZOOM_FAST);
}

/** Fração da altura do mapa acima/abaixo do ponto da câmera — grande em cima (mais via à frente), pequena embaixo. */
const TOP_RATIO = 0.62;
const BOTTOM_RATIO = 0.1;

/** Empurra o carro para o terço de baixo da tela: folga de cima bem maior que a de baixo (`MapFrame`/`Camera.padding` do `@rnmapbox/maps` centra o ponto na área que SOBRA das folgas). */
export function navigationCameraPadding(size: { readonly width: number; readonly height: number }): CameraPadding {
  return {
    top: Math.max(0, Math.round(size.height * TOP_RATIO)),
    bottom: Math.max(0, Math.round(size.height * BOTTOM_RATIO)),
    left: 0,
    right: 0,
  };
}
