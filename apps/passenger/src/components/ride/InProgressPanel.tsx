import { memo, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeroMetric, MockBadge, RouteProgressBar, theme } from '@vuumbora/ui';
import { DriverInfoCard } from '../assignedDriver/DriverInfoCard';
import type { AssignedDriverInfo } from '../../data/mockDriverAssignment';
import { RideChatButton } from '../../ride/rideChat';
import { formatClockTime } from '../../utils/time';

const CLOCK_REFRESH_MS = 10_000;

export interface InProgressPanelProps {
  readonly driver: AssignedDriverInfo;
  readonly destinationAddress?: string | undefined;
  /** Parte do trajeto já andada (`tripPercent`); `undefined` enquanto não chega posição do motorista. */
  readonly tripProgressPercent?: number | undefined;
  readonly tripEtaMinutes?: number | undefined;
  /** `passengerRide.mode === 'mock'` (M5/C9) — só então o progresso é de demonstração. */
  readonly simulated: boolean;
  readonly testID?: string;
}

/**
 * Painel da P09 (ficha §2/§3/§4) — corrida em andamento. Sem "Cancelar corrida" (D-33: o
 * domínio só permite cancelar até `driver_arrived`, `isRideCancellable` em `corrida.tsx`).
 * "Ligar 190" (PP-11, decidida em 22/11/2026) NÃO mora aqui: `corrida.tsx` o põe no rodapé fixo
 * (`FooterActions`), como na P08 — no painel que rola, a faixa "Sem conexão" o empurrava para
 * baixo da dobra a 320 (Íris, portão da onda 4). "Compartilhar viagem" continua fora até existir
 * `POST /v1/trips/:id/share` (S4).
 *
 * N2 era "{hh:mm} · em {n} min" numa linha só (ficha §2, revisão da Íris onda 4, 048b4dd: "a hora
 * ANTES dos minutos"). Pedido do dono em 31/12/2026 (`docs/visual-seis-regras.md` §1, "um número
 * manda na tela") supera: a hora vira a linha curta de cima e o minuto (o que muda a cada
 * instante) ganha o 48 — a informação da hora não sumiu, só trocou de posição.
 */
export const InProgressPanel = memo(function InProgressPanel({
  driver,
  destinationAddress,
  tripProgressPercent,
  tripEtaMinutes,
  simulated,
  testID,
}: InProgressPanelProps) {
  const chegando = tripEtaMinutes !== undefined && tripEtaMinutes <= 0;
  // O relógio anda mesmo com o carro parado: sem isto, "22:28 · em 4 min" continuava na tela às 22:30 (dono, 30/12/2026).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  const arrivalClock = tripEtaMinutes === undefined || chegando ? undefined : formatClockTime(new Date(now + tripEtaMinutes * 60_000));
  // O número que manda na tela (docs/visual-seis-regras.md §1): minutos até o destino, em 48.
  // A hora de chegada (N2 antigo: "hora ANTES dos minutos") vira a linha curta de cima — o minuto
  // continua sendo o dado que muda a cada instante, por isso é ele quem ganha o 48.
  const heroLabel = arrivalClock ? `Chegada ao destino · ${arrivalClock}` : 'Chegada ao destino';
  const heroValue = chegando ? 'Chegando' : tripEtaMinutes !== undefined ? String(tripEtaMinutes) : '—';

  return (
    <View style={styles.content} testID={testID}>
      <HeroMetric
        label={heroLabel}
        value={heroValue}
        {...(!chegando && tripEtaMinutes !== undefined ? { unit: 'min' } : {})}
        testID="in-progress-hero"
      />

      <DriverInfoCard driver={driver} variant="compact" action={<RideChatButton testID="in-progress-chat" />} testID="assigned-driver-compact-card" />

      {/* Trajeto em uma linha (docs/visual-seis-regras.md): sempre visível — sem posição do
          motorista a barra fica parada e sem carrinho (`progress={null}`), nunca inventado. O selo "simulado" só aparece quando É de fato demonstração. */}
      <RouteProgressBar
        originLabel="Embarque"
        originKind="passenger"
        destinationLabel={destinationAddress ?? 'Destino'}
        destinationKind="destination"
        destinationLines={2}
        progress={tripProgressPercent !== undefined ? tripProgressPercent / 100 : null}
        testID="trip-route-progress"
      />
      {simulated && tripProgressPercent !== undefined ? <MockBadge label="trajeto e posição simulados" testID="in-progress-mock-badge" /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // Grade de 8 (docs/visual-seis-regras.md §2) — era 12.
  content: { gap: theme.spacing['4'] },
});
