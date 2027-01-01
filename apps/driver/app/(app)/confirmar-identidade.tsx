import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Image, StyleSheet, Text, View, type ViewInstance } from 'react-native';
import { Camera } from 'lucide-react-native';
import { InlineAlert, LinkButton, MockBadge, NetworkBanner, PanelScreen, PrimaryButton, tabularNums, textStyle, theme, useNetworkStatus } from '@vuumbora/ui';
import type { ApiError } from '@vuumbora/api-client';
import type { IdentityCheckUploadTarget } from '@vuumbora/api-client/driver';
import { useFocusAfterRender } from '../../src/lib/focusAfterRender';
import { goBackOr } from '../../src/navigation/goBack';
import { describeIdentityCheckError, type IdentityCheckErrorView, type IdentityCheckOperation } from '../../src/onboarding/identityCheckErrors';
import { getIdentityCheckClient } from '../../src/onboarding/identityCheckClient';
import { captureSelfie, releaseSelfie, selfiePickerSupport, SELFIE_PICK_FAILURE_MESSAGE, type SelfiePhoto } from '../../src/onboarding/selfiePicker';
import { ProgressBar } from '../../src/components/onboarding/ProgressBar';
import { setDriverAvailability } from '../../src/ride/driverRideClient';
import { useSession } from '../../src/session/SessionProvider';

type Phase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'reading' }
  | { readonly kind: 'ready'; readonly photo: SelfiePhoto }
  | { readonly kind: 'sending'; readonly photo: SelfiePhoto; readonly step: 'url' | 'upload' | 'submit'; readonly progress: number }
  | { readonly kind: 'failed'; readonly photo: SelfiePhoto; readonly error: IdentityCheckErrorView }
  | { readonly kind: 'done' };

const STEP_LABEL: Record<'url' | 'upload' | 'submit', string> = {
  url: 'Preparando o envio…',
  upload: 'Enviando',
  submit: 'Confirmando o recebimento…',
};

/**
 * "Confirme que é você" (contrato da foto do motorista, 01/01/2027): selfie de CONFERÊNCIA, pedida periodicamente ou
 * depois de um aviso do passageiro — NUNCA diz qual dos dois motivos é, nem que foi um passageiro quem avisou. Chega
 * aqui pela Home (botão "Confirmar identidade" no aviso de `selfie_required`) ou por notificação. Com sucesso, volta
 * ao início e liga o motorista online sozinho (a pessoa não precisa tocar em "Ficar online" de novo).
 */
export default function ConfirmarIdentidadeScreen() {
  const { devEnvio } = useLocalSearchParams<{ devEnvio?: string }>();
  const { signOut, mode: sessionMode } = useSession();
  const online = useNetworkStatus();

  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [pickMessage, setPickMessage] = useState<string | null>(null);
  const mounted = useRef(true);
  const photoUri = useRef<string | null>(null);
  const resultRef = useRef<ViewInstance>(null);
  const focusAfterRender = useFocusAfterRender();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (photoUri.current) releaseSelfie(photoUri.current);
    };
  }, []);

  const keepPhoto = useCallback((photo: SelfiePhoto | null) => {
    if (photoUri.current && photoUri.current !== photo?.uri) releaseSelfie(photoUri.current);
    photoUri.current = photo?.uri ?? null;
  }, []);

  async function takePhoto() {
    setPickMessage(null);
    const previous = phase;
    setPhase({ kind: 'reading' });
    const result = await captureSelfie();
    if (!mounted.current) return;
    if (result.ok) {
      keepPhoto(result.photo);
      setPhase({ kind: 'ready', photo: result.photo });
      return;
    }
    setPhase(previous.kind === 'reading' ? { kind: 'idle' } : previous);
    if (result.reason !== 'cancelled') setPickMessage(SELFIE_PICK_FAILURE_MESSAGE[result.reason]);
  }

  const fail = useCallback(
    (photo: SelfiePhoto, operation: IdentityCheckOperation, error: ApiError) => {
      if (!mounted.current) return;
      setPhase({ kind: 'failed', photo, error: describeIdentityCheckError(operation, error) });
      focusAfterRender(() => resultRef.current?.focus());
    },
    [focusAfterRender],
  );

  const send = useCallback(
    async (photo: SelfiePhoto) => {
      const client = getIdentityCheckClient();
      if (!client) return;

      let target: IdentityCheckUploadTarget | undefined;
      let uploaded = false;
      for (let attempt = 0; attempt < 2 && !uploaded; attempt += 1) {
        setPhase({ kind: 'sending', photo, step: 'url', progress: 0 });
        const urlResult = await client.port.requestUploadUrl({ contentType: photo.contentType, sizeBytes: photo.sizeBytes, sha256: photo.sha256 });
        if (!urlResult.ok) return fail(photo, 'upload_url', urlResult.error);
        target = urlResult.data;
        if (!mounted.current) return;
        setPhase({ kind: 'sending', photo, step: 'upload', progress: 0 });
        const uploadResult = await client.port.upload(target, { uri: photo.uri }, (fraction) => {
          if (mounted.current) setPhase({ kind: 'sending', photo, step: 'upload', progress: fraction });
        });
        if (uploadResult.ok) {
          uploaded = true;
        } else if (!(uploadResult.error.kind === 'forbidden' && uploadResult.error.code === 'upload_url_expired' && attempt === 0)) {
          return fail(photo, 'upload', uploadResult.error);
        }
      }
      if (!target || !uploaded) return;

      setPhase({ kind: 'sending', photo, step: 'submit', progress: 1 });
      const submitResult = await client.port.submit(target.checkId);
      if (!submitResult.ok) return fail(photo, 'submit', submitResult.error);

      keepPhoto(null);
      if (!mounted.current) return;
      setPhase({ kind: 'done' });
      // Melhor esforço: liga sozinho. Se falhar (sem GPS, sem rede), a Home mostra "Ficar online" normalmente —
      // a pessoa já confirmou a identidade, só falta o toque de sempre.
      void setDriverAvailability(true);
      router.replace('/');
    },
    [fail, keepPhoto],
  );

  function handleFailureAction(photo: SelfiePhoto, error: IdentityCheckErrorView) {
    if (error.action === 'retry' || error.action === 'restart_upload') void send(photo);
    else if (error.action === 'retake') {
      keepPhoto(null);
      setPhase({ kind: 'idle' });
    } else if (error.action === 'go_home') router.replace('/');
    else if (error.action === 'sign_in') void signOut();
  }

  // Só desenvolvimento: `?devEnvio=enviado` pula direto para o resultado (ferramenta de qualidade-tela).
  useEffect(() => {
    if (__DEV__ && devEnvio === 'enviado') setPhase({ kind: 'done' });
  }, [devEnvio]);

  const photo = phase.kind === 'ready' || phase.kind === 'sending' || phase.kind === 'failed' ? phase.photo : undefined;
  const sending = phase.kind === 'sending';
  const cameraAvailable = selfiePickerSupport.camera;

  let footer;
  if (phase.kind === 'done') {
    footer = (
      <View style={styles.footer} testID="identidade-footer">
        <PrimaryButton flat label="Voltar ao início" onPress={() => router.replace('/')} testID="identidade-voltar-inicio" />
      </View>
    );
  } else if (photo) {
    footer = (
      <View style={styles.footer} testID="identidade-footer">
        {!online ? (
          <Text style={styles.offlineHint} testID="identidade-sem-rede">
            Sem conexão: o envio fica disponível quando a internet voltar.
          </Text>
        ) : null}
        <PrimaryButton
          flat
          label="Enviar selfie"
          onPress={() => void send(photo)}
          loading={sending}
          disabled={!online}
          accessibilityLabel={online ? 'Enviar selfie' : 'Enviar selfie, indisponível sem conexão'}
          testID="identidade-enviar"
        />
        <LinkButton
          label="Tirar de novo"
          role="button"
          disabled={sending}
          onPress={() => {
            keepPhoto(null);
            setPhase({ kind: 'idle' });
          }}
          testID="identidade-tirar-de-novo"
        />
      </View>
    );
  } else {
    footer = (
      <View style={styles.footer} testID="identidade-footer">
        <PrimaryButton
          flat
          label="Tirar selfie"
          onPress={() => void takePhoto()}
          disabled={!cameraAvailable || phase.kind === 'reading'}
          loading={phase.kind === 'reading'}
          testID="identidade-tirar-selfie"
        />
      </View>
    );
  }

  return (
    <PanelScreen title="Confirme que é você" onBack={() => goBackOr('/')} footer={footer} testID="confirmar-identidade-screen">
      <NetworkBanner testID="identidade-network-banner" />

      <Text style={styles.instructions}>
        Por segurança, confirme que é você com uma selfie. Um rosto só, de frente, com boa luz.
      </Text>

      <View style={styles.previewBlock} testID="identidade-previa">
        {photo ? (
          <Image source={{ uri: photo.uri }} style={styles.preview} accessibilityLabel="Sua selfie" accessibilityIgnoresInvertColors testID="identidade-previa-avatar" />
        ) : (
          <View style={styles.previewEmpty} accessibilityLabel="Nenhuma selfie tirada ainda">
            <Camera size={48} color={theme.role.textMuted} strokeWidth={1.75} />
          </View>
        )}
      </View>

      {phase.kind === 'done' ? (
        <InlineAlert
          tone="success"
          title="Identidade confirmada"
          message="Obrigado! Você já pode voltar a receber corridas."
          focusRef={resultRef}
          testID="identidade-confirmada"
        />
      ) : null}

      {!cameraAvailable && phase.kind !== 'done' ? (
        <InlineAlert tone="info" message={SELFIE_PICK_FAILURE_MESSAGE.unavailable} announce={false} testID="identidade-sem-camera" />
      ) : null}

      {pickMessage ? <InlineAlert tone="danger" message={pickMessage} testID="identidade-erro-captura" /> : null}

      {phase.kind === 'sending' ? (
        <View style={styles.block} accessibilityLiveRegion="polite" testID="identidade-enviando">
          <Text style={styles.progressText}>
            {phase.step === 'upload' ? `${STEP_LABEL.upload}… ${Math.round(phase.progress * 100)}%` : STEP_LABEL[phase.step]}
          </Text>
          <ProgressBar fraction={phase.step === 'url' ? 0 : phase.progress} accessibilityLabel="Envio da selfie" testID="identidade-progresso" />
        </View>
      ) : null}

      {phase.kind === 'failed' ? (
        <InlineAlert
          tone="danger"
          title="Não foi possível enviar"
          message={phase.error.message}
          focusRef={resultRef}
          testID={`identidade-falha-${phase.error.key}`}
        >
          {phase.error.actionLabel !== undefined && phase.error.action !== 'none' ? (
            <LinkButton
              label={phase.error.actionLabel}
              role="button"
              align="flex-start"
              disabled={!online && (phase.error.action === 'retry' || phase.error.action === 'restart_upload')}
              onPress={() => handleFailureAction(phase.photo, phase.error)}
              testID="identidade-falha-acao"
            />
          ) : null}
        </InlineAlert>
      ) : null}

      {sessionMode === 'mock' ? <MockBadge label="confirmação simulada, nada é enviado de verdade" testID="identidade-mock-badge" /> : null}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  footer: { gap: theme.spacing['3'] },
  block: { gap: theme.spacing['2'] },
  instructions: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  previewBlock: { alignItems: 'center', paddingVertical: theme.spacing['4'] },
  preview: { width: 200, height: 200, borderRadius: 100 },
  previewEmpty: {
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: theme.role.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressText: { color: theme.role.textPrimary, ...textStyle('medium', 'body'), ...tabularNums },
  offlineHint: { color: theme.role.textSecondary, ...textStyle('regular', 'small'), textAlign: 'center' },
});
