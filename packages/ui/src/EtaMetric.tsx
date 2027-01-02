import { memo, useEffect, useState } from 'react';
import { HeroMetric, type HeroMetricTime } from './HeroMetric';
import { clockTime, formatCountdown, nextArrivalMs, spokenCountdown } from './etaCountdown';

/** Uma estimativa de quanto falta. Cada leitura do GPS traz um objeto NOVO, mesmo com o mesmo número: é o que acerta o relógio. */
export interface EtaEstimate {
  readonly seconds: number;
}

export interface EtaMetricProps {
  readonly label: string;
  /** Distância que falta até o mesmo ponto, já formatada. */
  readonly distance?: string | undefined;
  /** `null` = ainda sem posição ou rota: aparece `unknown`, nunca um tempo inventado. */
  readonly estimate: EtaEstimate | null;
  readonly unknown: string;
  /** Até onde a estimativa conta: o embarque (motorista a caminho) ou o destino (viagem). */
  readonly leg: 'pickup' | 'trip';
  /** Hora em que o passageiro embarcou (ISO 8601). */
  readonly boardedAt?: string | undefined;
  /** Duração da viagem, para prever a chegada ainda antes do embarque. */
  readonly tripDurationS?: number | undefined;
  readonly testID?: string | undefined;
}

/** O tempo que falta, contando em minutos e segundos, com a hora do embarque e a da chegada à direita (pedido do dono, 01/01/2027). */
export const EtaMetric = memo(function EtaMetric({ label, distance, estimate, unknown, leg, boardedAt, tripDurationS, testID }: EtaMetricProps) {
  const [now, setNow] = useState(() => Date.now());
  const [arrivalMs, setArrivalMs] = useState(() => nextArrivalMs(null, estimate?.seconds ?? null, now));
  useEffect(() => {
    const at = Date.now();
    setNow(at);
    setArrivalMs((previous) => nextArrivalMs(previous, estimate?.seconds ?? null, at));
  }, [estimate]);
  const counting = arrivalMs !== null;
  useEffect(() => {
    if (!counting) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [counting]);

  // Zerou e o carro ainda não chegou: a previsão passa a ser "agora", nunca uma hora que já passou.
  const expectedMs = arrivalMs === null ? null : Math.max(arrivalMs, now);
  const boardingMs = leg === 'pickup' ? expectedMs : boardedAt ? Date.parse(boardedAt) : null;
  const destinationMs = leg === 'trip' ? expectedMs : expectedMs !== null && tripDurationS !== undefined ? expectedMs + tripDurationS * 1000 : null;
  const times: HeroMetricTime[] = [
    ...(boardingMs !== null ? [{ label: 'Embarque', value: clockTime(boardingMs) }] : []),
    ...(destinationMs !== null ? [{ label: 'Chegada prevista', value: clockTime(destinationMs) }] : []),
  ];
  const leftMs = arrivalMs === null ? null : arrivalMs - now;
  return (
    <HeroMetric
      label={label}
      {...(distance ? { labelDetail: distance } : {})}
      value={leftMs === null ? unknown : formatCountdown(leftMs)}
      {...(leftMs !== null ? { valueAccessibilityLabel: spokenCountdown(leftMs) } : {})}
      times={times}
      {...(testID ? { testID } : {})}
    />
  );
});
