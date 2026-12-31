import { memo } from 'react';
import { Volume2, VolumeX } from 'lucide-react-native';
import { GlassIconButton, theme } from '@vuumbora/ui';

export interface VoiceToggleButtonProps {
  readonly muted: boolean;
  readonly onPress: () => void;
  readonly testID?: string;
}

/**
 * Liga/desliga a voz da navegação (`useNavigationVoice`) — flutua sobre o mapa, só no modo
 * navegação, ao lado de `RecenterButton`. Pedido do dono (31/12/2026): 44 de toque, estado para
 * leitor de tela (`aria-pressed` via `GlassIconButton`) e rótulo que diz a AÇÃO do toque, não o
 * estado atual (mesmo padrão de botão com dois rótulos trocados por estado, ex. `ToggleSwitch`).
 */
export const VoiceToggleButton = memo(function VoiceToggleButton({ muted, onPress, testID }: VoiceToggleButtonProps) {
  return (
    <GlassIconButton
      onPress={onPress}
      accessibilityLabel={muted ? 'Ligar a voz' : 'Desligar a voz'}
      toggled={!muted}
      {...(testID ? { testID } : {})}
    >
      {muted ? (
        <VolumeX size={20} color={theme.role.textPrimary} strokeWidth={1.75} />
      ) : (
        <Volume2 size={20} color={theme.role.textPrimary} strokeWidth={1.75} />
      )}
    </GlassIconButton>
  );
});
