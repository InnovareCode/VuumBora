import type { DriverTodaySummary } from '@vuumbora/api-client/driver';

/** Resumo do servidor + quando chegou, no relógio do aparelho (os dois relógios nunca são comparados). */
export interface ReceivedSummary {
  readonly summary: DriverTodaySummary;
  readonly receivedAtMs: number;
}

export interface DailySummaryLabels {
  readonly earningsCents: number | null;
  readonly rides: string | null;
  readonly rating: string | null;
  /** Linha do perfil ("★ 4,9 · 7 avaliações"). `null` = o servidor ainda não respondeu, diferente de quem não tem nota. */
  readonly ratingLine: string | null;
  readonly onlineTime: string | null;
}

/** "0 min", "45 min", "1h 20min": nunca negativo, nunca com segundos (ficha M05). */
export function formatOnlineDuration(totalSeconds: number): string {
  const minutes = Math.max(0, Math.floor(totalSeconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}min`;
}

/** Entre uma busca e outra o tempo online segue andando no aparelho, mas só se o servidor também conta o motorista como online. */
export function onlineSecondsNow({ summary, receivedAtMs }: ReceivedSummary, nowMs: number, online: boolean): number {
  if (!online || summary.onlineSince === null) return summary.onlineSeconds;
  return summary.onlineSeconds + Math.max(0, (nowMs - receivedAtMs) / 1000);
}

/** `null` = sem dado (a tela mostra "—"): nada é inventado antes de o servidor responder, nem nota de quem ainda não tem. */
export function dailySummaryLabels(received: ReceivedSummary | null, nowMs: number, online: boolean): DailySummaryLabels {
  if (!received) return { earningsCents: null, rides: null, rating: null, ratingLine: null, onlineTime: null };
  const { summary } = received;
  const rating = summary.rating ? summary.rating.average.toFixed(1).replace('.', ',') : null;
  return {
    earningsCents: summary.earningsCents,
    rides: String(summary.completedTrips),
    rating,
    ratingLine: summary.rating ? `★ ${rating} · ${summary.rating.count} ${summary.rating.count === 1 ? 'avaliação' : 'avaliações'}` : 'Sem avaliações ainda',
    onlineTime: formatOnlineDuration(onlineSecondsNow(received, nowMs, online)),
  };
}
