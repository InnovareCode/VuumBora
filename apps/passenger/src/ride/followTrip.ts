/**
 * Segue uma corrida pelo canal de tempo real e repassa cada mudança à store. Puro (a porta entra por parâmetro) para ter
 * teste em `test/followTrip.test.mjs`.
 *
 * Regra que não pode se perder: o evento avisa só a FASE; motorista e código de embarque vêm de `port.status()`. A fase com
 * motorista só é aplicada DEPOIS dele, porque `/corrida` manda para a Home quem está nela sem motorista (achado da Íris em
 * 30/12: no aceite, a tela do passageiro voltava ao início). Se a leitura falhar, repete até conseguir ou a fase mudar.
 */
import type { GeoPoint, TripId, TripStatus } from '@vuumbora/domain';
import type { PassengerRidePort, TripDriverSummary } from '@vuumbora/api-client/passenger';
import type { TripFailureReason } from '@vuumbora/api-client/trip';

export interface FollowTripHandlers {
  readonly onStatus: (status: TripStatus) => void;
  readonly onDriver: (driver: TripDriverSummary) => void;
  readonly onPickupCode: (code: string | undefined) => void;
  /** Hora do embarque (ISO 8601), do servidor: o evento pode chegar bem depois, com a conexão de volta. */
  readonly onBoarded?: (startedAt: string) => void;
  readonly onFailed: (reason: TripFailureReason | undefined) => void;
  readonly onCompleted: () => void;
  /** Posição do motorista (`trip.location`): só depois de o motorista ser conhecido. */
  readonly onLocation?: (point: GeoPoint) => void;
  /** `true` descarta o evento (o cancelamento que a própria pessoa acabou de pedir). */
  readonly ignore?: (status: TripStatus) => boolean;
}

const WITH_DRIVER: readonly TripStatus[] = ['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'];
const RETRY_MS = 2000;

export function followTrip(port: Pick<PassengerRidePort, 'status' | 'subscribe'>, tripId: TripId, handlers: FollowTripHandlers, retryMs = RETRY_MS): () => void {
  let stopped = false;
  let driverKnown = false;
  /** Cada evento novo invalida a leitura do anterior. */
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function applyWithDriver(status: TripStatus, myTurn: number): Promise<void> {
    const result = await port.status(tripId).catch(() => undefined);
    if (stopped || myTurn !== turn) return;
    if (!result?.ok || !result.data.driver) {
      timer = setTimeout(() => void applyWithDriver(status, myTurn), retryMs);
      return;
    }
    driverKnown = true;
    handlers.onDriver(result.data.driver);
    handlers.onPickupCode(status === 'in_progress' ? undefined : result.data.pickupCode);
    handlers.onStatus(status);
    if (result.data.startedAt) handlers.onBoarded?.(result.data.startedAt);
  }

  async function readBoarding(myTurn: number): Promise<void> {
    const result = await port.status(tripId).catch(() => undefined);
    if (stopped || myTurn !== turn) return;
    if (!result?.ok) timer = setTimeout(() => void readBoarding(myTurn), retryMs);
    else if (result.data.startedAt) handlers.onBoarded?.(result.data.startedAt);
  }

  const unsubscribe = port.subscribe(tripId, (event) => {
    if (stopped) return;
    if (event.type === 'location') {
      if (driverKnown) handlers.onLocation?.(event.point);
      return;
    }
    if (event.type !== 'status' || handlers.ignore?.(event.status)) return;
    const { status } = event;
    const myTurn = ++turn;
    clearTimeout(timer);

    if (WITH_DRIVER.includes(status)) {
      if (!driverKnown) {
        void applyWithDriver(status, myTurn);
        return;
      }
      if (status === 'in_progress') handlers.onPickupCode(undefined); // o código só vale até o embarque (D-12)
      handlers.onStatus(status);
      if (status === 'in_progress' && handlers.onBoarded) void readBoarding(myTurn);
      return;
    }
    driverKnown = false; // voltou para a busca: o próximo motorista é outro
    handlers.onStatus(status);
    if (status === 'completed') handlers.onCompleted();
    if (status === 'failed') {
      void port.status(tripId).then((result) => {
        if (!stopped && myTurn === turn) handlers.onFailed(result.ok ? result.data.failureReason : undefined);
      });
    }
  });

  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribe();
  };
}
