import { useEffect, useRef, useState } from 'react';
import { Redirect, router } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { StyleSheet, Text, View, type ViewInstance } from 'react-native';
import { CalendarDays, Mail, Phone, User } from 'lucide-react-native';
import {
  DateInput,
  InlineAlert,
  LinkButton,
  PanelScreen,
  PhoneInput,
  PrimaryButton,
  TextInput,
  brazilianDateToIso,
  theme,
  textStyle,
} from '@vuumbora/ui';
import { useGoogleAuthFlowStore } from '../../src/auth/googleAuthFlowStore';
import { RegistrationNotice } from '../../src/components/auth/RegistrationNotice';
import { LegalConsentFields } from '../../src/components/legal/LegalConsentFields';
import { describeGoogleCompleteError, type GoogleErrorView } from '../../src/identity/googleAuthErrors';
import { identity } from '../../src/identity/identityClient';
import { safeCall } from '../../src/identity/safeCall';
import { consentPayload, refreshLegalAfterOutdated, useLegalDocuments } from '../../src/legal/legalDocuments';
import { useFocusAfterRender } from '../../src/lib/focusAfterRender';
import { fieldErrorProps } from '../../src/lib/fieldErrorProps';
import { googleCompleteSchema, type GoogleCompleteFormValues } from '../../src/schemas/authSchemas';

/**
 * "Falta pouco" (`docs/plano-login-google.md` §1) — conta NOVA pelo Google: o e-mail já veio verificado por ele
 * (não editável), então não há senha nem código de 6 dígitos aqui. `signupTicket` sobrevive a erro CORRIGÍVEL
 * (telefone, data, aceite): a tela reenvia o MESMO ticket. Só `ticket_invalid` (expirou/já foi usado) ou a corrida
 * rara de `email_taken` (alguém confirmou uma conta com senha neste e-mail enquanto a tela estava aberta) mandam
 * a pessoa clicar em "Continuar com o Google" de novo — aí o estado é limpo e ela volta para Boas-vindas.
 */
export default function GoogleCompleteScreen() {
  const signUp = useGoogleAuthFlowStore((state) => state.signUp);
  const [hadFlow] = useState(signUp !== null);
  if (signUp === null) {
    return hadFlow ? null : <Redirect href="/boas-vindas" />;
  }
  return <GoogleCompleteForm signupTicket={signUp.signupTicket} profile={signUp.profile} />;
}

function GoogleCompleteForm({
  signupTicket,
  profile,
}: {
  readonly signupTicket: string;
  readonly profile: { readonly fullName: string; readonly email: string };
}) {
  const legal = useLegalDocuments({ refreshIfStale: true });
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<{ readonly view: GoogleErrorView; readonly attempt: number } | null>(null);
  const alertRef = useRef<ViewInstance>(null);
  const focusAfterRender = useFocusAfterRender();

  const { control, handleSubmit, setError, setFocus, setValue, clearErrors } = useForm<GoogleCompleteFormValues>({
    resolver: zodResolver(googleCompleteSchema),
    defaultValues: { fullName: profile.fullName, phone: '', birthDate: '', termsAccepted: false, privacyAccepted: false },
    mode: 'onBlur',
  });

  // Mesma regra do cadastro: os textos legais mudaram embaixo da tela -> desmarca os dois aceites.
  const shownDocuments = legal.status === 'ready' ? legal.documents : null;
  const lastShown = useRef<typeof shownDocuments>(null);
  useEffect(() => {
    if (shownDocuments === null) return;
    if (lastShown.current !== null && lastShown.current !== shownDocuments) {
      setValue('termsAccepted', false);
      setValue('privacyAccepted', false);
      clearErrors(['termsAccepted', 'privacyAccepted']);
    }
    lastShown.current = shownDocuments;
  }, [shownDocuments, setValue, clearErrors]);

  function restartGoogleFlow() {
    useGoogleAuthFlowStore.getState().clear();
    router.dismissTo('/boas-vindas');
  }

  async function onSubmit(values: GoogleCompleteFormValues) {
    if (legal.status !== 'ready' || submitting) return;
    const documents = legal.documents;
    const birthDate = brazilianDateToIso(values.birthDate);
    if (birthDate === null) return;
    setFailure(null);
    setSubmitting(true);

    const phone = values.phone.trim();
    const result = await safeCall(() =>
      identity.googleCompleteSignUp({
        fullName: values.fullName.trim(),
        signupTicket,
        birthDate,
        ...(phone !== '' ? { phone } : {}),
        ...consentPayload(documents),
      }),
    );
    setSubmitting(false);

    if (result.ok) return; // a sessão abriu: a guarda troca de tela sozinha.

    const view = describeGoogleCompleteError(result.error);
    if (view.consentOutdated) refreshLegalAfterOutdated(result.error);
    if (view.restart === true) {
      setFailure({ view, attempt: 1 });
      focusAfterRender(() => alertRef.current?.focus());
      return;
    }
    if (view.field === 'phone') setError('phone', { type: 'server', message: view.message });
    else if (view.field === 'birthDate') setError('birthDate', { type: 'server', message: view.message });
    else if (view.field === 'consent') {
      setError('termsAccepted', { type: 'server', message: '' });
      setError('privacyAccepted', { type: 'server', message: '' });
    }
    if (view.field === undefined) {
      setFailure((previous) => ({ view, attempt: (previous?.attempt ?? 0) + 1 }));
      focusAfterRender(() => alertRef.current?.focus());
    } else if (view.field === 'phone') {
      focusAfterRender(() => setFocus('phone'));
    } else if (view.field === 'birthDate') {
      focusAfterRender(() => setFocus('birthDate'));
    }
  }

  const submit = handleSubmit(onSubmit);

  return (
    <PanelScreen
      title="Falta pouco"
      support="Confirme seus dados para criar sua conta com o Google."
      onBack={restartGoogleFlow}
      testID="google-completar-screen"
      footer={
        <>
          {failure !== null ? (
            <View key={failure.attempt}>
              <InlineAlert tone={failure.view.tone} title={failure.view.title} message={failure.view.message} focusRef={alertRef} testID="google-completar-alert" />
              {failure.view.restart === true ? (
                <LinkButton label="Usar o Google de novo" onPress={restartGoogleFlow} testID="google-completar-restart-link" />
              ) : null}
            </View>
          ) : null}
          <PrimaryButton
            flat
            label="Criar conta"
            onPress={() => void submit()}
            loading={submitting}
            disabled={legal.status !== 'ready'}
            accessibilityLabel="Criar conta"
            testID="google-completar-submit-button"
          />
        </>
      }
    >
      <View style={styles.content}>
        <RegistrationNotice context="create_account" testID="google-completar-registration-notice" />

        <View style={styles.form}>
          <TextInput
            label="E-mail"
            value={profile.email}
            onChangeText={() => undefined}
            disabled
            helperText="Confirmado pelo Google — não pode ser alterado aqui."
            leftAccessory={<Mail size={18} color={theme.role.textMuted} strokeWidth={1.75} />}
            testID="google-completar-email"
          />

          <Controller
            control={control}
            name="fullName"
            render={({ field, fieldState }) => (
              <TextInput
                label="Nome completo"
                placeholder="Seu nome completo"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                disabled={submitting}
                {...fieldErrorProps(fieldState.error)}
                autoCapitalize="words"
                autoComplete="name"
                textContentType="name"
                inputRef={field.ref}
                returnKeyType="next"
                onSubmitEditing={() => setFocus('phone')}
                leftAccessory={<User size={18} color={theme.role.textMuted} strokeWidth={1.75} />}
                testID="google-completar-name-input"
              />
            )}
          />

          <Controller
            control={control}
            name="phone"
            render={({ field, fieldState }) => (
              <PhoneInput
                label="Celular com WhatsApp (opcional)"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                disabled={submitting}
                {...fieldErrorProps(fieldState.error)}
                inputRef={field.ref}
                returnKeyType="next"
                onSubmitEditing={() => setFocus('birthDate')}
                leftAccessory={<Phone size={18} color={theme.role.textMuted} strokeWidth={1.75} />}
                testID="google-completar-phone-input"
              />
            )}
          />

          <Controller
            control={control}
            name="birthDate"
            render={({ field, fieldState }) => (
              <DateInput
                label="Data de nascimento"
                helperText="Dia/mês/ano. É preciso ter 18 anos ou mais."
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                disabled={submitting}
                {...fieldErrorProps(fieldState.error)}
                inputRef={field.ref}
                leftAccessory={<CalendarDays size={18} color={theme.role.textMuted} strokeWidth={1.75} />}
                testID="google-completar-birthdate-input"
              />
            )}
          />
        </View>

        <LegalConsentFields control={control} legal={legal} disabled={submitting} testIDPrefix="google-completar" />
      </View>
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.spacing['6'] },
  form: { gap: theme.spacing['4'] },
});
