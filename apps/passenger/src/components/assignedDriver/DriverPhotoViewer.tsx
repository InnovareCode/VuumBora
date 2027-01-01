import { memo } from 'react';
import { Image, Modal, StyleSheet, Text, View } from 'react-native';
import { X } from 'lucide-react-native';
import { GlassIconButton, theme, textStyle, tabularNums } from '@vuumbora/ui';
import type { AssignedDriverInfo } from '../../data/mockDriverAssignment';

export interface DriverPhotoViewerProps {
  readonly visible: boolean;
  readonly driver: AssignedDriverInfo;
  readonly onClose: () => void;
  readonly testID?: string;
}

/**
 * Foto do motorista em tela cheia (`docs/contrato-foto-motorista.md` §Passageiro): conferência de
 * identidade ANTES de entrar no carro — por isso nome, modelo, cor e placa ficam junto da foto
 * grande, não só a imagem sozinha. Mesmo padrão de `Modal`/scrim/`accessibilityViewIsModal` do
 * `ConfirmDialog`/`HomeMenuSheet` (armadilha de foco e devolução de foco já embutidas no `Modal` do
 * react-native-web — nada de foco próprio aqui). Fecha pelo X, por Esc (`onRequestClose`) ou
 * reabrindo a própria foto (sem "tocar fora fecha": mesmo motivo técnico do `ConfirmDialog`).
 */
export const DriverPhotoViewer = memo(function DriverPhotoViewer({ visible, driver, onClose, testID }: DriverPhotoViewerProps) {
  const vehicle = [driver.vehicleModel, driver.vehicleColor].filter(Boolean).join(' · ');

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent testID={testID}>
      <View style={styles.scrim}>
        <View accessibilityViewIsModal style={styles.content}>
          <View style={styles.closeRow}>
            <GlassIconButton onPress={onClose} accessibilityLabel="Fechar foto do motorista" {...(testID ? { testID: `${testID}-close` } : {})}>
              <X size={20} color={theme.role.textPrimary} strokeWidth={1.75} />
            </GlassIconButton>
          </View>
          <Image
            source={{ uri: driver.photoUri }}
            style={styles.photo}
            accessibilityIgnoresInvertColors
            accessibilityLabel={`Foto de ${driver.name}`}
            {...(testID ? { testID: `${testID}-photo` } : {})}
          />
          <Text style={styles.name} accessibilityRole="header">
            {driver.name}
          </Text>
          {vehicle ? <Text style={styles.vehicle}>{vehicle}</Text> : null}
          <Text style={[styles.plate, tabularNums]}>{driver.plate}</Text>
        </View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: theme.role.screen,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.layout.screenPadding,
  },
  content: { alignItems: 'center', gap: theme.spacing['2'], width: '100%' },
  closeRow: { alignSelf: 'flex-end', marginBottom: theme.spacing['2'] },
  // Ocupa a largura da tela: é para reconhecer um rosto na rua. O teto segura em tela larga.
  photo: { width: '100%', maxWidth: 360, aspectRatio: 1, borderRadius: theme.radius.xl, marginBottom: theme.spacing['3'], backgroundColor: theme.role.surface },
  name: { color: theme.role.textPrimary, ...textStyle('bold', 'subtitle'), textAlign: 'center' },
  vehicle: { color: theme.role.textSecondary, ...textStyle('regular', 'body'), textAlign: 'center' },
  plate: { color: theme.role.textSecondary, ...textStyle('semibold', 'body'), letterSpacing: 1, textAlign: 'center' },
});
