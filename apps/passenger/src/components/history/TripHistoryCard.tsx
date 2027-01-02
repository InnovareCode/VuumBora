import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Car } from 'lucide-react-native';
import { PressableScale, focusRingStyle, tabularNums, textStyle, theme, useKeyboardFocusRing, useLargeText } from '@vuumbora/ui';

/** Terminal da `PassengerTripHistoryEntry` (`TripStatus` inteiro é mais amplo; `history()` só devolve estes três). */
export type TripHistoryCardStatus = 'completed' | 'cancelled' | 'failed';

export interface TripHistoryCardProps {
  readonly destinationLabel: string;
  readonly dateLabel: string;
  readonly amountLabel: string;
  readonly status: TripHistoryCardStatus;
  readonly onPress: () => void;
  readonly testID?: string;
}

const STATUS_LABEL: Record<TripHistoryCardStatus, string> = {
  completed: 'Concluída',
  cancelled: 'Cancelada',
  /** Busca terminou sem motorista (`TripFailureReason: 'no_driver_found'`). */
  failed: 'Sem motorista',
};

/**
 * Linha de viagem do histórico (P11), dentro do painel (`docs/layout-mapa-painel.md`): destino e valor na 1ª linha, data e
 * situação na 2ª. A situação só ganha cor quando a viagem NÃO aconteceu; "Concluída" é o esperado e fica neutra.
 */
export const TripHistoryCard = memo(function TripHistoryCard({
  destinationLabel,
  dateLabel,
  amountLabel,
  status,
  onPress,
  testID,
}: TripHistoryCardProps) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const { lines } = useLargeText();
  const statusLabel = STATUS_LABEL[status];

  return (
    <PressableScale
      {...focusProps}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Viagem para ${destinationLabel}, ${dateLabel}, ${amountLabel}, ${statusLabel}`}
      style={[styles.outer, focusVisible && FOCUS_RING]}
      testID={testID}
    >
      {({ pressed }) => (
        <View style={[styles.row, pressed && styles.pressed]}>
          <View style={styles.disc}>
            <Car size={20} color={theme.role.textSecondary} strokeWidth={1.75} />
          </View>
          <View style={styles.content}>
            <View style={styles.line}>
              <Text style={styles.destination} numberOfLines={lines(2)}>
                {destinationLabel}
              </Text>
              <Text style={styles.amount}>{amountLabel}</Text>
            </View>
            <Text style={styles.date}>
              {dateLabel}
              {' · '}
              <Text style={status === 'completed' ? undefined : styles.notCompleted}>{statusLabel}</Text>
            </Text>
          </View>
        </View>
      )}
    </PressableScale>
  );
});

const FOCUS_RING = focusRingStyle('outside', theme.radius.lg);

const styles = StyleSheet.create({
  outer: { marginHorizontal: -theme.spacing['2'] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['3'],
    minHeight: 72,
    borderRadius: theme.radius.lg,
    paddingHorizontal: theme.spacing['2'],
    paddingVertical: theme.spacing['3'],
  },
  pressed: { backgroundColor: theme.role.surfaceElevated },
  disc: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.role.surfaceElevated, alignItems: 'center', justifyContent: 'center' },
  content: { flex: 1, gap: 2 },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: theme.spacing['3'] },
  destination: { flex: 1, color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  amount: { color: theme.role.textPrimary, ...textStyle('semibold', 'body'), ...tabularNums },
  date: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  notCompleted: { color: theme.role.danger },
});
