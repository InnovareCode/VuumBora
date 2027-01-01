import { router } from 'expo-router';
import { CalendarDays, Hash, Mail, User } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { InlineAlert, ListRow, LoadingSkeleton, NetworkBanner, PanelGroup, PanelScreen, SecondaryButton, theme } from '@vuumbora/ui';
import { GoogleGlyph } from '../../../src/components/auth/GoogleGlyph';
import { formatCalendarDate } from '../../../src/onboarding/verificationModel';
import { useAccountSummary } from '../../../src/identity/useAccountSummary';

/**
 * M13 · "Dados pessoais" — só leitura (ficha: "nome, e-mail, ID público e data de nascimento de
 * `GET /v1/me`"). Lê `GET /v1/auth/me` de verdade (`AccountWithConsent`, `useAccountSummary`) —
 * nada aqui é mais dado de demonstração. Sem edição nesta tela — a ficha não pede (e editar
 * e-mail, por exemplo, reabriria verificação, fora do escopo aqui).
 *
 * `birthDate` é `string | null` no contrato (conta sem a coluna preenchida, ex. cadastro anterior
 * a 03/12/2026): `null` mostra "Não informado", nunca uma data inventada ou a string vazia.
 */
export default function DriverPersonalDataScreen() {
  const { state, retry } = useAccountSummary();

  return (
    <PanelScreen title="Dados pessoais" onBack={() => router.back()} testID="perfil-dados-screen">
        {/* O dado vem do servidor: sem rede, o aviso diz por que pode estar velho. */}
        <NetworkBanner testID="perfil-dados-network-banner" />

        {state.status === 'loading' ? (
          <LoadingSkeleton variant="block" height={56} lines={4} testID="perfil-dados-loading" />
        ) : state.status === 'error' ? (
          <View style={styles.errorBlock} testID="perfil-dados-error">
            <InlineAlert tone="danger" message="Não foi possível carregar seus dados." />
            <SecondaryButton flat label="Tentar de novo" onPress={retry} testID="perfil-dados-retry" />
          </View>
        ) : (
          <PanelGroup testID="perfil-dados-rows">
            <ListRow bare icon={<User size={20} color={theme.role.textSecondary} strokeWidth={1.75} />} label="Nome" value={state.account.fullName} valueLines={2} testID="perfil-dados-nome" />
            <ListRow
              bare
              icon={<Mail size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
              label="E-mail"
              value={state.account.emailVerified ? `${state.account.email} • Verificado` : state.account.email}
              valueLines={2}
              testID="perfil-dados-email"
            />
            <ListRow bare icon={<Hash size={20} color={theme.role.textSecondary} strokeWidth={1.75} />} label="ID público" value={state.account.publicId} testID="perfil-dados-id" />
            <ListRow
              bare
              icon={<CalendarDays size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
              label="Data de nascimento"
              value={state.account.birthDate ? formatCalendarDate(state.account.birthDate) : 'Não informado'}
              testID="perfil-dados-nascimento"
            />
            <ListRow
              bare
              icon={<GoogleGlyph size={20} />}
              label="Entrar com o Google"
              value={state.account.signInMethods.google ? 'Conectado' : 'Não conectado'}
              testID="perfil-dados-google"
            />
          </PanelGroup>
        )}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  errorBlock: { gap: theme.spacing['3'] },
});
