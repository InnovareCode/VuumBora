import { router } from 'expo-router';
import { FileText, ShieldCheck, Trash2 } from 'lucide-react-native';
import { ListRow, PanelGroup, PanelScreen, theme } from '@vuumbora/ui';

/**
 * M13 · "Privacidade e termos" — Termos de Uso e Política de Privacidade (reaproveita
 * `LegalDocumentScreen`, o mesmo componente/texto da criação da conta, com `backFallback`
 * apontando pra ESTA tela em vez de `/criar-conta`) + "Excluir conta" (leva a `/excluir-conta`,
 * fluxo real — `identity.deleteAccount`, igual ao da P13 do passageiro).
 */
export default function DriverPrivacyAndTermsScreen() {
  return (
    <PanelScreen title="Privacidade e termos" onBack={() => router.back()} testID="privacidade-e-termos-screen">
        <PanelGroup>
          <ListRow
            bare
            icon={<FileText size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Termos de uso"
            onPress={() => router.push('/privacidade-e-termos/termos')}
            testID="privacidade-e-termos-row-termos"
          />
          <ListRow
            bare
            icon={<ShieldCheck size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Política de Privacidade"
            onPress={() => router.push('/privacidade-e-termos/privacidade')}
            testID="privacidade-e-termos-row-privacidade"
          />
          <ListRow
            bare
            icon={<Trash2 size={20} color={theme.role.danger} strokeWidth={1.75} />}
            tone="danger"
            label="Excluir conta"
            onPress={() => router.push('/excluir-conta')}
            testID="privacidade-e-termos-row-excluir"
          />
        </PanelGroup>
    </PanelScreen>
  );
}
