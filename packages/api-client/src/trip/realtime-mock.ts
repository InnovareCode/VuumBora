/**
 * Mock de `RealtimeConnection` (M5 §4.1/§4.2) — multiplexa `trip.status`/`trip.location` de toda
 * corrida assinada sobre a MESMA `TripStore` que os mocks de passageiro/motorista já usam (B5: a
 * ressincronização mora na porta/conexão, não na tela — `store.subscribe` já entrega o estado atual
 * na hora de assinar, e isso chega aqui como o primeiro `trip.status` de cada corrida).
 *
 * **Eventos que este módulo não conhece** (`offer.created`/`offer.revoked`/`driver.availability`,
 * só do motorista): este arquivo é NEUTRO (`../driver` nunca é importado daqui — ver JSDoc de
 * `RealtimeConnection` em `./types`). Por isso `control.emit` existe e só aceita `TExtra` (NUNCA um
 * evento de base — esses o próprio módulo já emite sozinho, por `connect()`/`subscribeTrip`): é o
 * motorista (que já tem `DriverOfferPort.subscribeOffers`) quem repassa `offer.*` para dentro desta
 * conexão — ver `createMockDriverRidePort`, que cria a conexão com `TExtra = OfferEvent |
 * DriverAvailabilityEvent` e liga `offerPort.subscribeOffers(control.emit)`.
 *
 * Não há reconexão automática aqui (§4.2 diz que a política de espera é do adaptador `http`, C7):
 * este mock só modela UMA tentativa de `connect()` por vez, e os fechamentos do servidor
 * (`forceClose`) para quem quiser testar contra eles.
 */
import { createTripStore } from './mock-store';
import type { TripStore } from './mock-store';
import type { RealtimeCloseReason, RealtimeConnection, RealtimeConnectionState, RealtimeServerEvent } from './types';
import type { TripId } from '@vuumbora/domain';

export interface MockRealtimeConnectionOptions {
  readonly clock?: () => number;
  /** Compartilhe com os mocks de passageiro/motorista para a conexão ver as MESMAS corridas. */
  readonly store?: TripStore;
  readonly accountType: 'passenger' | 'driver';
  /** Simula a autenticação por quadro (§4.2): token inválido fecha com `auth_invalid` (4401) ao conectar. Padrão: sempre válido. */
  readonly isTokenValid?: () => boolean;
  /** ISO 8601 — vai em `auth.ok`. Padrão: 1h a partir de agora (só para o campo não ficar vazio). */
  readonly tokenExpiresAt?: () => string;
}

export interface MockRealtimeConnectionControl<TExtra extends { readonly type: string } = never> {
  /**
   * Injeta um evento EXTRA, como se tivesse vindo do servidor — é como o motorista pluga
   * `offer.created`/`offer.revoked`/`driver.availability` (eventos que este módulo NEUTRO não
   * conhece). Só `TExtra`, nunca um evento de base (`trip.status` etc.): esses nascem do próprio
   * `connect()`/`subscribeTrip`, nunca de fora. Sem efeito fora de `open` (o servidor real nunca
   * manda quadro antes do `auth.ok`).
   */
  emit(event: TExtra): void;
  /** Fecha como se o SERVIDOR tivesse mandado — para testar `4409`/`4429`/`1012`/`4408` sem depender de rede. */
  forceClose(reason: RealtimeCloseReason): void;
}

export interface MockRealtimeConnection<TExtra extends { readonly type: string } = never> {
  readonly connection: RealtimeConnection<TExtra>;
  readonly control: MockRealtimeConnectionControl<TExtra>;
}

const DEFAULT_TOKEN_TTL_MS = 60 * 60 * 1000;

export function createMockRealtimeConnection<TExtra extends { readonly type: string } = never>(
  options: MockRealtimeConnectionOptions,
): MockRealtimeConnection<TExtra> {
  const clock = options.clock ?? Date.now;
  const store = options.store ?? createTripStore(clock);
  const isTokenValid = options.isTokenValid ?? (() => true);
  const tokenExpiresAt = options.tokenExpiresAt ?? (() => new Date(clock() + DEFAULT_TOKEN_TTL_MS).toISOString());

  let state: RealtimeConnectionState = 'idle';
  const stateListeners = new Set<(state: RealtimeConnectionState, reason?: RealtimeCloseReason) => void>();
  const eventListeners = new Set<(event: RealtimeServerEvent | TExtra) => void>();
  const desired = new Set<TripId>();
  const wired = new Map<TripId, () => void>();

  function setState(next: RealtimeConnectionState, reason?: RealtimeCloseReason): void {
    state = next;
    for (const listener of stateListeners) listener(next, reason);
  }

  // Sem `as`: todo chamador interno manda um `RealtimeServerEvent` de verdade, que já é membro da
  // união `RealtimeServerEvent | TExtra` por construção — é esse o ponto do redesenho (achado da
  // Nova): o parâmetro genérico só ACRESCENTA, nunca troca o que `onEvent` entrega.
  function emitEvent(event: RealtimeServerEvent | TExtra): void {
    for (const listener of eventListeners) listener(event);
  }

  function wireTrip(tripId: TripId): void {
    if (wired.has(tripId)) return;
    const unsubscribe = store.subscribe(tripId, (event) => {
      const mapped: RealtimeServerEvent =
        event.type === 'status'
          ? { type: 'trip.status', tripId, seq: event.seq, status: event.status, sentAt: event.sentAt }
          : {
              type: 'trip.location',
              tripId,
              seq: event.seq,
              point: event.point,
              at: event.at,
              sentAt: event.sentAt,
              ...(event.heading !== undefined ? { heading: event.heading } : {}),
            };
      emitEvent(mapped);
    });
    wired.set(tripId, unsubscribe);
  }

  function unwireAll(): void {
    for (const unsubscribe of wired.values()) unsubscribe();
    wired.clear();
  }

  const connection: RealtimeConnection<TExtra> = {
    getState: () => state,
    onStateChange(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
    connect() {
      if (state === 'connecting' || state === 'open') return; // já em andamento — connect() não é reentrante
      setState('connecting');
      if (!isTokenValid()) {
        setState('closed', 'auth_invalid'); // 4401
        return;
      }
      setState('open');
      emitEvent({
        type: 'auth.ok',
        accountType: options.accountType,
        tokenExpiresAt: tokenExpiresAt(),
        serverTime: new Date(clock()).toISOString(),
      });
      for (const tripId of desired) wireTrip(tripId); // assinaturas pedidas antes de abrir, honradas agora
    },
    subscribeTrip(tripId) {
      desired.add(tripId);
      if (state === 'open') wireTrip(tripId);
    },
    unsubscribeTrip(tripId) {
      desired.delete(tripId);
      wired.get(tripId)?.();
      wired.delete(tripId);
    },
    close() {
      unwireAll();
      desired.clear();
      setState('closed', 'client');
    },
  };

  const control: MockRealtimeConnectionControl<TExtra> = {
    emit(event) {
      if (state === 'open') emitEvent(event); // servidor real nunca manda quadro antes do auth.ok
    },
    forceClose(reason) {
      unwireAll();
      setState('closed', reason);
    },
  };

  return { connection, control };
}
