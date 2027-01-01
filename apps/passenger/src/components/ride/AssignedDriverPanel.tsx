import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { TripId } from '@vuumbora/domain';
import { HeroMetric, MockBadge, RouteProgressBar, useRouteProgress, theme, textStyle, tabularNums } from '@vuumbora/ui';
import { DriverInfoCard } from '../assignedDriver/DriverInfoCard';
import { DriverMismatchAction } from './DriverMismatchAction';
import type { AssignedDriverInfo } from '../../data/mockDriverAssignment';
import { RideChatButton } from '../../ride/rideChat';
import { formatDistanceM } from '../../geo/geoFormat';
import { formatElapsedClock } from '../../utils/time';

export type AssignedDriverSubphase = 'driver_assigned' | 'driver_en_route' | 'driver_arrived';

export interface AssignedDriverPanelProps {
  readonly subphase: AssignedDriverSubphase;
  readonly driver: AssignedDriverInfo;
  readonly pickupEtaMinutes?: number | undefined;
  /** Metros que faltam até o embarque (posição real); ausente = não aparece. */
  readonly pickupDistanceM?: number | undefined;
  /** Endereço de embarque (rótulo da ponta direita do trajeto); ausente = o trajeto não aparece. */
  readonly pickupAddress?: string | undefined;
  /** Id da corrida — só para resetar a base do `useRouteProgress` quando o trecho de embarque muda. */
  readonly tripId?: string | undefined;
  readonly waitingSeconds: number;
  /** `passengerRide.mode === 'mock'` (M5/C9) — só então o motorista é de demonstração; em `http` é real. */
  readonly simulated: boolean;
  /**
   * PIN de embarque (D-12, decidido pelo dono em 22/11/2026): `PassengerTripSnapshot.pickupCode`,
   * que o contrato só entrega de `driver_assigned` a `driver_arrived`. Nunca fabricado aqui: sem
   * valor, o bloco do código não aparece (mesma regra da PP-15, "sem destino real não entra").
   */
  readonly embarkCode?: string | undefined;
  readonly testID?: string;
}

const SUBPHASE_LABEL: Record<AssignedDriverSubphase, string> = {
  driver_assigned: 'Motorista encontrado',
  driver_en_route: 'Motorista a caminho',
  driver_arrived: 'Seu motorista chegou',
};

// Sem código de embarque disponível (fallback raro): o valor grande não repete a placa — ela já
// está na pastilha do `DriverInfoCard`, logo abaixo (achado do dono, 31/12/2026: "placa duas vezes").
function headline(subphase: AssignedDriverSubphase, pickupEtaMinutes: number | undefined): string {
  if (subphase === 'driver_arrived') return 'Chegou';
  if (pickupEtaMinutes === undefined) return 'Chegando ao embarque';
  if (pickupEtaMinutes <= 0) return 'Chega em menos de 1 min';
  return `Chega em ${pickupEtaMinutes} min`;
}

/**
 * Painel da P08 (ficha §2/§3/§5) — motorista atribuído, nas 3 subfases (atribuído → a caminho →
 * chegou) num layout só, que só muda a linha de cima e o N2 (ficha: "Três subfases, um
 * layout"). A distância até o embarque vem da posição real do
 * motorista (`tripEta.ts`); sem ela, não aparece — nunca fabricada aqui.
 *
 * Falar com o motorista é pela conversa da corrida (`rideChat.ts`), sem mostrar telefone a ninguém. Ligar continua
 * fora: um botão sem ação real é pior que nenhum (G-19).
 *
 * `embarkCode` (D-12): vem de `snapshot.pickupCode` pela store; o bloco só aparece na chegada do
 * motorista, quando o passageiro precisa dizer o código.
 *
 * "Ligar 190" e "Cancelar corrida" NÃO moram aqui — `corrida.tsx` os renderiza no rodapé fixo
 * (`FooterActions`) da tela inteira, não dentro do conteúdo que rola. Achado da Íris (onda 4):
 * com o bloco do código de embarque, os dois ficavam abaixo da dobra em 320–390px no estado
 * "chegou" — fora do rodapé fixo, "visível sem rolar" dependia da altura do conteúdo acima.
 */
export const AssignedDriverPanel = memo(function AssignedDriverPanel({
  subphase,
  driver,
  pickupEtaMinutes,
  pickupDistanceM,
  pickupAddress,
  tripId,
  waitingSeconds,
  embarkCode,
  simulated,
  testID,
}: AssignedDriverPanelProps) {
  const arrived = subphase === 'driver_arrived';
  const distanceSuffix = !arrived && pickupDistanceM !== undefined ? ` · a ${formatDistanceM(pickupDistanceM)} de você` : '';
  // Trajeto em uma linha (docs/visual-seis-regras.md): a base zera a cada trecho de embarque
  // (tripId muda a cada corrida); some na chegada (a barra cheia não ajudaria em nada ali).
  const pickupProgress = useRouteProgress(pickupDistanceM ?? null, tripId ? `${tripId}:pickup` : null);

  return (
    <View style={styles.content} testID={testID}>
      {/* O número que manda na tela (docs/visual-seis-regras.md §1): minutos até chegar — e, na
          chegada, o código de embarque (é o que a pessoa precisa resolver primeiro, achado da
          Íris onda 4: o cartão do motorista, já visto nas subfases anteriores, pode ficar mais
          abaixo sem prejuízo). */}
      {arrived && embarkCode ? (
        <HeroMetric
          label={SUBPHASE_LABEL.driver_arrived}
          value={embarkCode.split('').join('  ')}
          valueAccessibilityLabel={`Código de embarque ${embarkCode.split('').join(' ')}`}
          footnote={<Text style={styles.embarkHint}>Diga ao motorista antes de entrar no carro.</Text>}
          testID="embark-code-hero"
        />
      ) : (
        <HeroMetric
          label={`${SUBPHASE_LABEL[subphase]}${distanceSuffix}`}
          value={arrived ? headline(subphase, pickupEtaMinutes) : pickupEtaMinutes === undefined ? '—' : pickupEtaMinutes <= 0 ? '<1' : String(pickupEtaMinutes)}
          {...(!arrived && pickupEtaMinutes !== undefined ? { unit: 'min' } : {})}
          testID="pickup-eta-hero"
        />
      )}

      {arrived ? (
        <Text style={styles.waiting}>
          Aguardando você há <Text style={tabularNums}>{formatElapsedClock(waitingSeconds)}</Text>
        </Text>
      ) : pickupAddress ? (
        <RouteProgressBar
          originLabel="Motorista"
          destinationLabel={pickupAddress}
          destinationKind="passenger"
          destinationLines={2}
          progress={pickupProgress}
          testID="pickup-route-progress"
        />
      ) : null}

      <DriverInfoCard driver={driver} action={<RideChatButton testID="assigned-driver-chat" />} testID="assigned-driver-card" />

      <DriverMismatchAction tripId={tripId as TripId | undefined} testID="driver-mismatch-action" />

      {simulated ? <MockBadge label="corrida simulada" testID="assigned-driver-mock-badge" /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // Grade de 8 (docs/visual-seis-regras.md §2) — era 12.
  content: { gap: theme.spacing['4'] },
  waiting: { color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
  embarkHint: { color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
});
