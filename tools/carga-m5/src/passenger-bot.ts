/**
 * Robô PASSAGEIRO do arnês C8. Cada robô pede, espera a corrida chegar a um estado TERMINAL (ou quase:
 * `driver_assigned` já basta para liberar a próxima rodada, já que o motorista avança por fora) e pede de
 * novo, até a cota global de pedidos (`RequestBudget`) se esgotar. Uma fração dos pedidos tenta cancelar
 * quase no mesmo instante do pedido — a corrida com o `dispatch`/aceite real é o adversário "cancelamento no
 * mesmo instante do aceite" do §11, sem coordenação artificial: a competição vem do TIMING de verdade.
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { FastifyBaseLogger } from 'fastify';
import { cancelPassengerTrip, getPassengerTripStatus, requestTrip } from '../../../apps/api/src/trips/passenger-service.js';
import { insertFareQuote } from './fixtures.js';
import { bump, sleep, type Stats } from './stats.js';

export interface RequestBudget {
  claim(): boolean;
  /** Pedido reservado que NÃO virou corrida de verdade (falha do `requestTrip`) — devolve a cota para outra tentativa, sua ou de outro robô, contar como um dos 200. */
  release(): void;
}

export function createRequestBudget(total: number): RequestBudget {
  let remaining = total;
  return {
    claim() {
      if (remaining <= 0) return false;
      remaining--;
      return true;
    },
    release() {
      remaining++;
    },
  };
}

const TERMINAL = new Set(['completed', 'cancelled', 'failed']);
const SETTLE_TIMEOUT_MS = 45_000;
const POLL_MS = 150;

export interface PassengerBotHandle {
  stop(): void;
  done: Promise<void>;
}

export function startPassengerBot(
  apiPool: Pool,
  ownerPool: Pool,
  log: FastifyBaseLogger,
  stats: Stats,
  passengerId: string,
  budget: RequestBudget,
  pCancelRace: number,
): PassengerBotHandle {
  const deps = { pool: apiPool, log, allowUnbilledTrips: true };
  let stopped = false;

  const done = (async () => {
    while (!stopped && budget.claim()) {
      const quoteId = await insertFareQuote(ownerPool, passengerId);
      const outcome = await requestTrip(deps, passengerId, { quoteId, paymentMethodId: 'test' }, randomUUID());
      if (outcome.kind !== 'ok') {
        bump(stats.requestFailed, outcome.kind);
        budget.release();
        continue;
      }
      stats.requested++;
      const tripId = outcome.tripId;

      if (Math.random() < pCancelRace) {
        await sleep(Math.floor(Math.random() * 300)); // corrida de VERDADE: o despacho/aceite roda no mesmo intervalo, em paralelo.
        const res = await cancelPassengerTrip(deps, passengerId, tripId, 'change_of_plans', randomUUID());
        if (res.kind === 'ok') stats.tripCancelledByPassenger++;
        else stats.tripCancelledByPassengerRefused++; // o aceite venceu primeiro — esperado, não é bug.
      }

      const deadline = Date.now() + SETTLE_TIMEOUT_MS;
      let settled = false;
      while (Date.now() < deadline) {
        const status = await getPassengerTripStatus(apiPool, passengerId, tripId);
        if (status.kind === 'ok' && TERMINAL.has(status.snapshot.status)) {
          settled = true;
          if (status.snapshot.status === 'failed') stats.tripFailed++;
          break;
        }
        await sleep(POLL_MS);
      }
      if (!settled) {
        stats.stuckTrips++;
        break; // não insiste: um pedido novo bateria em active_trip_exists enquanto esta corrida não terminar.
      }
    }
  })();

  return {
    stop() {
      stopped = true;
    },
    done,
  };
}
