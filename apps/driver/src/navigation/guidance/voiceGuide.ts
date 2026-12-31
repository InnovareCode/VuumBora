/**
 * Decide O QUE a voz da navegação fala e QUANDO. Puro: sem áudio, sem React.
 *
 * As frases são gravações fixas (voz escolhida pelo dono em 31/12/2026), por isso a distância falada só sai quando a real
 * está perto de uma que existe gravada: "em 300 metros" dito a 180 m seria pior que o silêncio.
 */
import type { DriverManeuver, DriverRouteLeg } from '@vuumbora/api-client/driver';
import type { GuidanceState } from './guidanceEngine';

const SPOKEN_DISTANCES = [50, 100, 200, 300, 500, 1000] as const;
type SpokenDistance = (typeof SPOKEN_DISTANCES)[number];

export type VoiceClip =
  | `em-${SpokenDistance}`
  | 'vire-direita'
  | 'vire-esquerda'
  | 'mantenha-direita'
  | 'mantenha-esquerda'
  | 'retorno'
  | 'siga'
  | 'rotatoria-1'
  | 'rotatoria-2'
  | 'rotatoria-3'
  | 'rotatoria-4'
  | 'chegou-embarque'
  | 'chegou-destino'
  | 'recalculando';

const DISTANCE_TOLERANCE = 0.3;
/** Acima disto (m/s, cerca de 60 km/h) os avisos saem mais cedo. */
const FAST_MPS = 16;
const STAGES_FAST_M = [1000, 500, 200];
const STAGES_SLOW_M = [300, 100];
/** "Vire agora": 3 segundos antes da curva, nunca a menos de 30 m. */
const NOW_SECONDS = 3;
const NOW_MIN_M = 30;
/** Trecho sem manobra maior que isto começa com "siga em frente", para o silêncio não parecer defeito. */
const LONG_STRETCH_M = 1300;

type VoiceState = Pick<GuidanceState, 'currentStep' | 'nextStep' | 'distanceToManeuverM' | 'offRoute' | 'arrived'>;

export interface VoiceGuide {
  /** Uma chamada por leitura do GPS. Devolve as gravações a tocar em sequência, ou `null` para ficar calada. */
  next(state: VoiceState, speedMps: number): readonly VoiceClip[] | null;
  /** A rota foi refeita: os passos são outros. */
  resetRoute(): void;
}

/** `null` quando não há gravação que diga a verdade sobre a manobra (rotatória sem número de saída, mudar de via reto). */
export function maneuverClip({ type, modifier, exit }: DriverManeuver): VoiceClip | null {
  if (type === 'arrive' || type === 'depart') return null;
  if (type === 'uturn' || modifier === 'uturn') return 'retorno';
  if (type === 'roundabout') return exit === 1 || exit === 2 || exit === 3 || exit === 4 ? `rotatoria-${exit}` : null;
  switch (modifier) {
    case 'right':
    case 'sharp_right':
      return type === 'fork' || type === 'merge' ? 'mantenha-direita' : 'vire-direita';
    case 'left':
    case 'sharp_left':
      return type === 'fork' || type === 'merge' ? 'mantenha-esquerda' : 'vire-esquerda';
    case 'slight_right':
      return 'mantenha-direita';
    case 'slight_left':
      return 'mantenha-esquerda';
    default:
      return null;
  }
}

function distanceClip(distanceM: number): VoiceClip | null {
  const nearest = SPOKEN_DISTANCES.reduce((a, b) => (Math.abs(b - distanceM) / b < Math.abs(a - distanceM) / a ? b : a));
  return Math.abs(nearest - distanceM) / nearest <= DISTANCE_TOLERANCE ? `em-${nearest}` : null;
}

export function createVoiceGuide(leg: DriverRouteLeg): VoiceGuide {
  let stepIndex = -1;
  /** Menor distância já anunciada neste passo; 0 é o "vire agora". */
  let announcedM = Number.POSITIVE_INFINITY;
  let wasOffRoute = false;
  let arrivalSpoken = false;

  return {
    resetRoute() {
      stepIndex = -1;
    },
    next(state, speedMps) {
      if (state.arrived) {
        if (arrivalSpoken) return null;
        arrivalSpoken = true;
        return [leg === 'pickup' ? 'chegou-embarque' : 'chegou-destino'];
      }
      // Fora da rota a próxima manobra não vale mais: só avisa uma vez e espera a rota nova.
      if (state.offRoute) {
        const first = !wasOffRoute;
        wasOffRoute = true;
        return first ? ['recalculando'] : null;
      }
      wasOffRoute = false;
      if (arrivalSpoken) return null;

      const distanceM = state.distanceToManeuverM;
      const enteredStep = state.currentStep.index !== stepIndex;
      if (enteredStep) {
        stepIndex = state.currentStep.index;
        announcedM = Number.POSITIVE_INFINITY;
      }
      const clip = state.nextStep ? maneuverClip(state.nextStep.step.maneuver) : null;

      if (clip !== null) {
        if (distanceM <= Math.max(NOW_MIN_M, NOW_SECONDS * speedMps)) {
          if (announcedM === 0) return null;
          announcedM = 0;
          return [clip];
        }
        const stages = speedMps >= FAST_MPS ? STAGES_FAST_M : STAGES_SLOW_M;
        const stage = stages.filter((m) => distanceM <= m).at(-1);
        if (stage !== undefined && stage < announcedM) {
          const prefix = distanceClip(distanceM);
          if (prefix !== null) {
            announcedM = stage;
            return [prefix, clip];
          }
        }
      }
      return enteredStep && distanceM > LONG_STRETCH_M ? ['siga'] : null;
    },
  };
}
