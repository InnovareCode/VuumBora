import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { Building2, FileText } from 'lucide-react-native';
import { BrandLogo, ListRow, PanelGroup, PanelScreen, theme, textStyle, tabularNums } from '@vuumbora/ui';

const COMPANY_NAME = 'Innovare Code';
// CNPJ é dado público de identificação da empresa (nunca segredo): `docs/decisoes-do-dono.md`,
// "Identificação da empresa" (18/11/2026). Cidade: "a confirmar" no mesmo registro — não
// aparece aqui até ser confirmada (nenhum texto fica melhor com um placeholder).
const COMPANY_CNPJ = '09.813.446/0001-00';

/** `/sobre` — Sobre o VuumBora (ficha P13 §2.1, linha "Sobre o VuumBora"): versão do app e
 * empresa responsável (`docs/decisoes-do-dono.md`), com os mesmos links de "Privacidade e
 * termos". Tela nova. */
export default function AboutScreen() {
  const version = Constants.expoConfig?.version ?? '—';

  return (
    <PanelScreen title="Sobre o VuumBora" onBack={() => router.back()} testID="about-screen">
        <View style={styles.logoBlock}>
          <BrandLogo size="md" />
          <Text style={[styles.version, tabularNums]} testID="about-version">
            Versão {version}
          </Text>
        </View>

        <PanelGroup>
          <ListRow
            bare
            icon={<Building2 size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label={COMPANY_NAME}
            value={`Empresa responsável, CNPJ ${COMPANY_CNPJ}`}
            valueLines={2}
            testID="about-company-card"
          />
          <ListRow
            bare
            icon={<FileText size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Termos de Uso e Política de Privacidade"
            onPress={() => router.push('/privacidade-e-termos')}
            testID="about-legal-row"
          />
        </PanelGroup>
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  logoBlock: { alignItems: 'center', gap: theme.spacing['2'], paddingVertical: theme.spacing['4'] },
  version: { color: theme.role.textSecondary, ...textStyle('medium', 'small') },
});
