/**
 * Motor de guiamento (F3, `docs/plano-navegacao-no-app.md` seção 4) — TypeScript puro: sem React,
 * sem rede, sem Mapbox. Entra: a rota (`DriverRoute`, decodificada uma vez por `buildRouteGeometry`)
 * e, a cada leitura de GPS, um `LocationFix` + o relógio (`now`, passado por parâmetro — o motor
 * NUNCA chama `Date.now()`, para ser determinístico em teste). Sai: posição projetada, rumo, passo
 * atual/seguinte, distância até a manobra, tempo/distância restantes, a fala a dizer agora (cada
 * fala no máximo uma vez) e as flags "saiu da rota" e "chegou".
 *
 * **Custo constante por leitura:** a projeção busca só numa JANELA de segmentos em torno do último
 * índice conhecido (`SEARCH_BACK`/`SEARCH_FORWARD`, fixos) — nunca percorre o polyline inteiro. Isso
 * também é o que impede a projeção de pular para um trecho distante quando a rota passa perto de si
 * mesma (rotatória, retorno, rota que cruza a si mesma): o candidato só é comparado contra o que está
 * perto no ÍNDICE da rota, não perto no espaço.
 */
import type { GeoPoint } from '@vuumbora/domain';
import type { DriverRoute, DriverRouteStep, LocationFix } from '@vuumbora/api-client/driver';
import { bearingDeg, distanceM, projectOnSegment } from './geometry';
import { buildRouteGeometry, type RouteGeometry } from './routeGeometry';

/** Segmentos olhados para trás/para a frente do último índice conhecido, a cada leitura. */
const SEARCH_BACK = 6;
const SEARCH_FORWARD = 40;

/** Regra de "saiu da rota" da seção 2 do plano. */
const OFF_ROUTE_MIN_DISTANCE_M = 40;
const OFF_ROUTE_ACCURACY_FACTOR = 2;
const OFF_ROUTE_MIN_READINGS = 3;
const OFF_ROUTE_MIN_MS = 8_000;
const OFF_ROUTE_MIN_SPEED_MPS = 2;

/** Raio de chegada da seção 2 do plano. */
const ARRIVAL_RADIUS_M = 30;

export interface GuidanceStepView {
  readonly index: number;
  readonly step: DriverRouteStep;
}

export interface GuidanceSpeech {
  readonly stepIndex: number;
  readonly text: string;
}

export interface GuidanceState {
  /** Posição do motorista projetada sobre a linha da rota. */
  readonly projected: GeoPoint;
  /** O que falta da linha, do carro ao fim: o traço encurta conforme ele anda. */
  readonly ahead: readonly GeoPoint[];
  /** Distância do fix bruto até a rota (antes de projetar) — é o que decide "saiu da rota". */
  readonly distanceFromRouteM: number;
  /** Rumo (graus, 0–359) do trecho da rota no ponto projetado — não é o rumo bruto do GPS. */
  readonly bearingDeg: number;
  readonly currentStep: GuidanceStepView;
  readonly nextStep: GuidanceStepView | null;
  /** O passo depois do próximo: a manobra que o "Depois, …" da faixa anuncia. */
  readonly followingStep: GuidanceStepView | null;
  /** Distância (m) até o fim do passo atual, isto é, até a próxima manobra. */
  readonly distanceToManeuverM: number;
  readonly distanceRemainingM: number;
  readonly durationRemainingS: number;
  /** A fala a dizer AGORA, ou `null`. Cada entrada de `voice` só sai daqui uma vez, para sempre. */
  readonly speak: GuidanceSpeech | null;
  readonly offRoute: boolean;
  readonly arrived: boolean;
}

export interface GuidanceEngine {
  update(fix: LocationFix, now: number): GuidanceState;
}

interface Best {
  readonly segmentIndex: number;
  readonly projection: ReturnType<typeof projectOnSegment>;
}

function findBestSegment(geometry: RouteGeometry, point: GeoPoint, anchor: number): Best {
  const lastSegment = geometry.points.length - 2;
  const from = Math.max(0, anchor - SEARCH_BACK);
  const to = Math.min(lastSegment, anchor + SEARCH_FORWARD);
  let best: Best | null = null;
  for (let i = from; i <= to; i++) {
    // `i`/`i+1` sempre válidos: `to <= lastSegment = points.length - 2`.
    const projection = projectOnSegment(point, geometry.points[i]!, geometry.points[i + 1]!);
    if (best === null || projection.distanceM < best.projection.distanceM) {
      best = { segmentIndex: i, projection };
    }
  }
  // `from <= to` sempre (geometry tem >= 2 pontos), então `best` nunca fica null.
  return best as Best;
}

function traveledDistanceM(geometry: RouteGeometry, best: Best): number {
  // `best.segmentIndex` vem de `findBestSegment`, sempre dentro de `[0, points.length - 2]`.
  const segStart = geometry.cumulativeM[best.segmentIndex]!;
  const segEnd = geometry.cumulativeM[best.segmentIndex + 1]!;
  return segStart + best.projection.t * (segEnd - segStart);
}

/** Avança/retrai o passo atual numa janela pequena em torno dele — nunca varre todos os passos. */
function findCurrentStepIndex(geometry: RouteGeometry, traveledM: number, anchorStepIndex: number): number {
  let index = anchorStepIndex;
  while (index < geometry.steps.length - 1 && traveledM >= geometry.steps[index]!.endCumM) index++;
  while (index > 0 && traveledM < geometry.steps[index]!.startCumM) index--;
  return index;
}

function pickSpeech(step: DriverRouteStep, stepIndex: number, distanceToManeuverM: number, spoken: Set<string>): GuidanceSpeech | null {
  let chosenAtDistanceM = Number.POSITIVE_INFINITY;
  let chosenText: string | null = null;
  step.voice.forEach((instruction, voiceIndex) => {
    const key = `${stepIndex}:${voiceIndex}`;
    if (spoken.has(key)) return;
    if (distanceToManeuverM > instruction.atDistanceM) return;
    // Elegível: já cruzamos (ou pulamos) o limiar desta fala. Marca como dita mesmo que não seja a
    // escolhida agora — senão uma fala "ultrapassada" por um salto de GPS sairia atrasada depois.
    spoken.add(key);
    if (instruction.atDistanceM < chosenAtDistanceM) {
      chosenAtDistanceM = instruction.atDistanceM;
      chosenText = instruction.text;
    }
  });
  return chosenText === null ? null : { stepIndex, text: chosenText };
}

export function createGuidanceEngine(route: DriverRoute): GuidanceEngine {
  const geometry = buildRouteGeometry(route);

  let anchorSegmentIndex = 0;
  let currentStepIndex = 0;
  const spoken = new Set<string>();

  let offRoute = false;
  let offRouteCandidateCount = 0;
  let offRouteCandidateSinceMs: number | null = null;

  function update(fix: LocationFix, now: number): GuidanceState {
    const best = findBestSegment(geometry, fix.point, anchorSegmentIndex);
    anchorSegmentIndex = best.segmentIndex;

    const traveledM = traveledDistanceM(geometry, best);
    currentStepIndex = findCurrentStepIndex(geometry, traveledM, currentStepIndex);

    const threshold = Math.max(OFF_ROUTE_MIN_DISTANCE_M, OFF_ROUTE_ACCURACY_FACTOR * (fix.accuracyM ?? 0));
    const withinTolerance = best.projection.distanceM <= threshold;
    const fastEnough = (fix.speedMps ?? 0) > OFF_ROUTE_MIN_SPEED_MPS;

    if (withinTolerance) {
      // De volta à rota (ou nunca saiu): zera o acúmulo. É isto que evita recalcular à toa — o
      // candidato nunca chega a virar "saiu da rota" se a leitura seguinte já está dentro da faixa.
      offRouteCandidateCount = 0;
      offRouteCandidateSinceMs = null;
      offRoute = false;
    } else if (fastEnough) {
      if (offRouteCandidateSinceMs === null) offRouteCandidateSinceMs = now;
      offRouteCandidateCount += 1;
      if (!offRoute) {
        const elapsedMs = now - offRouteCandidateSinceMs;
        if (offRouteCandidateCount >= OFF_ROUTE_MIN_READINGS || elapsedMs >= OFF_ROUTE_MIN_MS) {
          offRoute = true;
        }
      }
    }
    // `!withinTolerance && !fastEnough` (parado, ou GPS ruim, longe da rota mas devagar): a regra do
    // plano só conta leituras com velocidade acima de 2 m/s — o estado fica congelado, nem acumula
    // nem limpa.

    // `currentStepIndex` vem de `findCurrentStepIndex`, sempre dentro de `[0, steps.length - 1]`.
    const currentStep = route.steps[currentStepIndex]!;
    const currentRange = geometry.steps[currentStepIndex]!;
    const distanceToManeuverM = Math.max(0, currentRange.endCumM - traveledM);
    const distanceRemainingM = Math.max(0, geometry.totalDistanceM - traveledM);
    const durationRemainingS =
      geometry.totalDistanceM > 0 ? Math.max(0, route.durationS * (distanceRemainingM / geometry.totalDistanceM)) : 0;

    const stepView = (index: number): GuidanceStepView | null => (index < route.steps.length ? { index, step: route.steps[index]! } : null);

    const speak = pickSpeech(currentStep, currentStepIndex, distanceToManeuverM, spoken);

    const target = geometry.points[geometry.points.length - 1]!;
    const arrived = distanceM(fix.point, target) <= ARRIVAL_RADIUS_M;

    return {
      projected: best.projection.point,
      ahead: [best.projection.point, ...geometry.points.slice(best.segmentIndex + 1)],
      distanceFromRouteM: best.projection.distanceM,
      bearingDeg: bearingDeg(geometry.points[best.segmentIndex]!, geometry.points[best.segmentIndex + 1]!),
      currentStep: { index: currentStepIndex, step: currentStep },
      nextStep: stepView(currentStepIndex + 1),
      followingStep: stepView(currentStepIndex + 2),
      distanceToManeuverM,
      distanceRemainingM,
      durationRemainingS,
      speak,
      offRoute,
      arrived,
    };
  }

  return { update };
}
