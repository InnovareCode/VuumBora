import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme, textStyle, tabularNums } from '@vuumbora/ui';

export interface TripPointRowProps {
  readonly icon: ReactNode;
  readonly label: string;
  readonly value: string;
  readonly testID?: string;
}

/** Linha só de leitura do detalhe da corrida: disco de 40 + rótulo pequeno + valor que quebra (nunca corta). */
export const TripPointRow = memo(function TripPointRow({ icon, label, value, testID }: TripPointRowProps) {
  return (
    <View style={styles.row} testID={testID}>
      <View style={styles.icon}>{icon}</View>
      <View style={styles.text}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.value}>{value}</Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'], paddingVertical: theme.spacing['3'] },
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.role.surfaceElevated, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 },
  label: { color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
  value: { color: theme.role.textPrimary, ...textStyle('medium', 'body'), ...tabularNums },
});
