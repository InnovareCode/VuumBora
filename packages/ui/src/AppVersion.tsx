/// <reference path="./assets.d.ts" />
import { Image, StyleSheet, Text, View } from 'react-native';
import { theme } from '@vuumbora/tokens';
import developerLogo from '../assets/brand/innovarecode.png';
import { tabularNums, textStyle } from './typography';

export interface AppVersionProps {
  /** A do `app.config` (`Constants.expoConfig?.version`), que vem do `package.json` do app. */
  readonly version: string | undefined;
  readonly testID?: string;
}

/**
 * Rodapé dos apps: a marca de quem desenvolve (pedido do dono, 01/01/2027; arte oficial da versão para fundo escuro, sem
 * recolorir; discreta e sem círculo) e a versão instalada (`docs/versoes.md`), que é o que o suporte pergunta primeiro.
 */
export function AppVersion({ version, testID = 'app-version' }: AppVersionProps) {
  return (
    <View style={styles.root}>
      <Image source={developerLogo} style={styles.logo} resizeMode="contain" accessible={false} />
      <View style={styles.texts}>
        <Text style={styles.text}>Desenvolvido por InnovareCode</Text>
        {version ? (
          <Text style={[styles.text, tabularNums]} testID={testID}>
            Versão {version}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.spacing['2'] },
  logo: { width: 40, height: 25 },
  texts: { flexShrink: 1 },
  text: { color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
});
