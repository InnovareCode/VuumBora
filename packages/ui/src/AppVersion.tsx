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
 * Selo do rodapé dos apps (pedido do dono, 01/01/2027): a marca de quem desenvolve, com o nome escrito, e a versão
 * instalada (`docs/versoes.md`), que é o que o suporte pergunta primeiro. Mesmo formato do selo da
 * ModaShop, que o dono escolheu: símbolo sobre o nome, versão na pastilha. As cores são as oficiais clareadas: o azul
 * original some no fundo escuro. Letra grande do celular só aumenta a versão até 1,3x.
 */
export function AppVersion({ version, testID = 'app-version' }: AppVersionProps) {
  return (
    <View
      style={styles.badge}
      accessible
      accessibilityLabel={`Desenvolvido por InnovareCode${version ? `, versão ${version}` : ''}`}
      testID={testID}
    >
      <Image source={developerLogo} style={styles.logo} resizeMode="contain" />
      {version ? (
        <View style={styles.version}>
          <Text style={[styles.versionText, tabularNums]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
            v{version}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** Bem discreto, a pedido do dono, sem o nome deixar de ser lido. */
const LOGO_WIDTH = 50;

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: theme.spacing['2'],
    paddingLeft: theme.spacing['3'],
    paddingRight: 6,
    paddingVertical: 5,
    borderRadius: theme.radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.role.border,
    backgroundColor: theme.role.surfaceElevated,
  },
  logo: { width: LOGO_WIDTH, height: Math.round((LOGO_WIDTH * 187) / 325) },
  version: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: theme.radius.pill, backgroundColor: theme.role.screen },
  versionText: { color: theme.role.textSecondary, ...textStyle('semibold', 'caption'), fontSize: 9, lineHeight: 12 },
});
