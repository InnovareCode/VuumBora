import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { EtaMetric, type EtaEstimate, MockBadge, RouteProgressBar, theme } from '@vuumbora/ui';
import { DriverInfoCard } from '../assignedDriver/DriverInfoCard';
import type { AssignedDriverInfo } from '../../data/mockDriverAssignment';
import { formatDistanceM } from '../../geo/geoFormat';
import { RideChatButton } from '../../ride/rideChat';

export interface InProgressPanelProps {
  readonly driver: AssignedDriverInfo;
  readonly destinationAddress?: string | undefined;
  /** Parte do trajeto já andada (`tripPercent`); `undefined` enquanto não chega posição do motorista. */
  readonly tripProgressPercent?: number | undefined;
  readonly tripEtaMinutes?: number | undefined;
  /** Previsão da posição real, em segundos; sem ela (demonstração), vale `tripEtaMinutes`. */
  readonly eta?: EtaEstimate | undefined;
  /** Metros que faltam até o destino. */
  readonly tripDistanceM?: number | undefined;
  /** Hora do embarque (ISO 8601). */
  readonly boardedAt?: string | undefined;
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
 */
export const InProgressPanel = memo(function InProgressPanel({
  driver,
  destinationAddress,
  tripProgressPercent,
  tripEtaMinutes,
  eta,
  tripDistanceM,
  boardedAt,
  simulated,
  testID,
}: InProgressPanelProps) {
  const estimate = useMemo(() => eta ?? (tripEtaMinutes === undefined ? null : { seconds: tripEtaMinutes * 60 }), [eta, tripEtaMinutes]);

  return (
    <View style={styles.content} testID={testID}>
      <EtaMetric label="Até o destino" distance={tripDistanceM !== undefined ? formatDistanceM(tripDistanceM) : undefined} estimate={estimate} unknown="—" leg="trip" boardedAt={boardedAt} testID="in-progress-hero" />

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

      <DriverInfoCard driver={driver} variant="compact" action={<RideChatButton testID="in-progress-chat" />} testID="assigned-driver-compact-card" />
      {simulated && tripProgressPercent !== undefined ? <MockBadge label="trajeto e posição simulados" testID="in-progress-mock-badge" /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // Grade de 8 (docs/visual-seis-regras.md §2) — era 12.
  content: { gap: theme.spacing['4'] },
});
