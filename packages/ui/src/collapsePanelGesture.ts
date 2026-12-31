/**
 * Matemática pura por trás da alça recolhível do `MapFrame` (ficha do dono, 30/12/2026) — separada
 * para ser testável sem montar RN/PanResponder, mesmo padrão de `clampFitPadding.ts`/`fitCamera.ts`.
 */

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Progresso (0 = expandido, 1 = recolhido) durante o arrasto: segue o dedo a partir de onde o
 * progresso estava quando o gesto começou (`startProgress`) — nunca do zero, senão interromper um
 * arrasto a meio caminho e pegar de novo faria o painel pular.
 */
export function dragProgress(startProgress: number, deltaY: number, travelDistance: number): number {
  const distance = Math.max(travelDistance, 1);
  return clamp(startProgress + deltaY / distance, 0, 1);
}

export interface ReleaseDecisionInput {
  /** Houve movimento de verdade (acima do limiar de toque) — senão foi um TOQUE, não um arrasto. */
  readonly dragMoved: boolean;
  /** Progresso no momento do solte (0..1). */
  readonly progress: number;
  /** Velocidade vertical do gesto (px/ms) no solte — positiva descendo. */
  readonly velocityY: number;
  /** Estado atual (antes desta decisão) — só importa quando foi TOQUE (alterna). */
  readonly currentlyCollapsed: boolean;
  /** Acima deste módulo de velocidade, a direção do arrasto decide mesmo sem cruzar a metade. */
  readonly flingVelocity: number;
}

/** Decide se o painel deve ficar recolhido depois de um toque OU de um solte de arrasto. */
export function nextCollapsedAfterRelease(input: ReleaseDecisionInput): boolean {
  if (!input.dragMoved) return !input.currentlyCollapsed;
  if (input.velocityY > input.flingVelocity) return true;
  if (input.velocityY < -input.flingVelocity) return false;
  return input.progress > 0.5;
}
