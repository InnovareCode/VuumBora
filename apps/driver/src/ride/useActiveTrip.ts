import { useCallback, useEffect, useRef, useState } from 'react';
import type { Result } from '@vuumbora/api-client';
import type { DriverCancelReason, DriverTripSnapshot } from '@vuumbora/api-client/driver';
import { failWith } from '@vuumbora/api-client/trip';
import type { TripStatus } from '@vuumbora/domain';
import { endActiveTrip, getDriverTripPort, loadActiveTrip, newIdempotencyKey } from './driverRideClient';
import { createActionKeys, isStaleSnapshot, rideViewOf, type RideEnd, type RidePhase } from './rideTripModel';

const LOAD_RETRY_MS = 5_000;

export interface ActiveTrip {
  readonly trip: DriverTripSnapshot | null;
  /** `null` = a corrida acabou (ver `end`) ou ainda não carregou. */
  readonly phase: RidePhase | null;
  readonly end: RideEnd | null;
  /** Só enquanto não há corrida nenhuma na tela; depois da 1ª leitura, uma falha não apaga o que já se sabe. */
  readonly loadFailed: boolean;
  reload(): void;
  arrived(): Promise<Result<DriverTripSnapshot>>;
  start(pickupCode: string): Promise<Result<DriverTripSnapshot>>;
  complete(): Promise<Result<DriverTripSnapshot>>;
  cancel(reason?: DriverCancelReason): Promise<Result<{ readonly status: TripStatus }>>;
}

/**
 * A corrida ativa vista pela tela `/corrida`: carrega, assina as mudanças e executa as ações, nos dois modos. A fase é
 * SEMPRE a do último snapshot do servidor (ou do mock); nenhuma ação muda a tela antes da resposta. `409`/`404` relê a
 * corrida, porque ela mudou por fora.
 */
export function useActiveTrip(devPhase: RidePhase | undefined): ActiveTrip {
  const [trip, setTrip] = useState<DriverTripSnapshot | null>(null);
  const [end, setEnd] = useState<RideEnd | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const tripRef = useRef<DriverTripSnapshot | null>(null);
  const endedRef = useRef(false);
  const mountedRef = useRef(true);
  const [keys] = useState(() => createActionKeys(newIdempotencyKey));

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const finish = useCallback((reason: RideEnd) => {
    if (endedRef.current || !mountedRef.current) return;
    endedRef.current = true;
    endActiveTrip();
    setEnd(reason);
  }, []);

  const apply = useCallback(
    (next: DriverTripSnapshot) => {
      if (endedRef.current || !mountedRef.current || isStaleSnapshot(tripRef.current, next)) return;
      tripRef.current = next;
      setTrip(next);
      const view = rideViewOf(next.status);
      if ('end' in view) finish(view.end);
    },
    [finish],
  );

  const refresh = useCallback(async () => {
    const current = tripRef.current;
    if (!current) return;
    const result = await getDriverTripPort().status(current.tripId);
    if (result.ok) apply(result.data);
    else if (result.error.kind === 'not_found') finish('gone');
  }, [apply, finish]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void loadActiveTrip(devPhase).then((result) => {
      if (!active) return;
      if (result.ok) {
        setLoadFailed(false);
        if (result.data) apply(result.data);
        else finish('gone');
      } else if (result.error.kind === 'not_found') {
        finish('gone');
      } else {
        setLoadFailed(true);
        timer = setTimeout(() => setLoadAttempt((count) => count + 1), LOAD_RETRY_MS);
      }
    });
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [apply, finish, devPhase, loadAttempt]);

  const tripId = trip?.tripId;
  useEffect(() => {
    if (tripId === undefined) return undefined;
    return getDriverTripPort().subscribe(tripId, (event) => {
      if (event.type !== 'status') return;
      const current = tripRef.current;
      if (current && event.seq <= current.seq) return;
      if (event.status === 'cancelled') finish('cancelled');
      else void refresh();
    });
  }, [tripId, refresh, finish]);

  async function act<T>(name: string, run: (current: DriverTripSnapshot, key: string) => Promise<Result<T>>): Promise<Result<T>> {
    const current = tripRef.current;
    if (!current) return failWith({ kind: 'unavailable', retryable: true });
    const signature = `${current.tripId}:${name}`;
    const result = await run(current, keys.keyFor(signature));
    keys.settle(signature, result);
    if (!result.ok && (result.error.kind === 'conflict' || result.error.kind === 'not_found')) await refresh();
    return result;
  }

  async function transition(name: string, run: (current: DriverTripSnapshot, key: string) => Promise<Result<DriverTripSnapshot>>) {
    const result = await act(name, run);
    if (result.ok) apply(result.data);
    return result;
  }

  return {
    trip,
    phase: trip && end === null ? phaseOrNull(trip.status) : null,
    end,
    loadFailed: loadFailed && trip === null,
    reload: () => setLoadAttempt((count) => count + 1),
    arrived: () => transition('arrived', (current, key) => getDriverTripPort().arrived(current.tripId, key)),
    // O código entra na assinatura: outro código é outra ação e precisa de outra chave.
    start: (pickupCode) => transition(`start:${pickupCode}`, (current, key) => getDriverTripPort().start(current.tripId, { pickupCode }, key)),
    complete: () => transition('complete', (current, key) => getDriverTripPort().complete(current.tripId, {}, key)),
    async cancel(reason) {
      const result = await act(`cancel:${reason ?? ''}`, (current, key) =>
        getDriverTripPort().cancel(current.tripId, reason !== undefined ? { reason } : {}, key),
      );
      if (result.ok) {
        endedRef.current = true; // foi ele quem cancelou: o aviso "a corrida foi cancelada" não é para ele
        endActiveTrip();
      }
      return result;
    },
  };
}

function phaseOrNull(status: TripStatus): RidePhase | null {
  const view = rideViewOf(status);
  return 'phase' in view ? view.phase : null;
}
