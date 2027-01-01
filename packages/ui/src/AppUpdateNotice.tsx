import { memo } from 'react';
import { Linking, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { theme } from '@vuumbora/tokens';
import { BrandLogo } from './BrandLogo';
import { InlineAlert } from './InlineAlert';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';
import { textStyle } from './typography';

export interface AppUpdateNoticeProps {
  /** A mesma forma de `AppUpdateNotice` em `@vuumbora/api-client/app-updates` (quem decide é ela). */
  readonly notice:
    | { readonly kind: 'none' }
    | { readonly kind: 'ready' }
    | { readonly kind: 'install'; readonly version: string; readonly url: string }
    | { readonly kind: 'required'; readonly ready: boolean; readonly url: string | null };
  readonly checking?: boolean;
  readonly onRestart: () => void;
  readonly onCheck: () => void;
  readonly testID?: string;
}

/**
 * Aviso de atualização da tela inicial. Discreto no painel quando há novidade; tela cheia, sem saída, só quando a versão
 * instalada é antiga demais. Instalar abre o navegador do celular: fora da loja, o Android sempre pede a confirmação.
 */
export const AppUpdateNotice = memo(function AppUpdateNotice({ notice, checking = false, onRestart, onCheck, testID = 'app-update' }: AppUpdateNoticeProps) {
  if (notice.kind === 'none') return null;

  if (notice.kind === 'required') {
    const { url } = notice;
    const action = notice.ready
      ? { label: 'Atualizar agora', onPress: onRestart }
      : url
        ? { label: 'Baixar atualização', onPress: () => void Linking.openURL(url).catch(() => undefined) }
        : { label: 'Verificar de novo', onPress: onCheck };
    return (
      <Modal visible animationType="fade" onRequestClose={() => undefined} statusBarTranslucent navigationBarTranslucent testID={`${testID}-required`}>
        <SafeAreaView style={styles.screen}>
          <ScrollView contentContainerStyle={styles.content}>
            <BrandLogo size="lg" />
            <Text style={styles.title} accessibilityRole="header">
              Atualize para continuar
            </Text>
            <Text style={styles.text}>
              {url && !notice.ready
                ? 'Esta versão não funciona mais. Baixe a nova, abra o arquivo e toque em Atualizar. Sua conta continua conectada.'
                : 'Esta versão não funciona mais. A atualização leva poucos segundos e sua conta continua conectada.'}
            </Text>
          </ScrollView>
          <View style={styles.footer}>
            <PrimaryButton label={action.label} onPress={action.onPress} loading={checking && !notice.ready && !url} testID={`${testID}-action`} />
          </View>
        </SafeAreaView>
      </Modal>
    );
  }

  const ready = notice.kind === 'ready';
  return (
    <InlineAlert
      tone="info"
      title={ready ? 'Atualização pronta' : `Versão ${notice.version} disponível`}
      message={ready ? 'O app reinicia em poucos segundos.' : 'Baixe, abra o arquivo e toque em Atualizar.'}
      testID={testID}
    >
      <SecondaryButton
        flat
        label={ready ? 'Atualizar agora' : 'Baixar atualização'}
        onPress={ready ? onRestart : () => void Linking.openURL(notice.url).catch(() => undefined)}
        testID={`${testID}-action`}
      />
    </InlineAlert>
  );
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.role.screen },
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: theme.layout.screenPadding, gap: theme.spacing['4'] },
  title: { color: theme.role.textPrimary, textAlign: 'center', ...textStyle('bold', 'title') },
  text: { color: theme.role.textSecondary, textAlign: 'center', maxWidth: theme.layout.contentMaxWidth, ...textStyle('regular', 'body') },
  footer: { padding: theme.layout.screenPadding, width: '100%', maxWidth: theme.layout.contentMaxWidth, alignSelf: 'center' },
});
