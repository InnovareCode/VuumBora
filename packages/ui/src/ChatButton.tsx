import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MessageCircle } from 'lucide-react-native';
import { theme } from '@vuumbora/tokens';
import { GlassIconButton } from './GlassIconButton';
import { tabularNums, textStyle } from './typography';

export interface ChatButtonProps {
  /** Com quem: "motorista" ou "passageiro". */
  readonly withWhom: string;
  readonly unread: number;
  readonly onPress: () => void;
  readonly testID?: string;
}

/** Abre a conversa da corrida. O número amarelo conta as mensagens por ler. */
export const ChatButton = memo(function ChatButton({ withWhom, unread, onPress, testID }: ChatButtonProps) {
  const label = `Mensagens com o ${withWhom}${unread > 0 ? `, ${unread} ${unread === 1 ? 'nova' : 'novas'}` : ''}`;
  return (
    <View>
      <GlassIconButton onPress={onPress} accessibilityLabel={label} {...(testID ? { testID } : {})}>
        <MessageCircle size={20} color={unread > 0 ? theme.role.ctaBackground : theme.role.textPrimary} strokeWidth={1.75} />
      </GlassIconButton>
      {unread > 0 ? (
        <View style={styles.badge} pointerEvents="none" {...(testID ? { testID: `${testID}-novas` } : {})}>
          {/* O número não cresce com a letra do aparelho: a bolinha cobriria o ícone. O rótulo lido em voz alta já diz quantas. */}
          <Text style={styles.count} allowFontScaling={false}>
            {unread > 9 ? '9+' : unread}
          </Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: theme.spacing['1'],
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.role.ctaBackground,
  },
  count: { color: theme.role.ctaText, ...textStyle('bold', 'caption'), ...tabularNums },
});
