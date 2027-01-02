import { useEffect, useMemo, useRef, useState } from 'react';
import type { FitPadding } from './clampFitPadding';
import type { FitCoordinate } from './fitCamera';
import { followFocus, followPadding, followZoom, nextCarPose, trailLine, type CarPose, type CarReading, type CarTrail } from './carFollow';
import { useReducedMotion } from './useReducedMotion';

export interface CarCamera extends CarReading {
  /** Lugar que também precisa aparecer (o embarque, para quem espera o carro). */
  readonly target?: FitCoordinate | undefined;
  /** Zoom, inclinação e folgas do modo navegação; sem isto, a câmera reta do mapa da corrida. */
  readonly zoom?: number | undefined;
  readonly pitchDeg?: number | undefined;
  readonly padding?: FitPadding | undefined;
}

export interface CarFollow {
  /** Propriedades prontas para a `Camera` do Mapbox; `null` quando a câmera não segue o carro. */
  readonly camera: {
    readonly centerCoordinate: [number, number];
    readonly zoomLevel: number;
    readonly heading: number;
    readonly pitch: number;
    readonly padding: { readonly paddingTop: number; readonly paddingBottom: number; readonly paddingLeft: number; readonly paddingRight: number };
    readonly animationMode: 'linearTo' | 'easeTo';
    readonly animationDuration: number;
  } | null;
  /** Ponto da tela em que o carro fica parado; `null` enquanto ele ainda é um marcador do mapa. */
  readonly focus: { readonly x: number; readonly y: number } | null;
  /** Posição do carro já sobre a rua. */
  readonly point: FitCoordinate | undefined;
  /** O pedaço que o carro ainda está percorrendo na tela, entre a leitura anterior e a nova (ver `useTrailLine`). */
  readonly trail: CarTrail | null;
}

/** De quanto em quanto tempo o traço encurta: a 45 km/h são uns 3 m, escondidos embaixo do carro. */
const TRAIL_TICK_MS = 250;

/**
 * O traço emendado ao carro em movimento, encurtando junto com ele. Use num componente só do traço: ele se redesenha algumas
 * vezes por segundo, e o mapa inteiro não precisa ir junto.
 */
export function useTrailLine(line: readonly FitCoordinate[], trail: CarTrail | null): readonly FitCoordinate[] {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!trail) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= trail.startedAt + trail.durationMs) clearInterval(timer);
    }, TRAIL_TICK_MS);
    return () => clearInterval(timer);
  }, [trail]);
  return useMemo(() => trailLine(line, trail, now), [line, trail, now]);
}

const MIN_GLIDE_MS = 500;
const MAX_GLIDE_MS = 6_000;
/** Um pouco mais que o intervalo entre leituras: a próxima chega antes de o mapa parar, e o movimento fica contínuo. */
const GLIDE_SLACK = 1.1;
const RECENTER_MS = 500;
const RELAYOUT_MS = 200;
/** Salto maior que isto não é o carro andando (rota nova, GPS que voltou): vai direto. */
const JUMP_M = 400;

interface Step {
  readonly pose: CarPose;
  readonly from: CarPose | null;
  readonly at: number;
  readonly glideMs: number;
}

export function useCarFollow(
  car: CarCamera | undefined,
  line: readonly FitCoordinate[] | undefined,
  size: { readonly width: number; readonly height: number },
  fitPadding: FitPadding,
  released: boolean,
): CarFollow {
  const reducedMotion = useReducedMotion();
  const step = useRef<Step | null>(null);
  if (!car) step.current = null;
  else {
    const last = step.current;
    const pose = nextCarPose(last?.pose ?? null, car, line);
    if (pose !== last?.pose) {
      const now = Date.now();
      const glideMs = last ? Math.min(MAX_GLIDE_MS, Math.max(MIN_GLIDE_MS, (now - last.at) * GLIDE_SLACK)) : 0;
      step.current = { pose, from: last?.pose ?? null, at: now, glideMs };
    }
  }
  const current = step.current;
  const jumped = current?.from ? Math.abs(current.from.point.latitude - current.pose.point.latitude) * 111_000 > JUMP_M || Math.abs(current.from.point.longitude - current.pose.point.longitude) * 111_000 > JUMP_M : false;

  const following = car !== undefined && size.width > 0 && !released;
  // Até a câmera chegar ao carro (ao abrir e ao recentralizar) ele continua sendo um marcador do mapa.
  const [settled, setSettled] = useState(false);
  const opened = useRef(false);
  useEffect(() => {
    if (!following) {
      setSettled(false);
      return undefined;
    }
    const timer = setTimeout(() => setSettled(true), opened.current ? RECENTER_MS : RELAYOUT_MS);
    opened.current = true;
    return () => clearTimeout(timer);
  }, [following]);

  const padding = car?.padding ?? followPadding(fitPadding, size);
  const { top, bottom, left, right } = padding;
  const zoomLevel = car && current ? (car.zoom ?? followZoom(current.pose.point, car.target, padding, size)) : 0;
  const pitch = car?.pitchDeg ?? 0;

  // Painel que cresce ou encolhe muda a folga sem o carro ter andado: aí o ajuste é curto.
  const shownPose = useRef<CarPose | null>(null);
  const { camera, trail } = useMemo((): Pick<CarFollow, 'camera' | 'trail'> => {
    if (!following || !current) return { camera: null, trail: null };
    const moved = shownPose.current !== current.pose;
    shownPose.current = current.pose;
    const glide = !settled ? (opened.current ? RECENTER_MS : 0) : jumped ? 0 : moved ? current.glideMs : RELAYOUT_MS;
    // Só há pedaço a percorrer quando a câmera desliza atrás do carro; ao recentralizar ela já vai direto para ele.
    const gliding = settled && moved && !jumped && !reducedMotion && current.from !== null;
    const next = {
      centerCoordinate: [current.pose.point.longitude, current.pose.point.latitude] as [number, number],
      zoomLevel,
      heading: current.pose.bearingDeg,
      pitch,
      padding: { paddingTop: top, paddingBottom: bottom, paddingLeft: left, paddingRight: right },
      animationMode: settled ? ('linearTo' as const) : ('easeTo' as const),
      animationDuration: reducedMotion ? 0 : glide,
    };
    return { camera: next, trail: gliding ? { from: current.from!.point, to: current.pose.point, startedAt: Date.now(), durationMs: glide } : null };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `settled` sozinho não pode reenviar a câmera; vale na próxima leitura.
  }, [following, current?.pose, zoomLevel, pitch, top, bottom, left, right]);

  return {
    camera,
    focus: following && settled ? followFocus(padding, size) : null,
    point: current?.pose.point,
    trail,
  };
}
