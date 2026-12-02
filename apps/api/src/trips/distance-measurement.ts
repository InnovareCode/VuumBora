/**
 * Medição NOSSA da distância percorrida na corrida (M5, correção pós-plano — trocar a cópia do resultado
 * da Mapbox Directions em `trips.final_distance_m` por uma medição feita do rastro real do motorista
 * (`trip_location_points`, 0028). Módulo PURO (sem `pg`, sem `Date.now()` escondido) de propósito: o
 * cálculo é testável sem banco; quem busca os pontos e grava o resultado é `driver-service.ts`.
 *
 * N23 (regra do projeto): sem rastro suficiente para confiar, o resultado é `null` + uma origem que diz
 * por quê — NUNCA um número que pareça medido mas não é. Por isso `MeasuredDistance.source` é tão
 * importante quanto `distanceM`; a 0036 grava os dois juntos e tem CHECK amarrando a consistência entre
 * eles (`measured_gps` implica `distanceM` não nulo; `insufficient_track`/`implausible_track` implicam `distanceM` nulo).
 *
 * Dois filtros, documentados aqui porque são a decisão de negócio (o "limiar que escolheu e por quê"):
 *
 * - `MAX_ACCURACY_M` (75m): o `accuracy_m` que o `expo-location` reporta é o raio de incerteza do
 *   próprio aparelho. GPS aberto urbano típico fica entre 5-30m; pontos piores que isso (prédio alto,
 *   nebulosidade, "last known" reaproveitado) não são descartados da trilha (ela serve para visualização
 *   em tempo real, §5), mas não entram nesta MEDIÇÃO — um ponto ruim o bastante pode mover o total em
 *   centenas de metros sem o veículo ter se movido.
 * - `MAX_SPEED_MPS` (45 m/s ≈ 162 km/h): a velocidade máxima legal em rodovia no Brasil é 120 km/h; 45
 *   m/s dá margem generosa para GPS "suavizar" um trecho de descida ou perder precisão por um instante,
 *   mas ainda rejeita o salto CLÁSSICO de erro de GPS (teleporte de centenas de metros a quilômetros em
 *   poucos segundos, velocidade "impossível" de fato). O ponto que produziria esse salto é descartado —
 *   não avança a referência — para um ponto ruim isolado não contaminar o resto da soma.
 */

export interface TrackPoint {
  readonly lat: number;
  readonly lng: number;
  readonly at: Date;
  readonly accuracyM: number | null;
  readonly mocked: boolean;
}

export type DistanceSource = 'measured_gps' | 'insufficient_track' | 'implausible_track';

export interface MeasuredDistance {
  readonly distanceM: number | null;
  readonly source: DistanceSource;
}

export const MAX_ACCURACY_M = 75;
export const MAX_SPEED_MPS = 45;
/**
 * Teto de plausibilidade da soma. NÃO é estética: `trips.final_distance_m` tem CHECK `BETWEEN 0 AND
 * 500000` desde a 0027. Enquanto o valor era cópia da cotação (limitada pela própria Mapbox), estourar
 * era impossível; medindo o rastro, a soma é livre — e um UPDATE recusado pelo CHECK faria
 * `completeTrip` lançar DENTRO da transação, deixando a corrida presa em `in_progress`, sem jeito de o
 * motorista encerrar. Então: soma acima do teto não é "quase certo", é `implausible_track` com valor
 * NULL (N23) e a corrida FECHA. Nenhuma corrida urbana real chega perto de 500 km.
 */
export const MAX_PLAUSIBLE_DISTANCE_M = 500_000;

const EARTH_RADIUS_M = 6_371_000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Distância em metros entre duas coordenadas (haversine) — PostGIS não está instalado (ver memória F10), e não precisamos dele para isto. */
export function haversineMeters(a: { readonly lat: number; readonly lng: number }, b: { readonly lat: number; readonly lng: number }): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Soma a distância do rastro já restrito à janela da corrida (`started_at`..`completed_at` — quem chama
 * filtra isso na consulta, não aqui). Descarta `mocked` e baixa precisão; descarta (sem avançar a
 * referência) qualquer ponto que implique velocidade impossível contra o último ponto aceito.
 *
 * Precisa de pelo menos 2 pontos usáveis E pelo menos 1 segmento aceito para medir — caso contrário é
 * `insufficient_track` (rastro vazio, 1 ponto só, só pontos mockados/ruins, ou toda transição rejeitada
 * por velocidade implausível).
 */
export function measureTripDistance(rawPoints: readonly TrackPoint[]): MeasuredDistance {
  const usable = rawPoints
    .filter((p) => !p.mocked && (p.accuracyM === null || p.accuracyM <= MAX_ACCURACY_M))
    .slice()
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  if (usable.length < 2) return { distanceM: null, source: 'insufficient_track' };

  let totalM = 0;
  let acceptedSegments = 0;
  let last = usable[0]!;
  for (let i = 1; i < usable.length; i += 1) {
    const point = usable[i]!;
    const dtS = (point.at.getTime() - last.at.getTime()) / 1000;
    if (dtS <= 0) continue; // mesmo instante ou fora de ordem pelo relógio do aparelho — ignora, mantém `last`.
    const segmentM = haversineMeters(last, point);
    const speedMps = segmentM / dtS;
    if (speedMps > MAX_SPEED_MPS) continue; // salto implausível — descarta o PONTO, não avança a referência.
    totalM += segmentM;
    acceptedSegments += 1;
    last = point;
  }

  if (acceptedSegments === 0) return { distanceM: null, source: 'insufficient_track' };

  const distanceM = Math.round(totalM);
  if (distanceM > MAX_PLAUSIBLE_DISTANCE_M) return { distanceM: null, source: 'implausible_track' };
  return { distanceM, source: 'measured_gps' };
}
