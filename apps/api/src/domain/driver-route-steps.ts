/**
 * Tradução PURA (sem `pg`, sem Mapbox) da resposta da Directions com `steps=true` para o formato NOSSO de
 * navegação do motorista (F1, `docs/plano-navegacao-no-app.md` §2). `lib/mapbox.ts` já validou a FORMA da
 * resposta (`parseDirectionsWithSteps`) — aqui só a regra de negócio: vocabulário fechado de manobra, e a
 * reconstrução do polilinha ÚNICO (precisão 5) a partir dos pedaços por passo, com o índice de cada passo
 * nele (`geometryRange`).
 *
 * Por que reconstruir em vez de decodificar o `overview` da rota inteira: a Directions devolve, com
 * `steps=true`, um `geometry` PRÓPRIO por passo (o mesmo trecho que a `overview` cobriria, só que já
 * repartido). Decodificar cada passo e concatenar evita ter que CASAR dois polilinhas independentes
 * (overview x passos) por busca de ponto mais próximo — os passos consecutivos JÁ compartilham o ponto de
 * fronteira (o fim de um é o começo do outro), então a concatenação com deduplicação é exata, não uma
 * aproximação.
 */
import type { DrivingRouteWithSteps, RawDirectionsStep } from '../lib/mapbox.js';
import type { LatLng } from './geo-search.js';

export type DriverRouteLeg = 'pickup' | 'destination';

export type ManeuverType = 'turn' | 'fork' | 'roundabout' | 'merge' | 'arrive' | 'depart' | 'continue' | 'uturn';
export type ManeuverModifier = 'uturn' | 'sharp_left' | 'left' | 'slight_left' | 'straight' | 'slight_right' | 'right' | 'sharp_right';

export interface DriverManeuver {
  readonly type: ManeuverType;
  readonly modifier?: ManeuverModifier;
  /** Número da saída da rotatória (`roundabout`/`rotary` do Mapbox), quando há. */
  readonly exit?: number;
  readonly location: LatLng;
  readonly bearingAfter: number;
}

export interface DriverVoiceInstruction {
  /** pt-BR. Distância ATÉ O FIM DO PASSO (o ponto da manobra) na qual anunciar — vem direto do `distanceAlongGeometry` da Mapbox (N1, §2). */
  readonly atDistanceM: number;
  readonly text: string;
}

export interface DriverRouteStep {
  readonly maneuver: DriverManeuver;
  /** Nome da via, ou `null` quando a Mapbox não informa (trecho sem nome, rotatória, etc.). */
  readonly street: string | null;
  readonly distanceM: number;
  readonly durationS: number;
  /** Índices (inclusive) deste passo no `polyline` decodificado da `DriverRoute`. */
  readonly geometryRange: readonly [number, number];
  readonly banner: { readonly primary: string; readonly secondary?: string };
  readonly voice: readonly DriverVoiceInstruction[];
}

export interface DriverRoute {
  readonly leg: DriverRouteLeg;
  readonly distanceM: number;
  readonly durationS: number;
  readonly polyline: string;
  readonly steps: readonly DriverRouteStep[];
  readonly issuedAt: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Polilinha (algoritmo do Google/Mapbox, precisão 5 — o MESMO formato da cotação). Sem biblioteca: é pouca
// linha e evita puxar dependência nova só para isto.
// ---------------------------------------------------------------------------------------------------------------------

export function decodePolyline5(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

function encodeSignedNumber(num: number): string {
  let shifted = num << 1;
  if (num < 0) shifted = ~shifted;
  let output = '';
  while (shifted >= 0x20) {
    output += String.fromCharCode((0x20 | (shifted & 0x1f)) + 63);
    shifted >>= 5;
  }
  output += String.fromCharCode(shifted + 63);
  return output;
}

export function encodePolyline5(points: readonly LatLng[]): string {
  let output = '';
  let prevLat = 0;
  let prevLng = 0;
  for (const point of points) {
    const lat = Math.round(point.lat * 1e5);
    const lng = Math.round(point.lng * 1e5);
    output += encodeSignedNumber(lat - prevLat) + encodeSignedNumber(lng - prevLng);
    prevLat = lat;
    prevLng = lng;
  }
  return output;
}

// ---------------------------------------------------------------------------------------------------------------------
// Vocabulário de manobra (fechado, nosso) — a partir do que a Mapbox devolve.
// ---------------------------------------------------------------------------------------------------------------------

const MODIFIER_MAP: Readonly<Record<string, ManeuverModifier>> = {
  uturn: 'uturn',
  'sharp left': 'sharp_left',
  left: 'left',
  'slight left': 'slight_left',
  straight: 'straight',
  'slight right': 'slight_right',
  right: 'right',
  'sharp right': 'sharp_right',
};

function translateModifier(raw: string | undefined): ManeuverModifier | undefined {
  return raw ? MODIFIER_MAP[raw] : undefined;
}

/**
 * A Mapbox tem mais tipos do que a nossa lista fechada (`new name`, `on ramp`, `off ramp`, `end of road`,
 * `use lane`, `notification`, `rotary`, `roundabout turn`, `exit roundabout`, `exit rotary`): cada um cai no
 * mais parecido. A perda é só no ÍCONE/categoria da manobra — o TEXTO falado (banner/voz) continua vindo
 * pronto da Mapbox em pt-BR, sem passar por este mapeamento.
 */
export function translateManeuverType(mapboxType: string, mapboxModifier: string | undefined): { readonly type: ManeuverType; readonly modifier?: ManeuverModifier } {
  const modifier = translateModifier(mapboxModifier);
  switch (mapboxType) {
    case 'depart':
      return modifier ? { type: 'depart', modifier } : { type: 'depart' };
    case 'arrive':
      return modifier ? { type: 'arrive', modifier } : { type: 'arrive' };
    case 'turn':
    case 'end of road':
      if (modifier === 'uturn') return { type: 'uturn' };
      return modifier ? { type: 'turn', modifier } : { type: 'turn' };
    case 'fork':
      return modifier ? { type: 'fork', modifier } : { type: 'fork' };
    case 'merge':
    case 'on ramp':
    case 'off ramp':
      return modifier ? { type: 'merge', modifier } : { type: 'merge' };
    case 'roundabout':
    case 'rotary':
    case 'roundabout turn':
      return modifier ? { type: 'roundabout', modifier } : { type: 'roundabout' };
    case 'continue':
    case 'new name':
    case 'use lane':
    case 'notification':
    case 'exit roundabout':
    case 'exit rotary':
      return modifier && modifier !== 'straight' ? { type: 'continue', modifier } : { type: 'continue' };
    default:
      return { type: 'continue' };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reconstrução do polilinha único a partir dos passos, com o range de cada um.
// ---------------------------------------------------------------------------------------------------------------------

const POINT_EPSILON = 1e-7;
const samePoint = (a: LatLng, b: LatLng): boolean => Math.abs(a.lat - b.lat) < POINT_EPSILON && Math.abs(a.lng - b.lng) < POINT_EPSILON;

function buildFullGeometry(steps: readonly RawDirectionsStep[]): { readonly points: readonly LatLng[]; readonly ranges: readonly (readonly [number, number])[] } {
  const points: LatLng[] = [];
  const ranges: (readonly [number, number])[] = [];
  for (const step of steps) {
    const decoded = decodePolyline5(step.geometry);
    if (decoded.length === 0) {
      const idx = Math.max(points.length - 1, 0);
      ranges.push([idx, idx]);
      continue;
    }
    let startIdx: number;
    if (points.length === 0) {
      startIdx = 0;
      points.push(...decoded);
    } else if (samePoint(points[points.length - 1]!, decoded[0]!)) {
      // Caso normal: o 1º ponto deste passo é o último do anterior (fronteira compartilhada, ver cabeçalho).
      startIdx = points.length - 1;
      points.push(...decoded.slice(1));
    } else {
      // Nunca visto nas fixtures reais, mas não é motivo para quebrar: trata como um novo trecho desconectado.
      startIdx = points.length;
      points.push(...decoded);
    }
    ranges.push([startIdx, points.length - 1]);
  }
  return { points, ranges };
}

/** `null`: a Mapbox devolveu `legs[0].steps` vazio (nunca visto, mas nada aqui confia cegamente). */
export function buildDriverRoute(raw: DrivingRouteWithSteps, leg: DriverRouteLeg, issuedAt: string): DriverRoute | null {
  if (raw.steps.length === 0) return null;
  const { points: fullPoints, ranges } = buildFullGeometry(raw.steps);
  const steps: DriverRouteStep[] = raw.steps.map((step, index) => {
    const { type, modifier } = translateManeuverType(step.maneuver.type, step.maneuver.modifier);
    return {
      maneuver: {
        type,
        ...(modifier ? { modifier } : {}),
        ...(step.maneuver.exit !== undefined ? { exit: step.maneuver.exit } : {}),
        location: step.maneuver.location,
        bearingAfter: step.maneuver.bearingAfter,
      },
      street: step.street,
      distanceM: Math.round(step.distanceM),
      durationS: Math.round(step.durationS),
      geometryRange: ranges[index]!,
      banner: step.banner ?? { primary: step.street ?? 'Siga em frente' },
      voice: step.voice.map((v) => ({ atDistanceM: Math.round(v.atDistanceM), text: v.text })),
    };
  });
  return {
    leg,
    distanceM: Math.round(raw.distanceM),
    durationS: Math.round(raw.durationS),
    polyline: encodePolyline5(fullPoints),
    steps,
    issuedAt,
  };
}
