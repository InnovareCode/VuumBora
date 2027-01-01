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
 * P01 — Boas-vindas (VuumBora_Claude_Design_System/referencias/premium/passageiro/
 * P01-boas-vindas.webp). Primeira tela de entrada do passageiro: marca, promessa
 * curta, Entrar/Cadastrar e o aviso de termos (com os dois documentos a um toque). Os
 * botões levam às telas de login/cadastro; sessão expirada ou saída sem confirmação do
 * servidor aparecem aqui como aviso (a guarda de `app/_layout.tsx` traz a pessoa para cá).
 *
 * Layout "mapa e painel" (`docs/layout-mapa-painel.md`): a foto faz o papel do mapa e o texto com os botões mora no
 * painel (raio 36, a 8 das bordas). O fundo sólido do painel dispensa o scrim que o título precisava sobre a foto.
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
              Bem-vindo ao VuumBora!
            </Text>
            <Text style={styles.promise}>Sua mobilidade urbana com mais praticidade, segurança e economia.</Text>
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
                onPress={() => router.push('/login')}
                accessibilityLabel="Entrar"
                testID="welcome-login-button"
              />
              <SecondaryButton
                flat
                label="Cadastrar"
                onPress={() => router.push('/cadastro')}
                accessibilityLabel="Cadastrar"
                size="prominent"
                testID="welcome-cadastro-button"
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
