import { memo } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { CircleX, Headphones, Map, Siren } from 'lucide-react-native';
import { InlineAlert, ListRow, PanelGroup, SecondaryButton, theme, tokens, withAlpha } from '@vuumbora/ui';
import type { SafetyAlertState } from '../../ride/useSafetyAlert';

export interface MoreOptionsSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  /** Omitido = linha não aparece (M09: cancelar não é permitido depois de `in_progress`, D-33). */
  readonly onCancelRide?: () => void;
  /** PP-11: "Ligar 190", em toda a corrida. A folha fica aberta para mostrar, na volta do discador, se a central recebeu. */
  readonly onEmergencyCall: () => void;
  readonly safetyAlert: SafetyAlertState;
  /** O aparelho não abriu o discador. */
  readonly dialerFailed: boolean;
  readonly onSupport: () => void;
  /**
   * F4: reserva do modo navegação — abre o Waze/Google Maps (`openNavigation`). "Navegar" virou a entrada do
   * modo DENTRO do app (`docs/plano-navegacao-no-app.md` §3, "vira opção secundária... vai para Mais opções");
   * omitido = linha não aparece (ex.: sem endereço ainda carregado).
   */
  readonly onOpenExternalNav?: () => void;
  readonly testID?: string;
}

/**
 * "Mais opções" (M07/M08/M09, `⋯` no cabeçalho) — painel local sem arrastar, mesmo padrão já usado
 * em P05/M07 (`role.surface` + `elevation.3` + `radius.xxl` + `layout.sheetHandle{Width,Height}`,
 * sem o `BottomSheet`/C-02 de verdade, que ainda não existe em `packages/ui`). Sem "tocar fora
 * fecha" (mesma decisão do `ConfirmDialog`: o scrim é um `View` sem toque, Esc/voltar fecham pelo
 * `onRequestClose` embutido do `Modal` do RNW).
 */
export const MoreOptionsSheet = memo(function MoreOptionsSheet({
  visible,
  onClose,
  onCancelRide,
  onEmergencyCall,
  safetyAlert,
  dialerFailed,
  onSupport,
  onOpenExternalNav,
  testID,
}: MoreOptionsSheetProps) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent testID={testID}>
      <View style={styles.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} tabIndex={-1} />
        <View style={styles.sheet} accessibilityViewIsModal>
          {dialerFailed ? <InlineAlert tone="warning" message="Não foi possível iniciar a ligação neste aparelho." testID="mais-opcoes-sem-ligacao" /> : null}
          {safetyAlert === 'sent' ? (
            <InlineAlert tone="success" title="A VuumBora recebeu seu alerta." message="Para socorro imediato, fale com o 190." testID="alerta-recebido" />
          ) : null}
          {safetyAlert === 'failed' ? (
            <InlineAlert tone="warning" title="A VuumBora não recebeu seu alerta." message="Fale com o 190. Toque de novo em Ligar 190 para tentar avisar." testID="alerta-falhou" />
          ) : null}
          <PanelGroup>
            <ListRow bare tone="danger" icon={<Siren size={20} color={theme.role.danger} strokeWidth={1.75} />} label="Ligar 190" onPress={onEmergencyCall} testID="mais-opcoes-190" />
            {onOpenExternalNav ? (
              <ListRow
                bare
                icon={<Map size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
                label="Abrir no Waze ou Google Maps"
                onPress={onOpenExternalNav}
              />
            ) : null}
            <ListRow bare icon={<Headphones size={20} color={theme.role.textSecondary} strokeWidth={1.75} />} label="Suporte" onPress={onSupport} />
            {onCancelRide ? (
              <ListRow bare tone="danger" icon={<CircleX size={20} color={theme.role.danger} strokeWidth={1.75} />} label="Cancelar corrida" onPress={onCancelRide} />
            ) : null}
          </PanelGroup>
          <SecondaryButton flat label="Fechar" onPress={onClose} {...(testID ? { testID: `${testID}-fechar` } : {})} />
        </View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: withAlpha(theme.role.screen, theme.opacity.scrim),
    justifyContent: 'flex-end',
    alignItems: 'center',
    padding: theme.spacing['2'],
  },
  sheet: {
    width: '100%',
    maxWidth: theme.layout.contentMaxWidth,
    backgroundColor: theme.role.surface,
    borderRadius: tokens.radius.panel,
    padding: theme.spacing['4'],
    gap: theme.spacing['3'],
  },
});
