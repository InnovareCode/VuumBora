/**
 * F4 (`docs/plano-navegacao-no-app.md`, aceite do dono): "GPS a 1 s só no modo navegação, sem aumentar os
 * envios ao servidor". No modo navegação o GPS é lido a 1 Hz (`driverLocationPort`, câmera e motor de
 * guiamento usam TODAS as leituras), mas `driverRideClient.ts` só repassa ao `LocationSender` uma a cada
 * `minIntervalMs` — o mesmo ritmo de sempre em corrida (`TRIP_LOCATION_INTERVAL_MS`). Pura: sem relógio
 * próprio (recebe `nowMs` por parâmetro, como o motor de guiamento), testável com `node:test`.
 */
export function shouldForwardNavigationFix(nowMs: number, lastForwardedAtMs: number, minIntervalMs: number): boolean {
  return nowMs - lastForwardedAtMs >= minIntervalMs;
}

/** Leitura usada pela regra de "sem GPS" (seção 3 do plano): só o que `LocationFix` já carrega. */
export interface GpsStalenessFix {
  readonly at: string; // ISO 8601, mesmo relógio do aparelho que leu — nunca comparado com o relógio do SERVIDOR.
  readonly accuracyM?: number;
}

const GPS_STALE_MS = 10_000;
const GPS_STALE_ACCURACY_M = 100;

/** "nenhuma leitura há 10 s, ou accuracy acima de 100 m" (seção 3 do plano) — `fix: null` (nunca houve leitura) também conta. */
export function isGpsStale(fix: GpsStalenessFix | null, nowMs: number): boolean {
  if (fix === null) return true;
  if (fix.accuracyM !== undefined && fix.accuracyM > GPS_STALE_ACCURACY_M) return true;
  return nowMs - Date.parse(fix.at) >= GPS_STALE_MS;
}
