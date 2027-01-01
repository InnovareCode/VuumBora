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
 * Rodapé dos apps: a marca de quem desenvolve (pedido do dono, 01/01/2027; só o símbolo,
 * discreto e sem círculo, com o azul da marca clareado porque o original some no fundo escuro) e a versão instalada (`docs/versoes.md`), que é o que o suporte pergunta primeiro.
 * Sempre uma linha: se a letra do celular for grande, o texto encolhe.
 */
export function AppVersion({ version, testID = 'app-version' }: AppVersionProps) {
  return (
    <View style={styles.root}>
      <Image source={developerLogo} style={styles.logo} resizeMode="contain" accessible={false} />
      <Text style={[styles.text, tabularNums]} numberOfLines={1} adjustsFontSizeToFit testID={testID}>
        Desenvolvido por InnovareCode{version ? ` · v${version}` : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  logo: { width: 32, height: 20 },
  text: { flexShrink: 1, color: theme.role.textSecondary, ...textStyle('regular', 'caption'), fontSize: 11, lineHeight: 14 },
});
