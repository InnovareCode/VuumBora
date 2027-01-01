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
 * Rodapé dos apps: a marca de quem desenvolve (pedido do dono, 01/01/2027; só o símbolo oficial, sem recolorir;
 * discreta e sem círculo, porque o nome já está escrito ao lado) e a versão instalada (`docs/versoes.md`), que é o que o suporte pergunta primeiro.
 */
export function AppVersion({ version, testID = 'app-version' }: AppVersionProps) {
  return (
    <View style={styles.root}>
      {version ? (
        <Text style={[styles.text, tabularNums]} testID={testID}>
          Versão {version}
        </Text>
      ) : null}
      <View style={styles.developer}>
        <Image source={developerLogo} style={styles.logo} resizeMode="contain" accessible={false} />
        <Text style={styles.text}>Desenvolvido por InnovareCode</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'center', gap: 2 },
  developer: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['1'] },
  logo: { width: 22, height: 14 },
  text: { flexShrink: 1, color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
});
