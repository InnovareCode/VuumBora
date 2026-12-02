/**
 * Tempo até o embarque (§3.2 passo 2, `docs/plano-m5.md`): UMA chamada à Matrix da Mapbox para até 10
 * candidatos, teto de 800 ms (`DISPATCH_MATRIX_TIMEOUT_MS`). Estourou o tempo, falhou, a resposta veio fora
 * da forma esperada, ou o orçamento por minuto acabou (`MatrixMinuteBudget`, abaixo) → alternativa por
 * haversine × 1,4 (25 km/h), NUNCA lança: o despacho não pode travar esperando o Mapbox.
 *
 * Sem repetição (diferente de `lib/mapbox.ts`): 800 ms já é o teto do passo inteiro — uma repetição levaria o
 * pior caso a 1,6 s, e a alternativa por haversine está logo aí, pronta, sem custo de rede.
 *
 * Rota PRÓPRIA (Matrix, `/directions-matrix/v1`), separada de Directions (`lib/mapbox.ts`, usada pela cotação):
 * são APIs diferentes do Mapbox, com formato de resposta diferente (`durations: number[][]`, uma linha por
 * origem) — não dá para reaproveitar `GeoProvider.directions` numa chamada por candidato (10 chamadas
 * sequenciais nunca caberiam no teto de 800 ms).
 */
import type { LatLng } from '../domain/geo-search.js';
import { haversineM } from '../domain/geo-search.js';
import type { DirectionsProfile } from '../lib/geo-config.js';

export const MAPBOX_API_ORIGIN = 'https://api.mapbox.com';
const MATRIX_PATH = '/directions-matrix/v1/mapbox';
/** A Matrix da Mapbox aceita no máximo 25 coordenadas por chamada (origem + destinos); o plano já limita a 10 candidatos. */
const MAX_DESTINATIONS = 24;

/** Velocidade da alternativa por haversine (§3.2: "haversine × 1,4 a 25 km/h", N7 — sem PostGIS). */
const FALLBACK_SPEED_MPS = (25 * 1000) / 3600;
const FALLBACK_DETOUR_FACTOR = 1.4;

export interface MatrixEstimate {
  readonly distanceM: number;
  readonly durationS: number;
  /** `true` = veio do Mapbox; `false` = alternativa por haversine (§3.2 passo 2, "estourou, falhou ou o orçamento acabou"). */
  readonly fromMapbox: boolean;
}

/** A estimativa que NUNCA falha — usada quando a Matrix não respondeu a tempo, ou nem foi chamada (orçamento). */
export function haversineEstimate(origin: LatLng, destination: LatLng): MatrixEstimate {
  const distanceM = haversineM(origin, destination);
  return { distanceM, durationS: (distanceM * FALLBACK_DETOUR_FACTOR) / FALLBACK_SPEED_MPS, fromMapbox: false };
}

export function matrixUrl(profile: DirectionsProfile, origin: LatLng, destinations: readonly LatLng[], token: string): string {
  const coord = (p: LatLng) => `${Number(p.lng.toFixed(6))},${Number(p.lat.toFixed(6))}`;
  const coordinates = [origin, ...destinations].map(coord).join(';');
  const params = new URLSearchParams({
    sources: '0',
    destinations: destinations.map((_, i) => String(i + 1)).join(';'),
    annotations: 'distance,duration',
    access_token: token,
  });
  return `${MAPBOX_API_ORIGIN}${MATRIX_PATH}/${profile}/${coordinates}?${params.toString()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `null` = resposta fora da forma esperada (conta como falha: quem chama cai para haversine). */
export function parseMatrixRow(body: unknown, destinationCount: number): readonly (MatrixEstimate | null)[] | null {
  if (!isRecord(body) || body['code'] !== 'Ok') return null;
  const durations = body['durations'];
  const distances = body['distances'];
  if (!Array.isArray(durations) || !Array.isArray(distances)) return null;
  const durationRow = durations[0];
  const distanceRow = distances[0];
  if (!Array.isArray(durationRow) || !Array.isArray(distanceRow)) return null;
  if (durationRow.length !== destinationCount || distanceRow.length !== destinationCount) return null;
  return durationRow.map((duration, i) => {
    const distance = distanceRow[i];
    // `null` por destino é a FORMA NORMAL da Matrix para "sem rota encontrada até aqui" — não é `bad_response`.
    if (typeof duration !== 'number' || typeof distance !== 'number' || !Number.isFinite(duration) || !Number.isFinite(distance)) return null;
    return { distanceM: distance, durationS: duration, fromMapbox: true };
  });
}

/** Teto GLOBAL de chamadas à Matrix por minuto (risco do §14) — em memória, por processo (mesma limitação de `lib/geo-budget.ts`). */
export class MatrixMinuteBudget {
  private windowStartMs = 0;
  private used = 0;

  constructor(
    private readonly maxPerMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** `false` = teto do minuto atingido; a rodada inteira de despacho cai para haversine. */
  take(): boolean {
    const nowMs = this.now();
    if (nowMs - this.windowStartMs >= 60_000) {
      this.windowStartMs = nowMs;
      this.used = 0;
    }
    if (this.used >= this.maxPerMinute) return false;
    this.used += 1;
    return true;
  }
}

export interface MatrixClientOptions {
  readonly token: string;
  readonly profile: DirectionsProfile;
  readonly timeoutMs: number;
  readonly budget: MatrixMinuteBudget;
  readonly fetch?: typeof fetch;
}

/**
 * Uma estimativa por candidato, na MESMA ordem de `destinations` — nunca lança. Cada posição é a resposta do
 * Mapbox (`fromMapbox: true`) ou a alternativa por haversine (orçamento esgotado, tempo esgotado, rede
 * indisponível ou resposta fora da forma — inclusive por destino, quando a Matrix não achou rota até ele).
 */
export async function fetchPickupEstimates(origin: LatLng, destinations: readonly LatLng[], options: MatrixClientOptions): Promise<readonly MatrixEstimate[]> {
  const fallback = destinations.map((d) => haversineEstimate(origin, d));
  if (destinations.length === 0) return fallback;
  if (destinations.length > MAX_DESTINATIONS) throw new RangeError(`fetchPickupEstimates: no máximo ${MAX_DESTINATIONS} destinos por chamada`);
  if (!options.budget.take()) return fallback;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const fetchImpl = options.fetch ?? fetch;
    const response = await fetchImpl(matrixUrl(options.profile, origin, destinations, options.token), { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel().catch(() => undefined);
      return fallback;
    }
    const body = (await response.json()) as unknown;
    const row = parseMatrixRow(body, destinations.length);
    if (!row) return fallback;
    return row.map((estimate, i) => estimate ?? fallback[i]!);
  } catch {
    // Tempo esgotado ou rede indisponível: a chamada já contou no orçamento do minuto (de propósito — ela
    // SAIU, só não voltou a tempo; não é "de graça" repetir).
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
