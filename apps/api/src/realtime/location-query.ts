/**
 * Leitura de `trip_location_points` para o `trip.location` do §4.2 — só isso. Fica fora de
 * `trips/repository.ts` de propósito (zona da fatia C4/C5, fora da minha nesta rodada, §10 "Zero
 * downtime": nenhuma escrita aqui, só o `SELECT` que o protocolo precisa).
 */
import type { Pool } from 'pg';

export interface LatestLocation {
  readonly lat: number;
  readonly lng: number;
  readonly heading: number | null;
  readonly at: Date;
}

/** Ponto mais recente da trilha desta corrida, ou `null` se ainda não há nenhum. */
export async function getLatestTripLocation(pool: Pool, tripId: string): Promise<LatestLocation | null> {
  const result = await pool.query<{ lat: number; lng: number; heading: number | null; at: Date }>(
    `SELECT lat, lng, heading, at FROM trip_location_points WHERE trip_id = $1 ORDER BY at DESC LIMIT 1`,
    [tripId],
  );
  return result.rows[0] ?? null;
}
