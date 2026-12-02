/**
 * `true` quando o canal de tempo real da corrida (M5 §4.2) JÁ esteve aberto nesta sessão e caiu agora —
 * nunca dispara no 1º handshake (o `connecting` inicial, ao entrar na sessão, não é uma queda) nem em
 * modo `mock` (não existe canal de verdade; a corrida sempre "está conectada"). `/corrida` usa isto para
 * acender o `NetworkBanner` mesmo com o APARELHO online: a internet pode estar de pé e o SOCKET ter
 * caído (servidor reiniciou, `4409` substituído por outra sessão, etc.) — são avisos diferentes do
 * `useNetworkStatus` (conectividade do aparelho).
 *
 * A degradação de dados (ressincronizar por REST enquanto o socket não volta) já mora na PORTA
 * (`createTripRealtimeSubscriber`, B5/§11) — este hook é só o AVISO visual, nunca lógica de retry.
 */
import { useSyncExternalStore } from 'react';
import { passengerRide } from './passengerRideClient';

/** Mock: nunca houve canal — não tem o que cair. Só muda para `true` depois de `realtime` abrir de fato. */
let everOpened = passengerRide.mode !== 'http';

function subscribe(listener: () => void): () => void {
  if (passengerRide.mode !== 'http') return () => {};
  return passengerRide.realtime.onStateChange((state) => {
    if (state === 'open') everOpened = true;
    listener();
  });
}

function snapshot(): boolean {
  if (passengerRide.mode !== 'http') return false;
  return everOpened && passengerRide.realtime.getState() !== 'open';
}

export function useRideConnectionWarning(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
