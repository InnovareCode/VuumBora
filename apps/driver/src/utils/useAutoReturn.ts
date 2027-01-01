import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useSecondsUntil } from '@vuumbora/ui';

/**
 * Contagem para a tela sair sozinha. Só corre com `ready` e a tela na frente: abrir "Relatar um problema" pausa, e a
 * volta recomeça do total. Devolve os segundos que faltam, ou `null` enquanto não conta.
 */
export function useAutoReturn(ready: boolean, seconds: number, onReturn: () => void): number | null {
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
    }, [ready, seconds]),
  );

  const left = useSecondsUntil(until);
  return until === null ? null : left;
}
