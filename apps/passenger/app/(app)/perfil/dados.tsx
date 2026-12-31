import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Hash, Mail, Phone, User } from 'lucide-react-native';
import { InlineAlert, ListRow, LoadingSkeleton, PanelGroup, PanelScreen, SecondaryButton, theme } from '@vuumbora/ui';
import { GoogleGlyph } from '../../../src/components/auth/GoogleGlyph';
import { useAccountSummary } from '../../../src/identity/useAccountSummary';

/**
 * `/perfil/dados` — "Meus dados" (ficha P13 §2.1, linha "Meus dados"), só LEITURA: edição
 * depende de `PATCH /v1/me`, que não existe no contrato ainda (ficha). Mostra o que `GET /me`
 * de verdade devolve: nome completo, e-mail (com "Verificado" quando `emailVerified`),
 * telefone e ID público. Data de nascimento continua de fora — não está em `AccountWithConsent`
 * (pendência separada, não inventada aqui).
 */
export default function MyDataScreen() {
  const { state, retry } = useAccountSummary();

  return (
    <PanelScreen title="Meus dados" onBack={() => router.back()} testID="my-data-screen">
        {state.status === 'loading' ? (
          <LoadingSkeleton variant="block" height={56} lines={2} testID="my-data-loading" />
        ) : state.status === 'error' ? (
          <View style={styles.errorBlock} testID="my-data-error">
            <InlineAlert tone="danger" message="Não foi possível carregar seus dados." />
            <SecondaryButton flat label="Tentar de novo" onPress={retry} testID="my-data-retry" />
          </View>
        ) : (
          <PanelGroup testID="my-data-list">
            <ListRow bare icon={<NameGlyph />} label="Nome completo" value={state.account.fullName} valueLines={2} testID="my-data-name" />
            <ListRow
              bare
              icon={<MailGlyph />}
              label="E-mail"
              value={state.account.emailVerified ? `${state.account.email} • Verificado` : state.account.email}
              valueLines={2}
              testID="my-data-email"
            />
            {/* Telefone é opcional (D-05): `phone === null` é estado legítimo, não erro — mostra
                "Não informado" em vez de deixar a linha sem valor nenhum ou exibir "null". */}
            <ListRow bare icon={<PhoneGlyph />} label="Telefone" value={state.account.phone ?? 'Não informado'} testID="my-data-phone" />
            <ListRow bare icon={<IdGlyph />} label="ID público" value={state.account.publicId} testID="my-data-public-id" />
            {/* Login com Google (fatia L1): só leitura aqui — desconectar é a fatia opcional G7. */}
            <ListRow
              bare
              icon={<GoogleGlyph size={20} />}
              label="Entrar com o Google"
              value={state.account.signInMethods.google ? 'Conectado' : 'Não conectado'}
              testID="my-data-google"
            />
          </PanelGroup>
        )}
    </PanelScreen>
  );
}

// Ícones triviais: só a cor-padrão de ícone de linha (`textSecondary`, D-30).
function NameGlyph() {
  return <User size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
}
function MailGlyph() {
  return <Mail size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
}
function PhoneGlyph() {
  return <Phone size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
}
function IdGlyph() {
  return <Hash size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
}

const styles = StyleSheet.create({
  errorBlock: { gap: theme.spacing['3'] },
});
