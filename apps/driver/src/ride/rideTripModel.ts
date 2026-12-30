/**
 * Regras puras da corrida ativa do motorista (M07 a M10), sem dependência nativa para serem testáveis fora do Metro.
 * Quem fala com o servidor é o `driverRideClient.ts`; quem junta tudo para a tela é o `useActiveTrip.ts`.
 */
import type { Result } from '@vuumbora/api-client';
import type { GeoPoint, TripStatus } from '@vuumbora/domain';

export type RidePhase = 'en_route' | 'arrived' | 'in_progress';

/** Por que a corrida deixou de ser deste motorista: concluída, cancelada, ou não é mais dele (devolvida, reatribuída). */
export type RideEnd = 'completed' | 'cancelled' | 'gone';

export type RideView = { readonly phase: RidePhase } | { readonly end: RideEnd };

/** O que o status do SERVIDOR significa para esta tela — a tela nunca avança de fase por conta própria. */
export function rideViewOf(status: TripStatus): RideView {
  switch (status) {
    case 'driver_assigned':
    case 'driver_en_route':
      return { phase: 'en_route' };
    case 'driver_arrived':
      return { phase: 'arrived' };
    case 'in_progress':
      return { phase: 'in_progress' };
    case 'completed':
      return { end: 'completed' };
    case 'cancelled':
      return { end: 'cancelled' };
    default:
      return { end: 'gone' };
  }
}

/** Resposta atrasada (`seq` menor) da MESMA corrida não pode desfazer uma fase mais nova já mostrada. */
export function isStaleSnapshot<T extends { readonly tripId: string; readonly seq: number }>(current: T | null, next: T): boolean {
  return current !== null && current.tripId === next.tripId && next.seq < current.seq;
}

export interface ActionKeys {
  /** A MESMA ação (mesma assinatura) reusa a chave até o servidor responder de verdade. */
  keyFor(signature: string): string;
  /** Resposta definitiva: a próxima tentativa é uma ação nova. Rede/servidor fora mantém a chave. */
  settle(signature: string, result: Result<unknown>): void;
}

/**
 * Chave de idempotência por ação. Sem resposta (rede caiu depois do envio), o servidor pode TER aplicado a ação:
 * repetir com chave nova viraria `409`; repetir com a mesma devolve o resultado gravado.
 */
export function createActionKeys(newKey: () => string): ActionKeys {
  const pending = new Map<string, string>();
  return {
    keyFor(signature) {
      const known = pending.get(signature);
      if (known !== undefined) return known;
      const key = newKey();
      pending.set(signature, key);
      return key;
    },
    settle(signature, result) {
      if (!result.ok && (result.error.kind === 'network' || result.error.kind === 'unavailable')) return;
      pending.delete(signature);
    },
  };
}

const EARTH_RADIUS_M = 6_371_000;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Distância em LINHA RETA (haversine), em metros — a tela sempre diz "em linha reta", nunca a trata como rota. */
export function straightLineMeters(from: GeoPoint, to: GeoPoint): number {
  const dLat = toRadians(to.latitude - from.latitude);
  const dLng = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) * Math.cos(toRadians(to.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}
