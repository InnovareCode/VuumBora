import { useRef, useState } from 'react';
import { Redirect, router } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { StyleSheet, Text, View, type ViewInstance } from 'react-native';
import { Lock, Mail } from 'lucide-react-native';
import { InlineAlert, LinkButton, PanelScreen, PasswordInput, PrimaryButton, TextInput, formatWait, theme, textStyle } from '@vuumbora/ui';
import { useGoogleAuthFlowStore } from '../../src/auth/googleAuthFlowStore';
import { describeGoogleLinkError, type GoogleErrorView } from '../../src/identity/googleAuthErrors';
import { identity } from '../../src/identity/identityClient';
import { safeCall } from '../../src/identity/safeCall';
import { useRetryLock } from '../../src/identity/useRetryLock';
import { useFocusAfterRender, useFocusOnArrival } from '../../src/lib/focusAfterRender';
import { fieldErrorProps } from '../../src/lib/fieldErrorProps';
import { googleLinkSchema, type GoogleLinkFormValues } from '../../src/schemas/authSchemas';

/**
 * "Você já tem conta" (`docs/plano-login-google.md` §1/§3 regra 1) — já existe uma conta com SENHA neste e-mail: o
 * Google não é "autoritativo" por e-mail sozinho, então a pessoa confirma a senha UMA vez para ligar as contas.
 * Acertou: o Google fica vinculado e, daí em diante, ela entra sem senha. `linkTicket` sobrevive a SENHA ERRADA (a
 * pessoa tenta nesta mesma tela, com o MESMO ticket); só `ticket_invalid` manda clicar no Google de novo.
 *
 * A espera de `too_many_attempts` é a MESMA do login por senha (par conta+IP, §2.2 do plano) — por isso usa o
 * mesmo `useRetryLock`.
 */
export default function GoogleLinkScreen() {
  const link = useGoogleAuthFlowStore((state) => state.link);
  const [hadFlow] = useState(link !== null);
  if (link === null) {
    return hadFlow ? null : <Redirect href="/boas-vindas" />;
  }
  return <GoogleLinkForm linkTicket={link.linkTicket} email={link.email} />;
}

function GoogleLinkForm({ linkTicket, email }: { readonly linkTicket: string; readonly email: string }) {
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<{ readonly view: GoogleErrorView; readonly attempt: number } | null>(null);
  const lock = useRetryLock();
  const alertRef = useRef<ViewInstance>(null);
  const focusAfterRender = useFocusAfterRender();

  const { control, handleSubmit, setError, setFocus } = useForm<GoogleLinkFormValues>({
    resolver: zodResolver(googleLinkSchema),
    defaultValues: { password: '' },
    mode: 'onBlur',
  });
  useFocusOnArrival(() => setFocus('password'));

  const waitSeconds = lock.secondsFor(email);
  const locked = waitSeconds > 0;

  function restartGoogleFlow() {
    useGoogleAuthFlowStore.getState().clear();
    router.dismissTo('/boas-vindas');
  }

  async function onSubmit(values: GoogleLinkFormValues) {
    if (submitting || locked) return;
    setFailure(null);
    setSubmitting(true);

    const result = await safeCall(() => identity.googleLinkAccount({ linkTicket, password: values.password }));
    setSubmitting(false);
    if (result.ok) return; // a sessão abriu: a guarda troca de tela sozinha.

    const view = describeGoogleLinkError(result.error);
    if (view.retryAfterSeconds !== undefined) lock.lockFor(view.retryAfterSeconds, email);
    if (view.field === 'password') {
      setError('password', { type: 'server', message: view.message });
      focusAfterRender(() => setFocus('password'));
      return;
    }
    setFailure((previous) => ({ view, attempt: (previous?.attempt ?? 0) + 1 }));
    focusAfterRender(() => alertRef.current?.focus());
  }

  const submit = handleSubmit(onSubmit);

  return (
    <PanelScreen title="Você já tem conta" onBack={restartGoogleFlow} testID="google-vincular-screen">
      <View style={styles.content}>
        <Text style={styles.intro}>
          Já existe uma conta com senha para este e-mail. Confirme a senha para ligar o Google a ela — depois disso,
          você pode entrar só pelo Google.
        </Text>

        <View style={styles.form}>
          <TextInput
            label="E-mail"
            value={email}
            onChangeText={() => undefined}
            disabled
            leftAccessory={<Mail size={18} color={theme.role.textMuted} strokeWidth={1.75} />}
            testID="google-vincular-email"
          />

          <Controller
            control={control}
            name="password"
            render={({ field, fieldState }) => (
              <PasswordInput
                label="Senha"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                disabled={submitting}
                {...fieldErrorProps(fieldState.error)}
                autoComplete="current-password"
                textContentType="password"
                returnKeyType="go"
                inputRef={field.ref}
                onSubmitEditing={() => void submit()}
                leftAccessory={<Lock size={18} color={theme.role.textMuted} strokeWidth={1.75} />}
                testID="google-vincular-password-input"
              />
            )}
          />

          <LinkButton label="Esqueci minha senha" onPress={() => router.push('/esqueci-senha')} align="flex-end" testID="google-vincular-forgot-link" />
        </View>

        <View style={styles.actions}>
          {failure !== null ? (
            <View key={failure.attempt}>
              <InlineAlert
                tone={failure.view.tone}
                title={failure.view.title}
                message={failure.view.message}
                focusRef={alertRef}
                testID="google-vincular-alert"
              >
                {failure.view.retryAfterSeconds !== undefined ? (
                  <Text style={styles.countdown}>Tente de novo em {formatWait(waitSeconds)}.</Text>
                ) : null}
              </InlineAlert>
              {failure.view.restart === true ? (
                <LinkButton label="Usar o Google de novo" onPress={restartGoogleFlow} testID="google-vincular-restart-link" />
              ) : null}
            </View>
          ) : null}
          <PrimaryButton
            flat
            label={locked ? `Aguarde ${formatWait(waitSeconds)}` : 'Vincular e entrar'}
            onPress={() => void submit()}
            loading={submitting}
            disabled={locked}
            accessibilityLabel={locked ? `Vincular, disponível em ${formatWait(waitSeconds)}` : 'Vincular e entrar'}
            testID="google-vincular-submit-button"
          />
        </View>
      </View>
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  intro: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  content: { gap: theme.spacing['6'] },
  form: { gap: theme.spacing['4'] },
  actions: { gap: theme.spacing['3'] },
  countdown: { color: theme.role.textPrimary, ...textStyle('semibold', 'small') },
});
