import { Moon, Smartphone, Sun } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { theme, type ThemePreference } from '@vuumbora/tokens';
import { InlineAlert } from './InlineAlert';
import { ListRow } from './ListRow';
import { PanelGroup } from './PanelGroup';
import { PanelScreen } from './PanelScreen';
import { THEME_LABEL, useThemeChoice } from './themePreference';
import { textStyle } from './typography';

const OPTIONS: readonly { readonly value: ThemePreference; readonly hint: string; readonly Icon: typeof Sun }[] = [
  { value: 'dark', hint: 'Padrão do VuumBora', Icon: Moon },
  { value: 'light', hint: 'Melhor de ver no sol', Icon: Sun },
  { value: 'auto', hint: 'Igual ao seu celular', Icon: Smartphone },
];

export interface AppearanceScreenProps {
  readonly onBack: () => void;
}

/** Escolha da aparência, a mesma tela nos dois apps. */
export function AppearanceScreen({ onBack }: AppearanceScreenProps) {
  const { preference, failed, choose } = useThemeChoice();
  return (
    <PanelScreen title="Aparência" onBack={onBack} testID="appearance-screen">
      <View accessibilityRole="radiogroup" accessibilityLabel="Aparência do aplicativo">
        <PanelGroup>
          {OPTIONS.map(({ value, hint, Icon }) => (
            <ListRow
              key={value}
              bare
              icon={<Icon size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
              label={THEME_LABEL[value]}
              value={hint}
              valueLines={2}
              selected={value === preference}
              onPress={() => choose(value)}
              testID={`appearance-${value}`}
            />
          ))}
        </PanelGroup>
      </View>
      {failed ? <InlineAlert tone="danger" message="Não foi possível trocar a aparência. Tente de novo." testID="appearance-error" /> : null}
      <Text style={styles.note}>Ao trocar, o aplicativo recarrega por um instante.</Text>
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  note: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
});
