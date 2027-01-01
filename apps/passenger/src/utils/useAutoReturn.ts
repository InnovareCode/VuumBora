import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useSecondsUntil } from '@vuumbora/ui';

/**
 * Contagem para a tela sair sozinha (irmã da do motorista). Só corre com `ready` e a tela na frente: abrir a ajuda pausa, e a
 * volta recomeça do total. `activity` mudou (a pessoa tocou em algo): recomeça também. Devolve os segundos que faltam, ou `null` enquanto não conta.
 */
export function useAutoReturn(ready: boolean, seconds: number, activity: string, onReturn: () => void): number | null {
  const [until, setUntil] = useState<number | null>(null);
  const action = useRef(onReturn);
  action.current = onReturn;

  useFocusEffect(
    useCallback(() => {
      if (!ready) return undefined;
      setUntil(Date.now() + seconds * 1000);
      const timer = setTimeout(() => action.current(), seconds * 1000);
      return () => {
        clearTimeout(timer);
        setUntil(null);
      };
    }, [ready, seconds, activity]),
  );

  const left = useSecondsUntil(until);
  return until === null ? null : left;
}
