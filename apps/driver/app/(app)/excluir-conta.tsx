import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { ApiError } from '@vuumbora/api-client';
import {
  ConfirmDialog,
  DangerButton,
  InlineAlert,
  LinkButton,
  LoadingSkeleton,
  PanelScreen,
  PasswordInput,
  SecondaryButton,
  theme,
  textStyle,
  type TextInputHandle,
} from '@vuumbora/ui';
import { messageForCancelled } from '../../src/auth/googleSignInNativeOutcome';
import { googleSignInPort } from '../../src/auth/googleSignInPort';
import { describeGoogleReauthError } from '../../src/identity/googleAuthErrors';
import { identity } from '../../src/identity/identityClient';
import { safeCall } from '../../src/identity/safeCall';
import { useAccountSummary } from '../../src/identity/useAccountSummary';
import { useFocusAfterRender } from '../../src/lib/focusAfterRender';

interface DeleteErrorView {
  readonly message: string;
  /** `true`: o erro é da SENHA (campo); `false`: aviso geral acima do botão. */
  readonly field: boolean;
}

function describePasswordError(error: ApiError): DeleteErrorView {
  if (error.code === 'wrong_password') return { message: 'Senha incorreta.', field: true };
  switch (error.kind) {
    case 'network':
      return { message: 'Sem conexão com a internet. Confira sua rede e tente de novo.', field: false };
    case 'rate_limited':
      return { message: 'Muitas tentativas. Aguarde um pouco antes de tentar de novo.', field: false };
    case 'unavailable':
      return { message: 'O serviço está indisponível no momento. Tente de novo em instantes.', field: false };
    default:
      return { message: 'Algo deu errado. Tente de novo.', field: false };
  }
}

/**
 * `/excluir-conta` — tela de explicação + reautenticação + confirmação (ficha P13 §2.2: "toque
 * → tela de explicação → `ConfirmDialog destructive` → `POST /v1/me/deletion`"). O contrato
 * REAL (`identity.deleteAccount`, `packages/api-client/src/identity/client.ts`) é mais simples
 * do que a ficha supunha: um `POST` só, sem fila nem `scheduledFor`.
 *
 * Login com Google (fatia L1, `docs/plano-login-google.md` §1/§3 regra 4): "reautenticar" agora
 * significa SENHA **ou** GOOGLE RECENTE. Quem só tem Google (`signInMethods.password === false`)
 * confirma abrindo o seletor de contas de novo; quem tem os dois escolhe (padrão: senha, por ser
 * o caminho de sempre). Por isso a tela primeiro busca `me()` — sem saber `signInMethods` não dá
 * para montar a confirmação certa.
 *
 * **`403 wrong_password`/`403 reauth_failed` NÃO encerram a sessão**: conta e sessão continuam
 * intactas, e a pessoa pode tentar de novo.
 */
export default function DriverDeleteAccountScreen() {
  const { state, retry } = useAccountSummary();

  if (state.status === 'loading') {
    return (
      <PanelScreen title="Excluir conta" onBack={() => router.back()} testID="delete-account-loading-screen">
        <Text style={styles.explanation}>
          Isso é definitivo. Ao confirmar, sua conta é anonimizada e todas as sessões em todos os aparelhos são
          encerradas imediatamente — inclusive esta.
        </Text>
        <LoadingSkeleton variant="block" height={56} lines={2} testID="delete-account-loading" />
      </PanelScreen>
    );
  }

  if (state.status === 'error') {
    return (
      <PanelScreen title="Excluir conta" onBack={() => router.back()} testID="delete-account-error-screen">
        <View style={styles.errorBlock} testID="delete-account-load-error">
          <InlineAlert tone="danger" message="Não foi possível carregar os dados da sua conta." />
          <SecondaryButton flat label="Tentar de novo" onPress={retry} testID="delete-account-retry" />
        </View>
      </PanelScreen>
    );
  }

  return <DeleteAccountForm signInMethods={state.account.signInMethods} />;
}

function DeleteAccountForm({ signInMethods }: { readonly signInMethods: { readonly password: boolean; readonly google: boolean } }) {
  const [method, setMethod] = useState<'password' | 'google'>(signInMethods.password ? 'password' : 'google');
  const [password, setPassword] = useState('');
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const passwordRef = useRef<TextInputHandle>(null);
  const focusAfterRender = useFocusAfterRender();

  async function handleConfirmDeleteByPassword() {
    setSubmitting(true);
    setFieldError(null);
    setGeneralError(null);
    const result = await safeCall(() => identity.deleteAccount({ password }));
    if (result.ok) return; // a sessão já foi encerrada; a guarda desmonta esta tela
    setSubmitting(false);
    setConfirmVisible(false);
    const view = describePasswordError(result.error);
    if (view.field) {
      setFieldError(view.message);
      focusAfterRender(() => passwordRef.current?.focus());
    } else {
      setGeneralError(view.message);
    }
  }

  async function handleConfirmDeleteByGoogle() {
    setSubmitting(true);
    setGeneralError(null);

    const nonceResult = await safeCall(() => identity.googleNonce());
    if (!nonceResult.ok) {
      setSubmitting(false);
      setConfirmVisible(false);
      setGeneralError(describeGoogleReauthError(nonceResult.error));
      return;
    }
    const picked = await googleSignInPort.signIn(nonceResult.data.nonce);
    if (picked.status !== 'success') {
      setSubmitting(false);
      setConfirmVisible(false);
      // Fechou o seletor por vontade própria: `messageForCancelled` devolve null, sem aviso.
      setGeneralError(
        picked.status === 'no_account' ? 'Não encontramos nenhuma conta Google neste aparelho.' : messageForCancelled(picked.reason),
      );
      return;
    }
    const result = await safeCall(() => identity.deleteAccount({ google: { idToken: picked.idToken, nonce: nonceResult.data.nonce } }));
    if (result.ok) return; // a sessão já foi encerrada; a guarda desmonta esta tela
    setSubmitting(false);
    setConfirmVisible(false);
    setGeneralError(describeGoogleReauthError(result.error));
  }

  function handleConfirmDelete() {
    void (method === 'password' ? handleConfirmDeleteByPassword() : handleConfirmDeleteByGoogle());
  }

  const canSubmit = !submitting && (method === 'password' ? password.length > 0 : true);

  return (
    <>
      <PanelScreen
        title="Excluir conta"
        onBack={() => router.back()}
        footer={
          <DangerButton flat label="Excluir conta" onPress={() => setConfirmVisible(true)} disabled={!canSubmit} testID="delete-account-button" />
        }
        testID="delete-account-screen"
      >
        <Text style={styles.explanation}>
          Isso é definitivo. Ao confirmar, sua conta é anonimizada e todas as sessões em todos os aparelhos são
          encerradas imediatamente — inclusive esta. Você perde o acesso às suas corridas e aos dados salvos no
          app.
        </Text>

        {generalError ? <InlineAlert tone="danger" message={generalError} testID="delete-account-general-error" /> : null}

        {method === 'password' ? (
          <PasswordInput
            label="Confirme sua senha"
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              if (fieldError) setFieldError(null);
            }}
            disabled={submitting}
            error={fieldError !== null}
            {...(fieldError !== null ? { errorMessage: fieldError } : null)}
            autoComplete="current-password"
            textContentType="password"
            inputRef={passwordRef}
            testID="delete-account-password-input"
          />
        ) : (
          <Text style={styles.googleExplanation}>
            Sua conta entra só pelo Google. Ao tocar em "Excluir conta", vamos abrir o seletor de contas do Google
            para confirmar que é você.
          </Text>
        )}

        {signInMethods.password && signInMethods.google ? (
          <LinkButton
            label={method === 'password' ? 'Prefiro confirmar com o Google' : 'Prefiro confirmar com a senha'}
            onPress={() => {
              setMethod((previous) => (previous === 'password' ? 'google' : 'password'));
              setFieldError(null);
              setGeneralError(null);
            }}
            testID="delete-account-switch-method"
          />
        ) : null}
      </PanelScreen>

      <ConfirmDialog
        visible={confirmVisible}
        title="Excluir conta definitivamente?"
        description={
          method === 'password'
            ? 'Essa ação não pode ser desfeita.'
            : 'Essa ação não pode ser desfeita. Vamos abrir o seletor de contas do Google para confirmar.'
        }
        confirmLabel="Excluir conta"
        cancelLabel="Cancelar"
        destructive
        loading={submitting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmVisible(false)}
        testID="delete-account-dialog"
      />
    </>
  );
}

const styles = StyleSheet.create({
  explanation: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  googleExplanation: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  errorBlock: { gap: theme.spacing['3'] },
});
