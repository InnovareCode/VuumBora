/**
 * Validação do corpo de `POST /v1/driver/trips/:id/route` (F1, `docs/plano-navegacao-no-app.md` §2). Sem I/O.
 * `null` = 400 `invalid_body`. A posição do motorista é o único dado geográfico que vem do CLIENTE aqui (o
 * alvo — embarque ou destino — já está gravado na corrida); por isso a faixa de `lat`/`lng` é a mesma de
 * `domain/quote-input.ts`, mas a checagem de "dentro da área de serviço, com folga" é FEITA PELA ROTA
 * (precisa do bbox da área ativa, que é I/O) e por isso não mora aqui.
 */
export type DriverRouteReason = 'initial' | 'reroute' | 'resume';

export interface DriverRouteRequest {
  readonly position: { readonly lat: number; readonly lng: number };
  readonly bearing?: number;
  readonly reason: DriverRouteReason;
}

const REASONS: ReadonlySet<string> = new Set(['initial', 'reroute', 'resume']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePosition(value: unknown): { readonly lat: number; readonly lng: number } | null {
  if (!isRecord(value)) return null;
  const { lat, lng } = value;
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

export function parseDriverRouteBody(body: unknown): DriverRouteRequest | null {
  if (!isRecord(body)) return null;
  const position = parsePosition(body['position']);
  if (!position) return null;
  const reason = body['reason'];
  if (typeof reason !== 'string' || !REASONS.has(reason)) return null;
  const bearingRaw = body['bearing'];
  if (bearingRaw === undefined) return { position, reason: reason as DriverRouteReason };
  if (typeof bearingRaw !== 'number' || !Number.isInteger(bearingRaw) || bearingRaw < 0 || bearingRaw > 359) return null;
  return { position, bearing: bearingRaw, reason: reason as DriverRouteReason };
}
