import { useState } from 'react';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { InlineAlert, SecondaryButton, theme } from '@vuumbora/ui';
import { messageForCancelled } from '../../auth/googleSignInNativeOutcome';
import { googleSignInPort } from '../../auth/googleSignInPort';
import { useGoogleAuthFlowStore } from '../../auth/googleAuthFlowStore';
import { describeGoogleSignInError } from '../../identity/googleAuthErrors';
import { identity } from '../../identity/identityClient';
import { safeCall } from '../../identity/safeCall';
import { GoogleGlyph } from './GoogleGlyph';

export interface GoogleSignInButtonProps {
  readonly testID?: string;
}

/**
 * "Continuar com o Google" (`docs/plano-login-google.md`, fatia L1) — nas 3 telas de entrada
 * (boas-vindas, login, cadastro). Autocontido: guarda o próprio `loading`/erro, porque o fluxo não
 * depende de nenhum formulário da tela que o acolhe.
 *
 * Passo a passo (seção 1/2.2 do plano): pede um `nonce` -> abre o seletor de contas pela porta
 * (`googleSignInPort`, mock ou nativa) -> manda o `idToken` + `nonce` para `identity.googleSignIn`.
 * Três desfechos: `signed_in` (a sessão já foi adotada; a guarda de `app/_layout.tsx` troca de tela
 * sozinha — este componente não navega), `signup_required` ("Falta pouco") e `link_required` ("Você
 * já tem conta"). Cancelou o seletor: volta para onde estava, SEM aviso (seção 1);
 * falha de rede, de Play Services ou desconhecida tem aviso próprio. Sem conta Google
 * no aparelho: aviso explicando (no real, o próprio Android já ofereceria adicionar uma).
 */
export function GoogleSignInButton({ testID = 'google-signin-button' }: GoogleSignInButtonProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{ readonly message: string; readonly attempt: number } | null>(null);

  async function handlePress() {
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    const nonceResult = await safeCall(() => identity.googleNonce());
    if (!nonceResult.ok) {
      setSubmitting(false);
      setError((previous) => ({ message: describeGoogleSignInError(nonceResult.error).message, attempt: (previous?.attempt ?? 0) + 1 }));
      return;
    }

    const picked = await googleSignInPort.signIn(nonceResult.data.nonce);
    if (picked.status === 'cancelled') {
      setSubmitting(false);
      const message = messageForCancelled(picked.reason);
      if (message) setError((previous) => ({ message, attempt: (previous?.attempt ?? 0) + 1 }));
      return;
    }
    if (picked.status === 'no_account') {
      setSubmitting(false);
      setError((previous) => ({
        message: 'Não encontramos nenhuma conta Google neste aparelho. Adicione uma conta Google nas configurações do aparelho e tente de novo.',
        attempt: (previous?.attempt ?? 0) + 1,
      }));
      return;
    }

    const result = await safeCall(() => identity.googleSignIn({ idToken: picked.idToken, nonce: nonceResult.data.nonce }));
    setSubmitting(false);
    if (!result.ok) {
      setError((previous) => ({ message: describeGoogleSignInError(result.error).message, attempt: (previous?.attempt ?? 0) + 1 }));
      return;
    }

    if (result.data.status === 'signed_in') return; // a sessão abriu: a guarda troca de tela sozinha.
    if (result.data.status === 'signup_required') {
      useGoogleAuthFlowStore.getState().startSignUp(result.data);
      router.push('/google-completar');
      return;
    }
    useGoogleAuthFlowStore.getState().startLink(result.data);
    router.push('/google-vincular');
  }

  return (
    <View style={styles.root}>
      <SecondaryButton
        flat
        label="Continuar com o Google"
        icon={<GoogleGlyph size={18} />}
        onPress={() => void handlePress()}
        loading={submitting}
        accessibilityLabel="Continuar com o Google"
        testID={testID}
      />
      {error ? (
        <InlineAlert key={error.attempt} tone="danger" message={error.message} testID={`${testID}-error`} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: theme.spacing['2'] },
});
