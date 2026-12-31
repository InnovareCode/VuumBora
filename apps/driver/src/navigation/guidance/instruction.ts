import type { DriverManeuver } from '@vuumbora/api-client/driver';
import type { GuidanceState } from './guidanceEngine';

/** Mostra a manobra seguinte quando a próxima já vem a menos disto (`docs/plano-navegacao-no-app.md` §3). */
const FOLLOWING_THRESHOLD_M = 150;

export interface Instruction {
  readonly maneuver: DriverManeuver;
  readonly bannerPrimary: string;
}

/**
 * O que a faixa mostra. No Mapbox a manobra de um passo acontece no INÍCIO dele, e o `banner` já anuncia a do FIM: por isso
 * a seta vem do passo seguinte e o texto do atual. Tirar os dois do mesmo passo mostrava a curva que já passou.
 */
export function instructionsOf(guidance: Pick<GuidanceState, 'currentStep' | 'nextStep' | 'followingStep' | 'distanceToManeuverM'>): {
  readonly current: Instruction;
  readonly following: Instruction | null;
} {
  const { currentStep, nextStep, followingStep, distanceToManeuverM } = guidance;
  return {
    current: { maneuver: (nextStep ?? currentStep).step.maneuver, bannerPrimary: currentStep.step.banner.primary },
    following:
      nextStep && followingStep && distanceToManeuverM <= FOLLOWING_THRESHOLD_M
        ? { maneuver: followingStep.step.maneuver, bannerPrimary: nextStep.step.banner.primary }
        : null,
  };
}
