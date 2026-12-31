import type { DriverManeuver } from '@vuumbora/api-client/driver';
import type { GuidanceState } from './guidanceEngine';

/** Mostra a manobra seguinte quando a próxima já vem a menos disto (`docs/plano-navegacao-no-app.md` §3). */
const FOLLOWING_THRESHOLD_M = 150;

export interface Instruction {
  readonly maneuver: DriverManeuver;
  readonly bannerPrimary: string;
}

/** Qual ponto da corrida a navegação atual segue — usado só para escolher a frase de "ainda não chegou". */
export type DriverRouteLeg = 'pickup' | 'destination';

/**
 * O banner da manobra "chegada" (`arrive`) já vem da Mapbox no passado ("Você chegou...") assim que ela
 * vira a manobra atual — bem antes do motorista chegar de verdade, com a distância ainda grande
 * (achado da conferência, 31/12/2026: "'Você chegou' a 170 m se contradiz"). `arrived` é o raio de
 * chegada calculado pelo motor (`GuidanceState.arrived`, `guidanceEngine.ts`) — aqui só troca o TEXTO
 * exibido enquanto ele ainda é `false`; não mexe no motor nem na voz (`voiceGuide.ts` continua livre
 * pra falar o que quiser na própria regra dela).
 */
export function arrivalAwareBannerPrimary(maneuver: DriverManeuver, bannerPrimary: string, arrived: boolean, leg: DriverRouteLeg | null): string {
  if (maneuver.type !== 'arrive' || arrived) return bannerPrimary;
  return leg === 'pickup' ? 'Siga até o embarque' : 'Siga até o destino';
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
