import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { HelpCircle, Info, LogOut, MapPin, Palette, Settings, Shield, User } from 'lucide-react-native';
import {
  AppVersion,
  Avatar,
  ConfirmDialog,
  DangerButton,
  GlassIconButton,
  InlineAlert,
  ListRow,
  LoadingSkeleton,
  MockBadge,
  PanelGroup,
  PanelScreen,
  THEME_LABEL,
  useThemeChoice,
  SecondaryButton,
  theme,
  textStyle,
} from '@vuumbora/ui';
import { useAccountSummary } from '../../src/identity/useAccountSummary';
import { useSession } from '../../src/session/SessionProvider';
import { useRideRequestStore } from '../../src/store/useRideRequestStore';

/**
 * P13 — Meu Perfil (`docs/fichas-de-tela/P13-perfil-e-configuracoes.md`), onda 5 do padrão
 * premium. Nome, telefone/e-mail e ID público vêm de `identity.me()` de verdade (não mais
 * `MOCK_PASSENGER_PROFILE`) — ver `useAccountSummary`. A linha sob o nome é o telefone quando a
 * pessoa informou um no cadastro (opcional, D-05) e o e-mail quando não há telefone — nunca os
 * dois juntos ali (ficha §2.1); "Meus dados" mostra o conjunto completo. **PP-15 aplicada**: das
 * 7 linhas da prancha só entram as que levam a algum lugar real hoje: Meus dados (`/perfil/dados`),
 * Privacidade e termos (`/privacidade-e-termos`, que também concentra "Segurança e privacidade"
 * e "Excluir conta" — ver aquela tela), Ajuda (`/ajuda`, P14, nova nesta onda) e Sobre o
 * VuumBora (`/sobre`, nova). Lugares salvos (`/lugares`) entrou em 01/01/2027. Preferências de viagem e Notificações ficaram
 * de fora (dependem de decisões/contratos que não existem: D-08/D-09, D5) — nenhuma delas
 * mostra mais aviso de "indisponível", só não aparece (regra PP-15, decidida pelo Atlas).
 *
 * "Sair da conta" ganhou `ConfirmDialog` (lacuna #6 da ficha: o motorista já tinha, o
 * passageiro não).
 */
export default function ProfileScreen() {
  const { signOut, mode } = useSession();
  const startNewRide = useRideRequestStore((state) => state.startNewRide);
  const { state: account, retry } = useAccountSummary();
  const { preference } = useThemeChoice();
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function handleConfirmSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    startNewRide();
    await signOut(); // a tela é desmontada pela guarda ao sair; não há o que reativar depois
  }

  return (
    <>
    <PanelScreen
      title="Meu perfil"
      onBack={() => router.back()}
      rightSlot={
        <GlassIconButton onPress={() => router.push('/configuracoes')} accessibilityLabel="Abrir configurações" testID="profile-settings-button">
          <Settings size={20} color={theme.role.textPrimary} strokeWidth={1.75} />
        </GlassIconButton>
      }
      footer={
        <>
          {mode === 'mock' ? (
            <View style={styles.signOutNotice}>
              <MockBadge label="sessão simulada, sem autenticação real" />
            </View>
          ) : null}
          <DangerButton
            flat
            label="Sair da conta"
            icon={<LogOut size={18} color={theme.role.danger} strokeWidth={1.75} />}
            onPress={() => setConfirmVisible(true)}
            accessibilityLabel="Sair da conta"
            testID="profile-sign-out-button"
          />
          <AppVersion version={Constants.expoConfig?.version} />
        </>
      }
      testID="profile-screen"
    >
        {account.status === 'loading' ? (
          <View style={styles.identityBlock} testID="profile-identity-loading">
            <LoadingSkeleton variant="circle" height={56} />
            <View style={styles.identityText}>
              <LoadingSkeleton lines={2} width="60%" />
            </View>
          </View>
        ) : account.status === 'ready' ? (
          <View style={styles.identityBlock}>
            <Avatar plain name={account.account.fullName} size={56} />
            <View style={styles.identityText}>
            <Text style={styles.name} numberOfLines={2}>
              {account.account.fullName}
            </Text>
            {/* Uma linha só embaixo do nome (ficha P13 §2.1): telefone quando a pessoa informou no
                cadastro (D-05, opcional), e-mail quando não. Nunca as duas — não há espaço na
                prancha para isso, e "Meus dados" já mostra tudo. */}
            <Text style={styles.contactLine} numberOfLines={2}>
              {account.account.phone ?? account.account.email}
            </Text>
            </View>
          </View>
        ) : (
          <View style={styles.identityError} testID="profile-identity-error">
            <InlineAlert tone="danger" message="Não foi possível carregar seus dados." />
            <SecondaryButton flat label="Tentar de novo" onPress={retry} testID="profile-identity-retry" />
          </View>
        )}

        <View style={styles.divider} />

        <PanelGroup>
          <ListRow
            bare
            icon={<User size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Meus dados"
            onPress={() => router.push('/perfil/dados')}
            testID="profile-menu-my-data"
          />
          <ListRow
            bare
            icon={<MapPin size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Lugares salvos"
            onPress={() => router.push('/lugares')}
            testID="profile-menu-saved-places"
          />
          <ListRow
            bare
            icon={<Palette size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Aparência"
            value={THEME_LABEL[preference]}
            onPress={() => router.push('/aparencia')}
            testID="profile-menu-appearance"
          />
          <ListRow
            bare
            icon={<Shield size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Privacidade e termos"
            onPress={() => router.push('/privacidade-e-termos')}
            testID="profile-menu-privacy"
          />
          <ListRow
            bare
            icon={<HelpCircle size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Ajuda"
            onPress={() => router.push('/ajuda')}
            testID="profile-menu-help"
          />
          <ListRow
            bare
            icon={<Info size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Sobre o VuumBora"
            onPress={() => router.push('/sobre')}
            testID="profile-menu-about"
          />
        </PanelGroup>
    </PanelScreen>

      <ConfirmDialog
        visible={confirmVisible}
        title="Sair da conta?"
        description="Você vai precisar entrar de novo para usar o aplicativo."
        confirmLabel="Sair"
        cancelLabel="Cancelar"
        destructive
        loading={signingOut}
        onConfirm={() => void handleConfirmSignOut()}
        onCancel={() => setConfirmVisible(false)}
        testID="profile-sign-out-dialog"
      />
    </>
  );
}

const styles = StyleSheet.create({
  identityBlock: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'], paddingTop: theme.spacing['2'] },
  identityText: { flex: 1, gap: 2 },
  identityError: { gap: theme.spacing['3'] },
  name: { color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  contactLine: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: theme.role.border },
  signOutNotice: { alignItems: 'center' },
});
