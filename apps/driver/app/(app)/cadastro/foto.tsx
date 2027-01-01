import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocalSearchParams, router } from 'expo-router';
import { Image, StyleSheet, Text, View, type ViewInstance } from 'react-native';
import { Camera } from 'lucide-react-native';
import {
  ErrorState,
  InlineAlert,
  LinkButton,
  LoadingSkeleton,
  MockBadge,
  NetworkBanner,
  PanelScreen,
  PrimaryButton,
  tabularNums,
  textStyle,
  theme,
  useNetworkStatus,
} from '@vuumbora/ui';
import type { ApiError } from '@vuumbora/api-client';
import type { DocumentUploadTarget } from '@vuumbora/api-client/driver';
import { CadastroNotOpenScreen } from '../../../src/components/onboarding/CadastroNotOpenScreen';
import { ProgressBar } from '../../../src/components/onboarding/ProgressBar';
import { useFocusAfterRender } from '../../../src/lib/focusAfterRender';
import { goBackOr } from '../../../src/navigation/goBack';
import { captureSelfie, releaseSelfie, selfiePickerSupport, SELFIE_PICK_FAILURE_MESSAGE, type SelfiePhoto } from '../../../src/onboarding/selfiePicker';
import { getOnboardingClient } from '../../../src/onboarding/onboardingClient';
import { describeOnboardingError, type OnboardingErrorView, type OnboardingOperation } from '../../../src/onboarding/onboardingErrors';
import { refreshOnboarding } from '../../../src/onboarding/onboardingStore';
import { useOnboarding } from '../../../src/onboarding/useOnboarding';
import { findDocument, type DocumentChecklistItem, buildChecklist } from '../../../src/onboarding/verificationModel';
import { useSession } from '../../../src/session/SessionProvider';

const PROFILE_PHOTO_TYPE_CODE = 'profile_photo';

type Phase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'reading' }
  | { readonly kind: 'ready'; readonly photo: SelfiePhoto }
  | { readonly kind: 'sending'; readonly photo: SelfiePhoto; readonly step: 'url' | 'upload' | 'submit'; readonly progress: number }
  | { readonly kind: 'failed'; readonly photo: SelfiePhoto; readonly error: OnboardingErrorView }
  | { readonly kind: 'done'; readonly photo?: SelfiePhoto };

const STEP_LABEL: Record<'url' | 'upload' | 'submit', string> = {
  url: 'Preparando o envio…',
  upload: 'Enviando',
  submit: 'Confirmando o recebimento…',
};

/**
 * "Sua foto" (contrato da foto do motorista, 01/01/2027): tirar e enviar o `profile_photo` — o MESMO documento do
 * cadastro (`documento.tsx` continua existindo para os outros tipos), mas com tela própria: câmera frontal sem
 * galeria (`selfiePicker`), prévia redonda grande, "Tirar de novo"/"Enviar foto". Chegada pela lista do cadastro
 * (`/cadastro`, quando o tipo é `profile_photo`) ou direto do Perfil (M13, "Sua foto").
 *
 * Mesmo contrato de envio do documento comum (`DriverOnboardingPort.requestUploadUrl`/`submitDocument` com
 * `typeCode: 'profile_photo'`): análise, aprovação e recusa são as do servidor — esta tela só muda como a FOTO é
 * tirada e mostrada, nunca a regra de quando dá para enviar de novo (`canSend`, igual ao documento comum).
 */
export default function CadastroFotoScreen() {
  const { devEnvio } = useLocalSearchParams<{ devEnvio?: string }>();
  const { mode: sessionMode, signOut } = useSession();
  const { view, refresh } = useOnboarding();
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

  const items = view.status === 'ready' ? buildChecklist(view.verification) : [];
  const item: DocumentChecklistItem | undefined = findDocument(items, PROFILE_PHOTO_TYPE_CODE);
  const canSend = item !== undefined && (item.state === 'todo' || item.state === 'rejected' || item.state === 'expired' || item.state === 'approved');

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
    // Cancelar a câmera não é erro: volta ao que estava, sem dizer nada.
    setPhase(previous.kind === 'reading' ? { kind: 'idle' } : previous);
    if (result.reason !== 'cancelled') setPickMessage(SELFIE_PICK_FAILURE_MESSAGE[result.reason]);
  }

  const fail = useCallback(
    (photo: SelfiePhoto, operation: OnboardingOperation, error: ApiError) => {
      if (!mounted.current) return;
      setPhase({ kind: 'failed', photo, error: describeOnboardingError(operation, error) });
      focusAfterRender(() => resultRef.current?.focus());
    },
    [focusAfterRender],
  );

  const send = useCallback(
    async (photo: SelfiePhoto) => {
      const client = getOnboardingClient();
      if (!client) return;
      const request = { typeCode: PROFILE_PHOTO_TYPE_CODE, contentType: photo.contentType, sizeBytes: photo.sizeBytes, sha256: photo.sha256 };

      let target: DocumentUploadTarget | undefined;
      let uploaded = false;
      for (let attempt = 0; attempt < 2 && !uploaded; attempt += 1) {
        setPhase({ kind: 'sending', photo, step: 'url', progress: 0 });
        const urlResult = await client.port.requestUploadUrl(request);
        if (!urlResult.ok) return fail(photo, 'upload_url', urlResult.error);
        target = urlResult.data;
        if (!mounted.current) return;
        setPhase({ kind: 'sending', photo, step: 'upload', progress: 0 });
        const uploadResult = await client.uploader.upload(target, { uri: photo.uri }, (fraction) => {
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
      const submitResult = await client.port.submitDocument(target.documentId);
      if (!submitResult.ok) return fail(photo, 'submit', submitResult.error);

      await refreshOnboarding();
      if (!mounted.current) return;
      // A foto enviada continua na tela; o arquivo sai ao fechar (efeito de desmontagem).
      setPhase({ kind: 'done', photo });
      focusAfterRender(() => resultRef.current?.focus());
    },
    [fail, focusAfterRender],
  );

  function handleFailureAction(photo: SelfiePhoto, error: OnboardingErrorView) {
    if (error.action === 'retry' || error.action === 'restart_upload') void send(photo);
    else if (error.action === 'pick_again') {
      keepPhoto(null);
      setPhase({ kind: 'idle' });
    } else if (error.action === 'refresh') {
      setPhase({ kind: 'idle' });
      void refresh();
    } else if (error.action === 'go_home') router.replace('/');
    else if (error.action === 'sign_in') void signOut();
  }

  // Só desenvolvimento: `?devEnvio=enviado` pula direto para o resultado (a ferramenta de qualidade-tela fotografar o
  // estado final sem depender da câmera do aparelho).
  useEffect(() => {
    if (__DEV__ && devEnvio === 'enviado') setPhase({ kind: 'done' });
  }, [devEnvio]);

  const photo = phase.kind === 'ready' || phase.kind === 'sending' || phase.kind === 'failed' || phase.kind === 'done' ? phase.photo : undefined;
  const sending = phase.kind === 'sending';
  const cameraAvailable = selfiePickerSupport.camera;

  let footer;
  if (view.status === 'ready' && item) {
    if (phase.kind === 'done') {
      footer = (
        <View style={styles.footer} testID="foto-footer">
          <PrimaryButton flat label="Ver meus documentos" onPress={() => router.replace('/cadastro')} testID="foto-ver-documentos" />
        </View>
      );
    } else if (!canSend) {
      footer = (
        <View style={styles.footer} testID="foto-footer">
          <LinkButton label="Voltar" role="button" onPress={() => goBackOr('/cadastro')} testID="foto-voltar" />
        </View>
      );
    } else if (photo) {
      footer = (
        <View style={styles.footer} testID="foto-footer">
          {!online ? (
            <Text style={styles.offlineHint} testID="foto-sem-rede">
              Sem conexão: o envio fica disponível quando a internet voltar.
            </Text>
          ) : null}
          <PrimaryButton
            flat
            label="Enviar foto"
            onPress={() => void send(photo)}
            loading={sending}
            disabled={!online}
            accessibilityLabel={online ? 'Enviar foto' : 'Enviar foto, indisponível sem conexão'}
            testID="foto-enviar"
          />
          <LinkButton
            label="Tirar de novo"
            role="button"
            disabled={sending}
            onPress={() => {
              keepPhoto(null);
              setPhase({ kind: 'idle' });
            }}
            testID="foto-tirar-de-novo"
          />
        </View>
      );
    } else {
      footer = (
        <View style={styles.footer} testID="foto-footer">
          <PrimaryButton
            flat
            label={item.state === 'approved' ? 'Trocar foto' : 'Tirar foto'}
            onPress={() => void takePhoto()}
            disabled={!cameraAvailable || phase.kind === 'reading'}
            loading={phase.kind === 'reading'}
            testID="foto-tirar-foto"
          />
        </View>
      );
    }
  }

  if (view.status === 'not_started') return <CadastroNotOpenScreen title="Sua foto" reason={view.reason} testID="cadastro-foto-screen" />;

  return (
    <PanelScreen
      title="Sua foto"
      {...(item ? { support: item.required ? 'Obrigatório' : 'Opcional' } : {})}
      onBack={() => goBackOr('/cadastro')}
      footer={footer}
      testID="cadastro-foto-screen"
    >
      <NetworkBanner testID="foto-network-banner" />

      {view.status === 'idle' || view.status === 'loading' ? (
        <View style={styles.block} testID="foto-carregando">
          <LoadingSkeleton variant="circle" height={160} />
          <LoadingSkeleton variant="line" lines={2} />
        </View>
      ) : view.status === 'error' ? (
        <ErrorState
          title="Não foi possível carregar sua foto"
          description={view.error.message}
          onRetry={() => void refresh()}
          retryLabel="Tentar de novo"
          testID="foto-erro-carregar"
        />
      ) : !item ? (
        <ErrorState
          title="Não encontramos este item"
          description="A foto do perfil não está na lista pedida agora. Volte e confira seus documentos."
          onRetry={() => goBackOr('/cadastro')}
          retryLabel="Ver meus documentos"
          testID="foto-nao-encontrado"
        />
      ) : (
        <>
          <Text style={styles.instructions}>
            Um rosto só, de frente, com boa luz e sem óculos escuros ou boné. É assim que o passageiro confere quem
            está chegando.
          </Text>

          <View style={styles.previewBlock} testID="foto-previa">
            {photo ? (
              <Image source={{ uri: photo.uri }} style={styles.preview} accessibilityLabel="Sua foto" accessibilityIgnoresInvertColors testID="foto-previa-avatar" />
            ) : (
              <View style={styles.previewEmpty} accessibilityLabel="Nenhuma foto escolhida ainda">
                <Camera size={48} color={theme.role.textMuted} strokeWidth={1.75} />
              </View>
            )}
          </View>

          {phase.kind === 'done' ? (
            <InlineAlert
              tone="success"
              title="Foto enviada"
              message="Agora ela vai para a análise. Você acompanha o resultado em Meus documentos."
              focusRef={resultRef}
              testID="foto-enviada"
            />
          ) : item.state === 'rejected' ? (
            <InlineAlert
              tone="warning"
              title="Correção pedida"
              message={item.rejectionText ?? 'A foto foi recusada. Tire outra.'}
              announce={false}
              testID="foto-motivo-recusa"
            />
          ) : item.state === 'submitted' ? (
            <InlineAlert
              tone="info"
              title="Em análise"
              message="Sua foto já foi enviada e aguarda a análise. Não é preciso enviar de novo."
              announce={false}
              testID="foto-em-analise"
            />
          ) : item.state === 'approved' ? (
            <InlineAlert
              tone="success"
              title="Aprovada"
              message={'Se quiser trocar, tire outra. A atual continua valendo até a nova ser aprovada.'}
              announce={false}
              testID="foto-aprovada"
            />
          ) : item.state === 'expired' ? (
            <InlineAlert tone="danger" title="Foto vencida" message="Tire uma foto nova para voltar a ficar online." announce={false} testID="foto-vencida" />
          ) : null}

          {!cameraAvailable && canSend ? (
            <InlineAlert tone="info" message={SELFIE_PICK_FAILURE_MESSAGE.unavailable} announce={false} testID="foto-sem-camera" />
          ) : null}

          {pickMessage ? <InlineAlert tone="danger" message={pickMessage} testID="foto-erro-captura" /> : null}

          {phase.kind === 'sending' ? (
            <View style={styles.block} accessibilityLiveRegion="polite" testID="foto-enviando">
              <Text style={styles.progressText}>
                {phase.step === 'upload' ? `${STEP_LABEL.upload}… ${Math.round(phase.progress * 100)}%` : STEP_LABEL[phase.step]}
              </Text>
              <ProgressBar fraction={phase.step === 'url' ? 0 : phase.progress} accessibilityLabel="Envio da foto" testID="foto-progresso" />
            </View>
          ) : null}

          {phase.kind === 'failed' ? (
            <InlineAlert
              tone="danger"
              title="Não foi possível enviar"
              message={phase.error.message}
              focusRef={resultRef}
              testID={`foto-falha-${phase.error.key}`}
            >
              {phase.error.actionLabel !== undefined && phase.error.action !== 'none' ? (
                <LinkButton
                  label={phase.error.actionLabel}
                  role="button"
                  align="flex-start"
                  disabled={!online && (phase.error.action === 'retry' || phase.error.action === 'restart_upload')}
                  onPress={() => handleFailureAction(phase.photo, phase.error)}
                  testID="foto-falha-acao"
                />
              ) : null}
            </InlineAlert>
          ) : null}
        </>
      )}

      {sessionMode === 'mock' ? <MockBadge label="cadastro simulado, nada é enviado de verdade" testID="foto-mock-badge" /> : null}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  footer: { gap: theme.spacing['3'] },
  block: { gap: theme.spacing['2'] },
  instructions: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  previewBlock: { alignItems: 'center', paddingVertical: theme.spacing['4'] },
  // Grande o bastante para a própria pessoa ver se saiu nítida antes de enviar.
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
