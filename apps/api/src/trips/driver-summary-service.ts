/**
 * `GET /v1/driver/summary/today` (resumo do dia do motorista: ganhos, corridas, avaliação, tempo online).
 * Lógica de negócio PURA de consulta — nenhuma escrita aqui.
 *
 * - **Dia**: fuso do negócio (`domain/birth-date.ts#BUSINESS_TIME_ZONE`, Natal), não UTC do servidor.
 * - **`earningsCents`**: o MESMO valor que o histórico do motorista mostra (`trips/mapping.ts#toDriverHistoryEntry`,
 *   comentário "até o M6 decidir o repasse variável") — `trips.final_price_cents`, sem desconto de
 *   comissão. Repetir aqui o cálculo de outro jeito (ex.: aplicar `platform_fee_rates` agora) criaria DOIS
 *   números diferentes para a mesma coisa; quando o M6 trocar a fonte, os dois lugares mudam juntos.
 * - **`rating`**: só notas RECEBIDAS pelo motorista (`trip_ratings.ratee_id`, só `rater_role='passenger'`
 *   por enquanto) — nunca por dia (a amostra diária seria ruidosa demais: a maioria dos motoristas recebe 0
 *   ou 1 avaliação por dia). Sem avaliação nenhuma = `null`, nunca `0`.
 * - **`onlineSeconds`/`onlineSince`**: somam `driver_presence_periods` (0061) recortado para o dia de hoje.
 *   Um período ainda ABERTO entra até `asOf` (agora) — OU até o último ping de posição conhecido
 *   (`driver_presence.fix_at`), se esse ping estiver mais velho que `PRESENCE_STALE_SECONDS`: trata
 *   "presença vencida" (app fechou/perdeu rede sem avisar) sem reescrever `driver_online_state`, que o
 *   despacho usa para outra coisa. Quando a presença está vencida (ou o motorista está offline),
 *   `onlineSince` volta `null` — é o sinal para o app parar de somar o relógio sozinho.
 */
import type { Pool } from 'pg';
import { BUSINESS_TIME_ZONE } from '../domain/birth-date.js';

export interface DriverTodaySummary {
  readonly date: string;
  readonly earningsCents: number;
  readonly completedTrips: number;
  readonly rating: { readonly average: number; readonly count: number } | null;
  readonly onlineSeconds: number;
  readonly onlineSince: string | null;
  readonly asOf: string;
}

/**
 * O app manda a posição a cada até 10s online (0028). O dobro disso já seria apertado (jitter de rede);
 * usamos uma folga bem maior para não "piscar" `onlineSince` a cada soluço breve de conexão.
 */
const PRESENCE_STALE_SECONDS = 120;

export async function getDriverTodaySummary(pool: Pool, driverId: string): Promise<DriverTodaySummary> {
  const asOf = new Date();

  const day = (
    await pool.query<{ date: string; day_start: Date; day_end: Date }>(
      `SELECT to_char(date_trunc('day', $2::timestamptz AT TIME ZONE $1), 'YYYY-MM-DD') AS date,
              (date_trunc('day', $2::timestamptz AT TIME ZONE $1) AT TIME ZONE $1) AS day_start,
              (date_trunc('day', $2::timestamptz AT TIME ZONE $1) AT TIME ZONE $1 + interval '1 day') AS day_end`,
      [BUSINESS_TIME_ZONE, asOf],
    )
  ).rows[0]!;

  // `final_price_cents` nunca passa de 1_000_000 (trips_final_price_range, 0027): soma de um dia cabe
  // folgada num int4, então ::int evita o bigint-como-string do node-pg (COALESCE p/ dia sem corrida).
  const trips = (
    await pool.query<{ completed_trips: number; earnings_cents: number }>(
      `SELECT count(*)::int AS completed_trips, COALESCE(sum(final_price_cents), 0)::int AS earnings_cents
         FROM trips
        WHERE driver_id = $1 AND status = 'completed' AND completed_at >= $2 AND completed_at < $3`,
      [driverId, day.day_start, day.day_end],
    )
  ).rows[0]!;

  const ratingRow = (
    await pool.query<{ average: string | null; count: number }>(
      `SELECT avg(stars)::numeric(10, 4) AS average, count(*)::int AS count FROM trip_ratings WHERE ratee_id = $1`,
      [driverId],
    )
  ).rows[0]!;
  const rating = ratingRow.count > 0 ? { average: Number(ratingRow.average), count: ratingRow.count } : null;

  const presence = (
    await pool.query<{ online: boolean; fix_at: Date | null }>(
      `SELECT s.online, p.fix_at FROM driver_online_state s LEFT JOIN driver_presence p ON p.driver_id = s.driver_id WHERE s.driver_id = $1`,
      [driverId],
    )
  ).rows[0];
  const openPeriod = (
    await pool.query<{ started_at: Date }>(`SELECT started_at FROM driver_presence_periods WHERE driver_id = $1 AND ended_at IS NULL`, [driverId])
  ).rows[0];

  // "Presença vencida": período aberto mas sem ping recente -- conta só até o último ping conhecido, e
  // `onlineSince` some (o app não deve continuar somando um relógio que já parou de verdade).
  let onlineSince: string | null = null;
  let openUntil = asOf;
  if (openPeriod) {
    const lastPingAgeS = presence?.fix_at ? (asOf.getTime() - presence.fix_at.getTime()) / 1000 : Infinity;
    if (presence?.online && lastPingAgeS <= PRESENCE_STALE_SECONDS) {
      onlineSince = openPeriod.started_at.toISOString();
    } else if (presence?.fix_at) {
      openUntil = presence.fix_at;
    }
  }

  const seconds = (
    await pool.query<{ seconds: number }>(
      `SELECT COALESCE(SUM(GREATEST(EXTRACT(EPOCH FROM (
                 LEAST(COALESCE(ended_at, $4::timestamptz), $3::timestamptz) - GREATEST(started_at, $2::timestamptz)
               )), 0)), 0)::float8 AS seconds
         FROM driver_presence_periods
        WHERE driver_id = $1 AND started_at < $3::timestamptz AND COALESCE(ended_at, $4::timestamptz) > $2::timestamptz`,
      [driverId, day.day_start, day.day_end, openUntil],
    )
  ).rows[0]!;

  return {
    date: day.date,
    earningsCents: trips.earnings_cents,
    completedTrips: trips.completed_trips,
    rating,
    onlineSeconds: Math.round(seconds.seconds),
    onlineSince,
    asOf: asOf.toISOString(),
  };
}
