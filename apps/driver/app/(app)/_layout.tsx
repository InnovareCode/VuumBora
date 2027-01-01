import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { ConsentChecking } from '../../src/components/legal/ConsentChecking';
import { ConsentReacceptScreen } from '../../src/components/legal/ConsentReacceptScreen';
import { useConsentGate } from '../../src/legal/useConsentGate';
import { stackScreenOptions } from '../../src/navigation/stackScreenOptions';
import { useActiveTripNavigation } from '../../src/ride/useActiveTripNavigation';
import { RideChat } from '../../src/ride/rideChat';
import { useActiveTripId } from '../../src/ride/activeRideStore';
import { useDriverOnlineStatus } from '../../src/ride/driverOnlineStore';
import { useAvailabilityWatch } from '../../src/ride/useAvailabilityWatch';
import { useScreenAwake } from '../../src/utils/useScreenAwake';
import { prepareOfferNotifications } from '../../src/ride/offerNotifier';
import { useOfferNotifications } from '../../src/ride/useOfferNotifications';

/**
 * Rotas do produto: só montadas com sessão (ver `Stack.Protected` em `app/_layout.tsx`). A Home é o `index`.
 *
 * Portão do reaceite (B3 do passageiro, replicado na B2): antes de montar as rotas, `useConsentGate` pergunta a `me()`
 * se há Termos/Política com versão nova ainda não aceita. Há: a tela de reaceite ocupa o lugar do `Stack` (URL direta
 * e deep link não a contornam); aceitou, as rotas montam na URL em que a pessoa estava. Não há (ou a API está sem
 * textos, ou `me()` falhou): segue. Ver `src/legal/useConsentGate.ts` para o que cada caso significa.
 */
export const unstable_settings = { anchor: 'index' };

export default function AppLayout() {
  const { gate, clear } = useConsentGate();
  // Só liga a navegação automática com o `Stack` de fato montado (nunca durante o reaceite/checagem,
  // onde `/oferta` nem existe no navegador ainda).
  useOfferNotifications(gate.status === 'clear');
  // Online ou em corrida, em qualquer tela: com a tela apagada a oferta passaria sem ninguém ver.
  const online = useDriverOnlineStatus() === 'online';
  const inTrip = useActiveTripId() !== null;
  useScreenAwake(online || inTrip);
  useEffect(() => {
    if (online) void prepareOfferNotifications().catch(() => undefined);
  }, [online]);
  useAvailabilityWatch(online && !inTrip);
  useActiveTripNavigation(gate.status === 'clear');

  if (gate.status === 'checking') return <ConsentChecking />;
  if (gate.status === 'reaccept') return <ConsentReacceptScreen pending={gate.pending} onDone={clear} />;
  return (
    <>
      <Stack screenOptions={stackScreenOptions}>
        {/* M06 (PP-10): modal de tela cheia sobre a M05 — sem gesto de arrastar pra fechar (recusar é
            decisão, D-34; o voltar do Android também não fecha, tratado dentro da própria tela). */}
        <Stack.Screen name="oferta" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        {/* M07/M08/M09 (PP-10): em corrida ativa não se volta por gesto (D-32); o voltar do Android
            sem destino na pilha minimiza o app sozinho, sem tratamento extra aqui. */}
        <Stack.Screen name="corrida" options={{ gestureEnabled: false }} />
      </Stack>
      <RideChat />
    </>
  );
}
