/// <reference path="./assets.d.ts" />
import { Image, StyleSheet, Text, View } from 'react-native';
import { colorScheme, theme } from '@vuumbora/tokens';
import developerLogoDark from '../assets/brand/innovarecode.png';
import developerLogoLight from '../assets/brand/innovarecode-claro.png';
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
 * original some no fundo escuro (no claro ele volta, com o cinza mais fechado). Letra grande do celular só aumenta a versão até 1,3x.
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

const developerLogo = colorScheme === 'light' ? developerLogoLight : developerLogoDark;

/** Selo, não conteúdo: pequeno e apagado para não disputar com os textos (pedido do dono). Menor que isto o nome não se lê. */
const LOGO_WIDTH = 36;

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: 6,
    paddingLeft: theme.spacing['2'],
    paddingRight: 4,
    paddingVertical: 3,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.role.surfaceElevated,
    opacity: 0.7,
  },
  logo: { width: LOGO_WIDTH, height: Math.round((LOGO_WIDTH * 187) / 325) },
  version: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: theme.radius.pill, backgroundColor: theme.role.screen },
  versionText: { color: theme.role.textSecondary, ...textStyle('semibold', 'caption'), fontSize: 8, lineHeight: 11 },
});
