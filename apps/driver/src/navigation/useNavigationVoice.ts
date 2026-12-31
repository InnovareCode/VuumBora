/**
 * Voz da navegação: toca as gravações que `createVoiceGuide` escolhe e guarda o "mudo" do motorista no aparelho.
 * Som que falhar não derruba a navegação: a faixa de instrução vale sozinha.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import type { DriverRouteLeg } from '@vuumbora/api-client/driver';
import { createVoiceGuide, type GuidanceState, type VoiceClip, type VoiceGuide } from './guidance';
import { VOICE_CLIPS } from './voiceClips';
import { loadVoiceMuted, saveVoiceMuted } from './voiceMutedStorage';

/** Toca em sequência; uma fala nova cala a anterior, que já passou da hora. Devolve como calar. */
function playClips(clips: readonly VoiceClip[]): () => void {
  let player: AudioPlayer | null = null;
  let stopped = false;
  const release = () => {
    player?.pause();
    player?.remove();
    player = null;
  };
  const playFrom = (index: number) => {
    release();
    const clip = clips[index];
    if (stopped || clip === undefined) return;
    const current = createAudioPlayer(VOICE_CLIPS[clip]);
    player = current;
    current.addListener('playbackStatusUpdate', (status) => {
      if (status.didJustFinish && player === current) playFrom(index + 1);
    });
    current.play();
  };
  void setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers', shouldPlayInBackground: false })
    .catch(() => undefined)
    .then(() => playFrom(0))
    .catch(() => undefined);
  return () => {
    stopped = true;
    release();
  };
}

export interface NavigationVoice {
  readonly muted: boolean;
  readonly toggleMuted: () => void;
}

/** `legKey` muda a cada trecho (corrida + embarque ou destino); `null` fora da navegação. */
export function useNavigationVoice(legKey: string | null, leg: DriverRouteLeg | null, guidance: GuidanceState | null, speedMps: number): NavigationVoice {
  // Nasce muda até ler a escolha guardada: falar para quem pediu silêncio é pior que perder a primeira fala.
  const [muted, setMuted] = useState<boolean | null>(null);
  const guideRef = useRef<VoiceGuide | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const wasOffRouteRef = useRef(false);

  useEffect(() => {
    let alive = true;
    void loadVoiceMuted().then((value) => {
      if (alive) setMuted((current) => current ?? value);
    });
    return () => {
      alive = false;
    };
  }, []);

  const hush = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
  }, []);

  useEffect(() => {
    guideRef.current = legKey !== null && leg !== null ? createVoiceGuide(leg) : null;
    wasOffRouteRef.current = false;
    return hush;
  }, [legKey, leg, hush]);

  useEffect(() => {
    const guide = guideRef.current;
    if (!guide || !guidance || muted === null) return;
    if (wasOffRouteRef.current && !guidance.offRoute) guide.resetRoute();
    wasOffRouteRef.current = guidance.offRoute;
    // Pergunta mesmo no mudo: ao religar, a voz continua do ponto certo em vez de repetir o que passou.
    const clips = guide.next(guidance, speedMps);
    if (clips === null || muted) return;
    hush();
    stopRef.current = playClips(clips);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só uma leitura nova do GPS decide falar.
  }, [guidance]);

  const toggleMuted = useCallback(() => {
    const next = !(muted ?? false);
    setMuted(next);
    if (next) hush();
    void saveVoiceMuted(next);
  }, [muted, hush]);

  return { muted: muted ?? false, toggleMuted };
}
