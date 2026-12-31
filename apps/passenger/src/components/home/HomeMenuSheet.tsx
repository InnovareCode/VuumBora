import { memo } from 'react';
import Constants from 'expo-constants';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { Car, HelpCircle, Settings, User, X } from 'lucide-react-native';
import { AppVersion, GlassIconButton, ListRow, PanelGroup, theme, textStyle, tokens, withAlpha } from '@vuumbora/ui';

export interface HomeMenuSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly onPressTrips: () => void;
  readonly onPressProfile: () => void;
  readonly onPressSettings: () => void;
  readonly onPressHelp: () => void;
  readonly testID?: string;
}

/**
 * Menu do ☰ da Home (PP-9/D-06): troca a barra de 4 abas (uma delas, "Mensagens", sem ação —
 * `index.tsx:57-63` antes desta fatia) por um menu, como a prancha de 22/11 pede. Lista
 * recomendada na ficha P03 é "Viagens, Carteira (quando existir), Perfil, Configurações e
 * Ajuda" — Carteira (P12) ainda não tem tela nem conteúdo real, então NÃO entra aqui (G-19:
 * nunca um item que não navega para lugar nenhum). Ajuda (P14) passou a existir na onda 5 e
 * entrou.
 *
 * Sem "tocar fora fecha": mesmo motivo do `ConfirmDialog` (técnico — o scrim como `Pressable`
 * quebraria o `focusFirstDescendant` do `Modal` do react-native-web, ver
 * `packages/ui/src/ConfirmDialog.tsx`). Fecha pelo X, por Esc (`onRequestClose`, já embutido) ou
 * ao escolher um item.
 */
export const HomeMenuSheet = memo(function HomeMenuSheet({
  visible,
  onClose,
  onPressTrips,
  onPressProfile,
  onPressSettings,
  onPressHelp,
  testID,
}: HomeMenuSheetProps) {
  function handlePress(action: () => void) {
    onClose();
    action();
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent testID={testID}>
      <View style={styles.scrim}>
        <View accessibilityViewIsModal style={styles.sheetWrapper}>
          <View style={styles.sheet}>
            <View style={styles.header}>
              <Text style={styles.title} accessibilityRole="header">
                Menu
              </Text>
              <GlassIconButton onPress={onClose} accessibilityLabel="Fechar menu" testID="home-menu-close">
                <X size={20} color={theme.role.textPrimary} strokeWidth={1.75} />
              </GlassIconButton>
            </View>
            <PanelGroup>
              <ListRow
                bare
                icon={<Car size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
                label="Viagens"
                onPress={() => handlePress(onPressTrips)}
                testID="home-menu-trips"
              />
              <ListRow
                bare
                icon={<User size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
                label="Perfil"
                onPress={() => handlePress(onPressProfile)}
                testID="home-menu-profile"
              />
              <ListRow
                bare
                icon={<Settings size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
                label="Configurações"
                onPress={() => handlePress(onPressSettings)}
                testID="home-menu-settings"
              />
              <ListRow
                bare
                icon={<HelpCircle size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
                label="Ajuda"
                onPress={() => handlePress(onPressHelp)}
                testID="home-menu-help"
              />
            </PanelGroup>
            <AppVersion version={Constants.expoConfig?.version} />
          </View>
        </View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  // Painel no pé da tela, como o da corrida (raio 36, a 8 das bordas): os itens ficam ao alcance do polegar.
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: withAlpha(theme.role.screen, theme.opacity.scrim), padding: theme.spacing['2'] },
  sheetWrapper: { width: '100%', maxWidth: theme.layout.contentMaxWidth, alignSelf: 'center' },
  sheet: { borderRadius: tokens.radius.panel, backgroundColor: theme.role.surface, padding: theme.spacing['4'], gap: theme.spacing['2'] },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), letterSpacing: -0.4 },
});
