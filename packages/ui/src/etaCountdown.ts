/** Contas da contagem regressiva do card da corrida (`EtaMetric`). Puras, testadas em `test/etaCountdown.test.ts`. */

/** O cálculo novo quase igual ao que está na tela não mexe no relógio: senão os segundos pulam a cada leitura do GPS. */
const SAME_ARRIVAL_MS = 5_000;

/** Instante previsto de chegada depois de uma estimativa nova; `null` sem estimativa. */
export function nextArrivalMs(previousMs: number | null, seconds: number | null, nowMs: number): number | null {
  if (seconds === null) return null;
  const arrivalMs = nowMs + seconds * 1000;
  return previousMs !== null && Math.abs(arrivalMs - previousMs) <= SAME_ARRIVAL_MS ? previousMs : arrivalMs;
}

/** "07:05" — minutos e segundos que faltam, nunca negativo. Acima de uma hora os minutos seguem contando ("75:00"). */
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

/** O que o leitor de tela fala: em minutos, para não repetir a cada segundo. */
export function spokenCountdown(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'menos de 1 minuto';
  return minutes === 1 ? '1 minuto' : `${minutes} minutos`;
}

export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
