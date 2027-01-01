import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { Camera, ClipboardList, HelpCircle, LogOut, Palette, Shield, User } from 'lucide-react-native';
import {
  AppVersion,
  Avatar,
  BottomTabBar,
  ConfirmDialog,
  DangerButton,
  InlineAlert,
  LinkButton,
  ListRow,
  LoadingSkeleton,
  MockBadge,
  NetworkBanner,
  PanelGroup,
  PanelScreen,
  THEME_LABEL,
  useThemeChoice,
  theme,
  textStyle,
} from '@vuumbora/ui';
import { buildDriverTabs } from '../../src/navigation/driverTabs';
import { useOnboarding } from '../../src/onboarding/useOnboarding';
import { useSummaryAction } from '../../src/onboarding/useSummaryAction';
import { buildChecklist, findDocument, itemStateLabel, notStartedSummary, shortStatusLabel } from '../../src/onboarding/verificationModel';
import { useDailySummary } from '../../src/components/home/useDailySummary';
import { useDriverName } from '../../src/identity/useDriverName';
import { useSession } from '../../src/session/SessionProvider';

type DevState = 'carregando' | 'erro';

function isDevState(value: string | undefined): value is DevState {
  return value === 'carregando' || value === 'erro';
}

/**
 * M13 — Perfil e documentos (motorista), sobre `docs/fichas-de-tela/M13-perfil-e-documentos.md`.
 * Substitui a M13 PROVISÓRIA da onda 2 (que o próprio arquivo mandava descartar quando esta ficha
 * existisse — `[[project_m05_onda2_painel_motorista]]`): corrige as 5 lacunas que a ficha §11
 * listava (tela provisória; "Sair" como linha; abas sem ação; nome/e-mail de exemplo; sem estado
 * do cadastro).
 *
 * Linhas por PP-15 ("sem destino real não aparece"): **Dados pessoais**, **Privacidade e
 * termos** e **Ajuda e suporte**; e, desde a fatia D6, **Cadastro e documentos** (a M03 existe e
 * serve também para manter os documentos — ficha M03 §2), com o estado vindo do servidor. Some
 * quando o cadastro não existe para a conta: aí entra o aviso "ainda não aberto" com o fato
 * público, como na Home. Forma de recebimento (D-25) e Notificações (D5) continuam de fora.
 *
 * Avatar `lg` (64pt), não os 88pt da prancha: `packages/ui` `Avatar` só tem `sm`/`md`/`lg` — pedido
 * de tamanho novo é mudança de DS, fora da zona desta fatia (mesma régua do `VehicleIconBox`/C-11
 * em `DriverTripRow`). A própria ficha já aceita 64 em 320×568 (§2), então um só tamanho em toda
 * largura simplifica sem contrariar a ficha.
 */
export default function DriverProfileScreen() {
  const { signOut, mode: sessionMode } = useSession();
  const driverName = useDriverName();
  const { ratingLine } = useDailySummary(false);
  const { view: onboarding } = useOnboarding();
  const summaryAction = useSummaryAction();
  const notStarted = onboarding.status === 'not_started' ? notStartedSummary(onboarding.reason) : undefined;
  const photoItem = onboarding.status === 'ready' ? findDocument(buildChecklist(onboarding.verification), 'profile_photo') : undefined;
  const photoUri = onboarding.status === 'ready' ? onboarding.verification.photoUrl : undefined;
  const { devEstado } = useLocalSearchParams<{ devEstado?: string }>();
  const forcedState = __DEV__ && isDevState(devEstado) ? devEstado : undefined;

  const { preference } = useThemeChoice();
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [erroSimulado, setErroSimulado] = useState(forcedState === 'erro');

  const loading = forcedState === 'carregando';
  const erro = forcedState === 'erro' ? erroSimulado : false;

  async function handleConfirmSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    await signOut(); // sempre sai localmente, mesmo sem servidor; a guarda de rota manda para /boas-vindas sozinha
    // Sem `setSigningOut(false)`/fechar o diálogo depois: a tela é desmontada pela guarda ao sair.
  }

  const tabs = buildDriverTabs('perfil');

  return (
    <>
    <PanelScreen
      title="Meu perfil"
      tabBar={<BottomTabBar flat items={tabs} activeKey="perfil" testID="driver-tab-bar" />}
      testID="perfil-screen"
    >
        {/* O estado do cadastro nesta tela vem do servidor: sem rede, o aviso diz por que ele pode estar velho. */}
        <NetworkBanner testID="perfil-network-banner" />

        {loading ? (
          <View style={styles.identityBlock} testID="perfil-carregando">
            <LoadingSkeleton variant="circle" height={56} />
            <View style={styles.identityText}>
              <LoadingSkeleton lines={2} width="60%" />
            </View>
          </View>
        ) : (
          <>
            <View style={styles.identityBlock}>
              <Avatar plain name={erro ? 'Motorista' : (driverName ?? 'Motorista')} size={56} {...(photoUri && !erro ? { imageUri: photoUri } : {})} testID="perfil-avatar" />
              <View style={styles.identityText}>
              <Text style={styles.name} numberOfLines={2}>
                {erro ? 'Motorista' : (driverName ?? 'Motorista')}
              </Text>
              <Text style={styles.rating} testID="perfil-rating">
                {ratingLine ?? '—'}
              </Text>
              </View>
            </View>

            {erro ? (
              <InlineAlert tone="danger" message="Não foi possível carregar seus dados." testID="perfil-erro">
                <LinkButton
                  label="Tentar de novo"
                  role="button"
                  align="flex-start"
                  onPress={() => setErroSimulado(false)}
                  testID="perfil-erro-tentar-de-novo"
                />
              </InlineAlert>
            ) : notStarted ? (
              <InlineAlert
                tone={notStarted.tone === 'warning' ? 'warning' : 'info'}
                title={notStarted.title}
                message={notStarted.message}
                announce={false}
                testID="perfil-registration-notice"
              >
                {notStarted.action ? (
                  <LinkButton
                    label={notStarted.action.label}
                    role="button"
                    align="flex-start"
                    onPress={() => {
                      if (notStarted.action) summaryAction.run(notStarted.action.target);
                    }}
                    testID="perfil-registration-notice-acao"
                  />
                ) : null}
              </InlineAlert>
            ) : null}
          </>
        )}

        <View style={styles.divider} />

        <PanelGroup>
          {onboarding.status === 'ready' || onboarding.status === 'error' ? (
            <ListRow
            bare
              icon={<ClipboardList size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
              label="Cadastro e documentos"
              {...(onboarding.status === 'ready' ? { value: shortStatusLabel(onboarding.verification) } : {})}
              onPress={() => router.push('/cadastro')}
              testID="perfil-row-cadastro"
            />
          ) : null}
          {photoItem ? (
            <ListRow
              bare
              icon={<Camera size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
              label="Sua foto"
              value={itemStateLabel(photoItem)}
              onPress={() => router.push('/cadastro/foto')}
              testID="perfil-row-foto"
            />
          ) : null}
          <ListRow
            bare
            icon={<User size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Dados pessoais"
            onPress={() => router.push('/perfil/dados')}
            testID="perfil-row-dados"
          />
          <ListRow
            bare
            icon={<Palette size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Aparência"
            value={THEME_LABEL[preference]}
            onPress={() => router.push('/aparencia')}
            testID="perfil-row-aparencia"
          />
          <ListRow
            bare
            icon={<Shield size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Privacidade e termos"
            onPress={() => router.push('/privacidade-e-termos')}
            testID="perfil-row-privacidade"
          />
          <ListRow
            bare
            icon={<HelpCircle size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Ajuda e suporte"
            onPress={() => router.push('/suporte')}
            testID="perfil-row-suporte"
          />
        </PanelGroup>

        <View style={styles.signOutBlock}>
          <DangerButton
            flat
            label="Sair da conta"
            icon={<LogOut size={20} color={theme.role.danger} strokeWidth={1.75} />}
            onPress={() => setConfirmVisible(true)}
            testID="perfil-sign-out-button"
          />
          {sessionMode === 'mock' ? <MockBadge label="dados de exemplo" testID="perfil-mock-badge" /> : null}
          <AppVersion version={Constants.expoConfig?.version} />
        </View>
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
        testID="perfil-sign-out-dialog"
      />
    </>
  );
}

const styles = StyleSheet.create({
  identityBlock: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'], paddingTop: theme.spacing['2'] },
  identityText: { flex: 1, gap: 2 },
  name: { color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  rating: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: theme.role.border },
  // Sair fica no fim do painel, não junto das linhas (e longe da barra de abas).
  signOutBlock: { marginTop: 'auto', gap: theme.spacing['3'], alignItems: 'stretch' },
});
