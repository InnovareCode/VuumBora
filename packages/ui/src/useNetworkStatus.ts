/**
 * useNetworkStatus (C-01, `docs/padrao-premium-telas.md` §15/§12 "Sem rede"): estado de
 * conectividade via `@react-native-community/netinfo` (PP-8, versão travada na do Expo SDK
 * 58 — `12.0.1`), somado, no web, aos eventos `online`/`offline` do próprio navegador.
 *
 * Por que as duas fontes no web: no Chromium o NetInfo escuta só `navigator.connection`
 * (`change`) e ignora `online`/`offline` do `window` — um corte de rede que só dispara o
 * segundo nunca chegava às telas (achado da Íris, onda 4 e D6; detalhes em `browserOnline.ts`).
 * Antes disto o motorista tinha um contorno local (`useRobustOnlineStatus`), removido quando
 * a correção passou a valer para os dois apps aqui.
 *
 * iOS/Android: só o NetInfo (módulo nativo); `getBrowserOnlineWindow()` devolve `undefined`
 * fora do navegador e o lado do navegador fica "online" para sempre. Continua sem prova em
 * aparelho (ver PENDÊNCIAS dos handoffs do C-01).
 *
 * Toda a fiação mora em `subscribeNetworkStatus` (sem React), e o hook só guarda o valor: é o
 * que deixa `test/useNetworkStatus.test.ts` exercitar ESTE módulo de verdade (com `react-native`
 * e o NetInfo falsos) e morrer se a parte do navegador sumir — ressalva R2 da Íris em c87ac9b
 * (desfazendo a correção, a suíte antiga continuava verde).
 */
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { combineOnline, getBrowserOnlineWindow, isNetInfoOnline, subscribeBrowserOnline } from './browserOnline';

/**
 * Assina as duas fontes e entrega a `onChange` o valor combinado sempre que ele MUDA (a 1ª entrega é a do estado atual
 * do navegador, no web). Devolve a função que desliga tudo; resposta do NetInfo que chegue depois dela é ignorada.
 */
export function subscribeNetworkStatus(onChange: (online: boolean) => void): () => void {
  let active = true;
  let netInfoOnline = true;
  let browserOnline = true;
  let last: boolean | undefined;

  const emit = () => {
    if (!active) return;
    const next = combineOnline(netInfoOnline, browserOnline);
    if (next === last) return;
    last = next;
    onChange(next);
  };

  NetInfo.fetch()
    .then((state) => {
      netInfoOnline = isNetInfoOnline(state);
      emit();
    })
    .catch(() => {});
  const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
    netInfoOnline = isNetInfoOnline(state);
    emit();
  });

  const win = Platform.OS === 'web' ? getBrowserOnlineWindow() : undefined;
  const unsubscribeBrowser = win
    ? subscribeBrowserOnline(win, (online) => {
        browserOnline = online;
        emit();
      })
    : undefined;

  return () => {
    active = false;
    unsubscribeNetInfo();
    unsubscribeBrowser?.();
  };
}

/** `true` = conectado E a internet é alcançável. `false` quando qualquer fonte diz que não. */
export function useNetworkStatus(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => subscribeNetworkStatus(setOnline), []);
  return online;
}
