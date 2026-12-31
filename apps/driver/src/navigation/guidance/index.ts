// F2 (`docs/plano-navegacao-no-app.md`): o contrato local (`contract.ts`) foi apagado — o motor usa
// direto os tipos publicados pela Vega em `@vuumbora/api-client/driver` (mesmos nomes de campo que
// o espelho local já previa). Reexporta aqui só para quem importa de `navigation/guidance` não
// precisar saber de onde os tipos vêm de verdade.
export type {
  DriverManeuver,
  DriverManeuverModifier,
  DriverManeuverType,
  DriverRoute,
  DriverRoutePoint,
  DriverRouteStep,
  DriverRouteVoiceInstruction,
} from '@vuumbora/api-client/driver';
export { bearingDeg, distanceM, projectOnSegment, toLocalXY } from './geometry';
export type { LocalXY, SegmentProjection } from './geometry';
export { buildRouteGeometry } from './routeGeometry';
export type { RouteGeometry, StepRange } from './routeGeometry';
export { createGuidanceEngine } from './guidanceEngine';
export type { GuidanceEngine, GuidanceSpeech, GuidanceState, GuidanceStepView } from './guidanceEngine';
export { etaAtMs } from './eta';
export { arrivalAwareBannerPrimary, instructionsOf, type DriverRouteLeg, type Instruction } from './instruction';
export { maneuverIconSpec, type ManeuverIconKind, type ManeuverIconSpec } from './maneuverIcon';
export { createVoiceGuide, maneuverClip, type VoiceClip, type VoiceGuide } from './voiceGuide';
export { navigationZoom, navigationCameraPadding, NAVIGATION_PITCH_DEG, type CameraPadding } from './camera';
