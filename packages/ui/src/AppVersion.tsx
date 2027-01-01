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
 * instalada (`docs/versoes.md`), que é o que o suporte pergunta primeiro. A arte é a oficial em uma linha, com as cores
 * clareadas: o azul original some no fundo escuro. Cabe em 320 px; letra grande do celular só aumenta a versão até 1,3x.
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
        <>
          <View style={styles.divider} />
          <Text style={[styles.version, tabularNums]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
            v{version}
          </Text>
        </>
      ) : null}
    </View>
  );
}

/** Bem discreto, a pedido do dono (01/01/2027): é o menor em que o nome ainda se lê no celular. */
const LOGO_HEIGHT = 11;

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: 6,
    paddingHorizontal: theme.spacing['2'],
    paddingVertical: 3,
    borderRadius: theme.radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.role.border,
    backgroundColor: theme.role.surfaceElevated,
  },
  logo: { width: Math.round((LOGO_HEIGHT * 680) / 72), height: LOGO_HEIGHT },
  divider: { width: StyleSheet.hairlineWidth, height: 9, backgroundColor: theme.role.textSecondary },
  version: { color: theme.role.textSecondary, ...textStyle('regular', 'caption'), fontSize: 9, lineHeight: 12 },
});
