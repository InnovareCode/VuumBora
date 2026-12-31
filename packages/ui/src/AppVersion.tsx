import { StyleSheet, Text } from 'react-native';
import { theme } from '@vuumbora/tokens';
import { tabularNums, textStyle } from './typography';

export interface AppVersionProps {
  /** A do `app.config` (`Constants.expoConfig?.version`), que vem do `package.json` do app. */
  readonly version: string | undefined;
  readonly testID?: string;
}

/** Rodapé com a versão instalada (`docs/versoes.md`): é o que o suporte pergunta primeiro. Sem número, não aparece. */
export function AppVersion({ version, testID = 'app-version' }: AppVersionProps) {
  if (!version) return null;
  return (
    <Text style={[styles.text, tabularNums]} testID={testID}>
      Versão {version}
    </Text>
  );
}

const styles = StyleSheet.create({
  text: { color: theme.role.textSecondary, textAlign: 'center', ...textStyle('regular', 'small') },
});
