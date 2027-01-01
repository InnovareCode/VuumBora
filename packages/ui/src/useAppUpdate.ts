/**
 * Atualização do app (docs/atualizacao-dos-apps.md). O `expo-updates` já procura e baixa a novidade a cada abertura; isto
 * cobre quem deixa o app aberto por dias: ao voltar para a frente (no máximo a cada 10 min) procura de novo.
 *
 * O que foi baixado entra na próxima abertura ou quando a pessoa toca. Depois de 5 min fora do app ele também entra ao
 * voltar, e SÓ com `canRestart` (tela inicial, sem corrida nem motorista online): nunca no meio de uma viagem.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Updates from 'expo-updates';

const CHECK_EVERY_MS = 10 * 60_000;
const AWAY_LONG_ENOUGH_MS = 5 * 60_000;
/** Fora do componente: a tela inicial remonta o aviso a toda hora (painel minimizado, ficar online) e não pode zerar o
 * prazo. Começa na abertura do app, quando quem procura o código é o próprio `expo-updates`. */
let lastCodeCheck = Date.now();
const codeCheckIsDue = () => Date.now() - lastCodeCheck >= CHECK_EVERY_MS;
/** Só o app instalado no Android: no navegador e em desenvolvimento não há o que atualizar. */
const ACTIVE = Platform.OS === 'android' && !__DEV__ && Updates.isEnabled;

export interface AppUpdateState<Status> {
  readonly active: boolean;
  /** Número da parte nativa instalada. */
  readonly runtime: string;
  readonly ready: boolean;
  readonly status: Status | null;
  readonly checking: boolean;
  readonly restart: () => void;
  readonly check: () => void;
}

/** `loadStatus` deve ser estável (função de módulo) e devolver `null` em falha. */
export function useAppUpdate<Status>(loadStatus: () => Promise<Status | null>, canRestart: boolean): AppUpdateState<Status> {
  const { isUpdatePending } = Updates.useUpdates();
  const [status, setStatus] = useState<Status | null>(null);
  const [checking, setChecking] = useState(false);
  const leftAt = useRef<number | null>(null);
  const mayReload = useRef(false);
  mayReload.current = canRestart && isUpdatePending;

  const restart = useCallback(() => {
    void Updates.reloadAsync().catch(() => undefined);
  }, []);

  const run = useCallback(
    async (fetchCode: boolean) => {
      if (!ACTIVE) return;
      if (fetchCode) lastCodeCheck = Date.now();
      setChecking(true);
      try {
        const next = await loadStatus();
        // Sem resposta não apaga o que já se sabia.
        if (next !== null) setStatus(next);
        if (fetchCode && (await Updates.checkForUpdateAsync()).isAvailable) await Updates.fetchUpdateAsync();
      } catch {
        // Sem internet ou servidor fora: fica para a próxima.
      } finally {
        setChecking(false);
      }
    },
    [loadStatus],
  );

  useEffect(() => {
    void run(codeCheckIsDue());
    const subscription = AppState.addEventListener('change', (next) => {
      if (!ACTIVE) return;
      if (next === 'background') {
        leftAt.current = Date.now();
        return;
      }
      if (next !== 'active') return;
      const away = leftAt.current === null ? 0 : Date.now() - leftAt.current;
      leftAt.current = null;
      if (mayReload.current && away >= AWAY_LONG_ENOUGH_MS) restart();
      else if (codeCheckIsDue()) void run(true);
    });
    return () => subscription.remove();
  }, [restart, run]);

  const check = useCallback(() => void run(true), [run]);
  return { active: ACTIVE, runtime: Updates.runtimeVersion ?? '', ready: isUpdatePending, status, checking, restart, check };
}
