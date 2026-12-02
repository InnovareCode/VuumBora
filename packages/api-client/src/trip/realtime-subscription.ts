/**
 * `TripRealtimePort` por cima de uma `RealtimeConnection` (M5, fatia C7). Reusado pelos adaptadores `http`
 * de passageiro e motorista — os dois precisam da MESMA política de ressincronização (B5: "a porta
 * ressincroniza, não a tela") e da MESMA degradação para polling quando o socket não está de pé (§11,
 * "queda de rede de 30 s se recupera sozinha").
 *
 * Responsabilidades que o PROTOCOLO do servidor não cobre (confirmado em `apps/api/src/realtime/route.ts`:
 * `handleSubscribe` nunca responde nada, nem ecoa o estado atual):
 *
 * 1. **Entrega imediata ao assinar** (B5): todo `subscribe()` dispara um `status()` REST na hora, antes
 *    de qualquer evento do socket chegar.
 * 2. **Ressincroniza ao (re)conectar e ao ver `resync`** (§4.2/B5): sempre que a conexão abre (primeira
 *    vez ou depois de reconectar) ou o servidor manda `resync`, um novo `status()` REST é buscado — é
 *    esse REST, não o socket, que prova "nenhuma mudança foi perdida" depois de uma queda.
 * 3. **`seq` estritamente crescente**: eventos de `status` com `seq` menor ou igual ao último entregue são
 *    descartados — nunca entrega duplicado nem fora de ordem (mock e http têm de se comportar IGUAL aqui).
 * 4. **Degradação para polling** (§11): se a conexão não está `open` por mais que `pollGraceMs`, começa a
 *    perguntar `status()` por REST de tempos em tempos (`pollIntervalMs`) até o socket voltar.
 * 5. **Referência compartilhada por corrida**: duas chamadas a `subscribe(tripId, ...)` da MESMA conexão
 *    só desinscrevem no SERVIDOR quando a ÚLTIMA delas cancelar — uma tela fechando não pode calar outra
 *    tela que ainda observa a mesma corrida.
 */
import type { TripId, TripStatus } from '@vuumbora/domain';
import type { Result } from '../index';
import type { RealtimeConnection, TripEvent, TripRealtimePort } from './types';

export interface TripStatusSnapshot {
  readonly status: TripStatus;
  readonly seq: number;
}

export interface TripRealtimeSubscriberOptions {
  readonly connection: RealtimeConnection<never>;
  /** Normalmente `status(tripId)` da própria porta REST, já reduzido a `{status, seq}`. */
  readonly fetchStatus: (tripId: TripId) => Promise<Result<TripStatusSnapshot>>;
  readonly clock?: () => number;
  /** Cadência do polling de reserva (padrão 5 s). */
  readonly pollIntervalMs?: number;
  /** Espera antes de começar a poll quando a conexão não está `open` (padrão 3 s — não liga por uma reconexão rapidíssima). */
  readonly pollGraceMs?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_POLL_GRACE_MS = 3_000;

export function createTripRealtimeSubscriber(options: TripRealtimeSubscriberOptions): TripRealtimePort {
  const clock = options.clock ?? Date.now;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const pollGraceMs = options.pollGraceMs ?? DEFAULT_POLL_GRACE_MS;
  const { connection } = options;

  /** Quantos assinantes locais (`subscribe()` chamados por telas diferentes) querem esta corrida agora. */
  const refCounts = new Map<TripId, number>();

  function retainTrip(tripId: TripId): void {
    const next = (refCounts.get(tripId) ?? 0) + 1;
    refCounts.set(tripId, next);
    if (next === 1) connection.subscribeTrip(tripId);
  }
  function releaseTrip(tripId: TripId): void {
    const next = (refCounts.get(tripId) ?? 1) - 1;
    if (next <= 0) {
      refCounts.delete(tripId);
      connection.unsubscribeTrip(tripId);
    } else {
      refCounts.set(tripId, next);
    }
  }

  function subscribe(tripId: TripId, onEvent: (event: TripEvent) => void): () => void {
    let stopped = false;
    let lastDeliveredSeq = -1;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;

    function deliverStatus(status: TripStatus, seq: number): void {
      if (stopped) return;
      if (lastDeliveredSeq !== -1 && seq <= lastDeliveredSeq) return; // (3) nunca repetido nem fora de ordem
      lastDeliveredSeq = seq;
      onEvent({ type: 'status', seq, sentAt: new Date(clock()).toISOString(), status });
    }

    async function resync(): Promise<void> {
      const result = await options.fetchStatus(tripId);
      if (stopped) return;
      // Erro (404/não visível mais, rede): não entrega nada — igual ao mock, ausência não é evento.
      if (result.ok) deliverStatus(result.data.status, result.data.seq);
    }

    function stopPolling(): void {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
    }
    function clearGrace(): void {
      if (graceTimer) clearTimeout(graceTimer);
      graceTimer = null;
    }
    function armGrace(): void {
      clearGrace();
      graceTimer = setTimeout(() => {
        if (!stopped && pollTimer === null) pollTimer = setInterval(() => void resync(), pollIntervalMs);
      }, pollGraceMs);
    }

    const unsubscribeState = connection.onStateChange((state) => {
      if (stopped) return;
      if (state === 'open') {
        clearGrace();
        stopPolling();
        void resync(); // (2) 1º evento depois de (re)conectar é o estado atual, sem seq repetido
      } else {
        armGrace(); // (4)
      }
    });
    const unsubscribeEvent = connection.onEvent((event) => {
      if (stopped) return;
      if (event.type === 'trip.status' && event.tripId === tripId) {
        deliverStatus(event.status, event.seq);
      } else if (event.type === 'trip.location' && event.tripId === tripId) {
        onEvent({
          type: 'location',
          seq: event.seq,
          sentAt: event.sentAt,
          point: event.point,
          at: event.at,
          ...(event.heading !== undefined ? { heading: event.heading } : {}),
        });
      } else if (event.type === 'resync') {
        void resync(); // (2)
      }
    });

    retainTrip(tripId);
    void resync(); // (1) entrega imediata, não importa o estado da conexão
    if (connection.getState() !== 'open') armGrace();

    return () => {
      if (stopped) return;
      stopped = true;
      clearGrace();
      stopPolling();
      unsubscribeState();
      unsubscribeEvent();
      releaseTrip(tripId);
    };
  }

  return { subscribe };
}
