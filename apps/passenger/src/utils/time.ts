/** Formatação de ETA (simulado nesta fase) — exibição apenas, sem lógica de roteirização. */
export function formatEtaMinutes(minutes: number): string {
  if (minutes <= 0) return 'Chegando agora';
  return `${minutes} min`;
}

/** "m:ss" tabular (P07 "há 0:42", P08 "Aguardando você há {m:ss}") — exibição apenas. */
export function formatElapsedClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** Hora local "HH:mm" (P09 "Chegada ao destino, 10:36") — exibição apenas. */
export function formatClockTime(date: Date): string {
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

const SHORT_MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'] as const;

function isSameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Data do histórico (P11, ficha §7): "Hoje, {hh:mm}" · "Ontem, {hh:mm}" · "{d} {mês abreviado}, {hh:mm}" dentro do
 * mesmo ano · "{d} {mês}, {hh:mm} de {aaaa}" em ano anterior. `iso` é `requestedAt`/`endedAt` do contrato
 * (`PassengerTripHistoryEntry`), sempre com fuso — exibição apenas, nunca usado para calcular período.
 */
export function formatTripHistoryDate(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const time = formatClockTime(date);
  if (isSameLocalDay(date, now)) return `Hoje, ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameLocalDay(date, yesterday)) return `Ontem, ${time}`;
  const day = date.getDate().toString().padStart(2, '0');
  const month = SHORT_MONTHS[date.getMonth()];
  if (date.getFullYear() === now.getFullYear()) return `${day} ${month}, ${time}`;
  return `${day} ${month} de ${date.getFullYear()}, ${time}`;
}
