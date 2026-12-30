import { Children, Fragment, memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { theme } from '@vuumbora/tokens';

export interface PanelGroupProps {
  /** `ListRow bare`, uma por linha (valores vazios não geram divisória). */
  readonly children: ReactNode;
  readonly testID?: string;
}

/** Linhas de um painel separadas por um fio, alinhado ao texto (disco de 40 + 12 de vão), sem cartão por linha. */
export const PanelGroup = memo(function PanelGroup({ children, testID }: PanelGroupProps) {
  const rows = Children.toArray(children);
  return (
    <View testID={testID}>
      {rows.map((row, index) => (
        <Fragment key={index}>
          {index > 0 ? <View style={styles.divider} /> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 52, backgroundColor: theme.role.border },
});
