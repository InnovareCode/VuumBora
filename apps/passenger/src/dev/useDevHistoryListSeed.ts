import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { seedCompletedTrip } from './useDevHistorySeed';

/**
 * `?devSeed=1` em `/historico` (SÓ `__DEV__`, mock) — pedido do dono (achado em captura, 31/12/2026):
 * a P11 só tinha sido fotografada no estado VAZIO (`historico.tsx` começa sem nenhuma viagem no
 * mock). Pra provar a LISTA de verdade — texto comprido não quebrando torto, valor alto não
 * espremendo o resto da linha — semeia 2 corridas completas no mesmo mock antes da tela carregar:
 *
 * 1. Destino com `label` (o campo que o card da lista mostra) bem mais longo que qualquer um de
 *    `MOCK_SAVED_PLACES`, categoria 'conforto' (índice 1 — a única `enabled:true` além da padrão, e
 *    a de maior valor do mock).
 * 2. Destino curto (`MOCK_SAVED_PLACES[0]`, "Casa"), categoria padrão — linha de contraste, pra não
 *    testar só o caso extremo.
 *
 * Mesma técnica de `useDevHistorySeed.ts` (quote→request→`control.advance` até `completed`); só
 * muda em rodar 2 vezes em sequência (a 2ª só começa depois da 1ª terminar — o mock não foi pensado
 * pra duas corridas "ativas" ao mesmo tempo).
 */
export function useDevHistoryListSeed(active: boolean): { readonly done: boolean } {
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!__DEV__ || !active) return;
    let cancelled = false;
    (async () => {
      await seedCompletedTrip(
        {
          // O card da lista mostra `destination.label` (`historico.tsx`), não `.address` — achado da
          // varredura: a 1ª versão deste seed deixava o `label` curto ("Endereço de teste") e só o
          // `.address` comprido, que a lista nunca lê. Pra testar "nome comprido" de verdade, tem que
          // ser o `label` mesmo.
          label: 'Rua Doutor José Augusto Bezerra de Medeiros, 4850, Bloco C, Apto 1203 — Capim Macio, Natal - RN',
          address: 'Rua Doutor José Augusto Bezerra de Medeiros, 4850, Bloco C, Apto 1203 — Capim Macio, Natal - RN',
          point: { latitude: -5.858, longitude: -35.206 },
        },
        1,
      );
      if (cancelled) return;
      await seedCompletedTrip();
      if (cancelled) return;
      setDone(true);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return { done };
}

/** `?devSeed=1` só dispara em `__DEV__` — mesmo padrão de `useDevSeedParam` em `useDevHistorySeed.ts`. */
export function useDevHistoryListSeedParam(): boolean {
  const { devSeed } = useLocalSearchParams<{ devSeed?: string }>();
  return __DEV__ && devSeed === '1';
}

