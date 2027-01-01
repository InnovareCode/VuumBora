/**
 * Estado COMPARTILHADO de "ligado/desligado" do motorista (rodada 2 do F06). Antes era um `useState` dentro
 * da Home — remontar a tela (navegação) ou reabrir o app sempre voltava para `false`, mesmo com o servidor
 * ainda dizendo online (achado real: o motorista reabria o app e via "Offline" enquanto o despacho ainda o
 * mandava corrida). Movido para cá porque é um fato do SERVIDOR, não um detalhe de uma tela.
 *
 * Único ESCRITOR: `driverRideClient.ts` (`setDriverOnlineState`) — nunca uma tela chama `setState` direto
 * aqui. Este arquivo não importa `driverRideClient.ts` (evita ciclo, ver `feedback_quebrar_ciclo_import_
 * por_callback` na memória da Lyra): quem decide COMO e QUANDO reconciliar é o cliente da corrida; aqui só
 * mora o valor e quem lê (a Home, via `useDriverOnlineState`).
 */
import { create } from 'zustand';
import type { DriverAvailabilitySnapshot } from '@vuumbora/api-client/driver';

export type DriverOnlineStatus = 'offline' | 'online';

interface DriverOnlineState {
  readonly status: DriverOnlineStatus;
  /** O SERVIDOR desligou o motorista (ele não pediu): o aviso que a Home mostra até ele ligar ou desligar de novo. */
  readonly forcedOffline: Pick<DriverAvailabilitySnapshot, 'reason' | 'pausedUntil'> | null;
}

export const useDriverOnlineStore = create<DriverOnlineState>(() => ({ status: 'offline', forcedOffline: null }));

/** SÓ `driverRideClient.ts` chama isto — ver JSDoc do arquivo. */
export function setDriverOnlineState(online: boolean): void {
  useDriverOnlineStore.setState({ status: online ? 'online' : 'offline', forcedOffline: null });
}

/** SÓ `driverRideClient.ts` chama isto. */
export function setDriverForcedOffline(why: Pick<DriverAvailabilitySnapshot, 'reason' | 'pausedUntil'>): void {
  useDriverOnlineStore.setState({ status: 'offline', forcedOffline: why });
}

/** Hook de leitura para as telas (hoje só a Home). */
export function useDriverOnlineStatus(): DriverOnlineStatus {
  return useDriverOnlineStore((state) => state.status);
}

export function useDriverForcedOffline(): DriverOnlineState['forcedOffline'] {
  return useDriverOnlineStore((state) => state.forcedOffline);
}
