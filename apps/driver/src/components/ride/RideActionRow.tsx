import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Children, type ReactNode } from 'react';
import { theme } from '@vuumbora/ui';

/** Acima desta letra do aparelho os rótulos não cabem em meia largura: um botão por linha. */
const STACK_FONT_SCALE = 1.4;

/** As duas ações da corrida numa linha só, de larguras iguais (pedido do dono, 01/01/2027). */
export function RideActionRow({ children, testID }: { readonly children: ReactNode; readonly testID?: string }) {
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= STACK_FONT_SCALE;
  return (
    <View style={stacked ? styles.stacked : styles.row} testID={testID}>
      {Children.map(children, (child) => (
        <View style={stacked ? undefined : styles.cell}>{child}</View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: theme.spacing['2'] },
  stacked: { gap: theme.spacing['2'] },
  cell: { flex: 1, minWidth: 0 },
});
