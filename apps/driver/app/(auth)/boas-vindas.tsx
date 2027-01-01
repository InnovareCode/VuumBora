import { StatusBar } from 'expo-status-bar';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import {
  AppShell,
  AppVersion,
  BrandLogo,
  InlineAlert,
  OnboardingBackground,
  PrimaryButton,
  SecondaryButton,
  theme,
  textStyle,
  tokens,
} from '@vuumbora/ui';
import { GoogleSignInButton } from '../../src/components/auth/GoogleSignInButton';
import { LegalNotice } from '../../src/components/auth/LegalNotice';
import { GOOGLE_SIGN_IN_ENABLED } from '../../src/config/featureFlags';
import { useSession } from '../../src/session/SessionProvider';

/**
 * Abertura do motorista (pedido do dono, 31/12/2026: "tão bonita quanto a do passageiro"). Mesma moldura da P01: a
 * cidade à noite no lugar do mapa, a marca grande e o painel com Google/Entrar/Criar conta. É a âncora do grupo `(auth)` e o
 * destino de quem perde a sessão, por isso sessão expirada e saída sem confirmação do servidor aparecem aqui.
 *
 * O texto só promete o que o app faz (corridas por perto, navegação, resumo do dia): nada de ganhos nem percentual.
 */
export default function WelcomeScreen() {
  const { height } = useWindowDimensions();
  const { signedOutNotice } = useSession();
  // Direção de arte §6: logo menor em telas baixas (<640pt de altura) — abre espaço
  // pro bloco de texto/CTA do rodapé não precisar rolar em 320×568.
  const compact = height < 640;

  return (
    <View style={styles.screen}>
      <OnboardingBackground />
      {/* Hora e bateria brancas sobre a foto noturna, nos dois modos. */}
      <StatusBar style="light" />
      <AppShell scroll transparent padded={false} testID="welcome-screen">
        <View style={styles.content}>
          <View style={[styles.brandBlock, compact && styles.brandBlockCompact]}>
            <BrandLogo onPhoto variant="lockup" size={compact ? 'sm' : 'lg'} />
          </View>

          <View style={styles.spacer} />

          <View style={[styles.panel, compact && styles.panelCompact]}>
            <Text style={[styles.headline, compact && styles.headlineCompact]} accessibilityRole="header">
              Dirija com o VuumBora!
            </Text>
            <Text style={styles.promise}>Receba corridas perto de você, siga a rota no próprio app e acompanhe o seu dia.</Text>
            {signedOutNotice === 'session_expired' ? (
              <InlineAlert
                tone="warning"
                title="Sua sessão expirou"
                message="Por segurança, entre de novo para continuar."
                testID="welcome-session-expired"
              />
            ) : null}
            {signedOutNotice === 'server_unconfirmed' ? (
              <InlineAlert
                tone="info"
                message="Você saiu deste aparelho. Sem conexão, não conseguimos encerrar a sessão também no servidor."
                testID="welcome-sign-out-unconfirmed"
              />
            ) : null}
            {GOOGLE_SIGN_IN_ENABLED ? (
              <View style={styles.googleBlock}>
                <GoogleSignInButton testID="welcome-google-button" />
                <View style={styles.dividerRow}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>ou</Text>
                  <View style={styles.dividerLine} />
                </View>
              </View>
            ) : null}
            <View style={[styles.actions, compact && styles.actionsCompact]}>
              <PrimaryButton
                flat
                label="Entrar"
                onPress={() => router.push('/entrar')}
                accessibilityLabel="Entrar"
                testID="welcome-login-button"
              />
              <SecondaryButton
                flat
                label="Criar conta"
                onPress={() => router.push('/criar-conta')}
                accessibilityLabel="Criar conta"
                size="prominent"
                testID="welcome-criar-conta-button"
              />
            </View>
            <LegalNotice />
            <AppVersion version={Constants.expoConfig?.version} />
          </View>
        </View>
      </AppShell>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.role.screen },
  // `AppShell.scrollFill` (flexGrow:1) já estica este `View` até a altura visível da
  // tela (bug_appshell_scroll_sem_flexgrow, 18/11/2026); o `minHeight:480` que existia
  // aqui era fora da escala de 4pt (G-01) e, medido, redundante com essa correção —
  // removido e reconferido nas 4 larguras (G-09/G-11/G-13).
  content: { flex: 1 },
  brandBlock: { alignItems: 'center', marginTop: theme.spacing['6'] },
  brandBlockCompact: { marginTop: theme.spacing['2'] },
  spacer: { flex: 1, minHeight: theme.spacing['4'] },
  panel: {
    gap: theme.spacing['3'],
    margin: theme.spacing['2'],
    padding: theme.spacing['4'],
    paddingTop: theme.spacing['6'],
    borderRadius: tokens.radius.panel,
    backgroundColor: theme.role.surface,
  },
  panelCompact: { gap: theme.spacing['2'], paddingTop: theme.spacing['4'] },
  headline: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), letterSpacing: -0.4 },
  // Escala de 4 tamanhos (docs/visual-seis-regras.md §3) — era 'title' (22, fora da escala nova).
  headlineCompact: textStyle('bold', 'body'),
  promise: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  actionsCompact: { gap: theme.spacing['2'], marginTop: theme.spacing['1'] },
  googleBlock: { gap: theme.spacing['3'], marginTop: theme.spacing['1'] },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  dividerLine: { flex: 1, height: 1, backgroundColor: theme.role.border },
  dividerText: { color: theme.role.textMuted, ...textStyle('regular', 'small') },
  actions: { gap: theme.spacing['3'], marginTop: theme.spacing['3'] },
});
