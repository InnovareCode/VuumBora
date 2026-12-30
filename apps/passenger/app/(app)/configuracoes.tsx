import { router } from 'expo-router';
import { Shield, Trash2 } from 'lucide-react-native';
import { ListRow, PanelGroup, PanelScreen, theme } from '@vuumbora/ui';

/**
 * P13b — Configurações (`docs/fichas-de-tela/P13-perfil-e-configuracoes.md` §2.2), onda 5 do
 * padrão premium. As lacunas da ficha eram todas de ENFEITE (chave que não liga nada de
 * verdade): Notificações e "Receber promoções" dependem de decisão/contrato que não existe
 * (push D5, consentimento de marketing D-15); "Localização em tempo real" dependia de
 * `expo-location`, que não está integrado no app (sem permissão real para refletir — reportado
 * como pendência, não fabricado); Tema e Idioma tinham UMA opção cada, sem alternativa real;
 * "Limpar cache" não apagava nada. Nenhuma delas é real hoje, então nenhuma entra (PP-15).
 * Resultado: a tela fica com só "Privacidade e termos" e "Excluir conta" — a própria ficha já
 * previa isso ("Prefiro vazia e verdadeira") e recomendava manter as duas telas separadas.
 */
export default function SettingsScreen() {
  return (
    <PanelScreen title="Configurações" onBack={() => router.back()} testID="settings-screen">
      <PanelGroup>
        <ListRow
          bare
          icon={<Shield size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label="Privacidade e termos"
          onPress={() => router.push('/privacidade-e-termos')}
          testID="settings-privacy"
        />
        <ListRow
          bare
          tone="danger"
          icon={<Trash2 size={20} color={theme.role.danger} strokeWidth={1.75} />}
          label="Excluir conta"
          onPress={() => router.push('/excluir-conta')}
          accessibilityLabel="Excluir conta, abre a explicação"
          testID="settings-delete-account"
        />
      </PanelGroup>
    </PanelScreen>
  );
}
