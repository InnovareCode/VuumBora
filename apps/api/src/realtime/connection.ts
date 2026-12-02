/**
 * Estado de UMA conexão de `GET /v1/realtime` (§4.2). `route.ts` cria uma destas por socket aberto;
 * este arquivo não conhece Postgres nem o `EventBus` — só o socket, o protocolo de quadro e os
 * temporizadores da própria conexão (timeout de `auth`, batimento, reconferência de sessão, vencimento
 * do token). Separado de `route.ts` para dar para testar sem subir um servidor de verdade.
 */
import type { AccountType, ServerFrame } from './types.js';
import type { FrameRateLimiter } from './rate-limiter.js';

/**
 * Só o pedaço de `ws.WebSocket` que este módulo usa — evita depender do TIPO do pacote `ws` (ele não
 * publica `.d.ts` próprio; `@fastify/websocket` o traz como dependência de runtime, não de tipos, e
 * `skipLibCheck` esconde isso só nos `.d.ts` de terceiros, não nos meus imports). Qualquer coisa que
 * tenha esta forma serve — o socket real do `@fastify/websocket` e um objeto fake de teste, os dois.
 */
export interface SocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', listener: (data: Buffer) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'error', listener: (err: Error) => void): void;
}

export interface SubscriptionState {
  /** epoch ms do último `trip.location` enviado PARA ESTA corrida, nesta conexão (teto de §4.2/§5). */
  lastLocationSentAtMs: number;
  /** Envio coalescido pendente (chegou mais de um `NOTIFY` dentro da janela de 2 s) — no máximo um por vez. */
  pendingLocationTimer: ReturnType<typeof setTimeout> | null;
}

/** Interface que `ConnectionRegistry<T>` exige — `Connection` a implementa. */
export interface Closable {
  close(code: number, reason: string): void;
}

export class Connection implements Closable {
  accountId: string | null = null;
  familyId: string | null = null;
  accountType: AccountType | null = null;
  /** epoch ms do `exp` do token de acesso vigente — só vale depois do primeiro `auth` bem-sucedido. */
  tokenExpiresAtMs = 0;
  closed = false;

  readonly subscriptions = new Map<string, SubscriptionState>();

  authTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  sessionRecheckTimer: ReturnType<typeof setInterval> | null = null;
  tokenExpiryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly socket: SocketLike, readonly rateLimiter: FrameRateLimiter) {}

  get isAuthenticated(): boolean {
    return this.accountId !== null;
  }

  /** Nunca lança: o socket pode estar fechando bem no meio do envio (corrida normal, não um bug). */
  sendFrame(frame: ServerFrame): void {
    if (this.closed) return;
    try {
      this.socket.send(JSON.stringify(frame));
    } catch {
      // Socket fechando — o `close` do evento 'close' faz a limpeza.
    }
  }

  close(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.clearTimers();
    try {
      // Motivo do close frame: ws trunca sozinho em 123 bytes (RFC 6455) — os textos daqui já são curtos.
      this.socket.close(code, reason);
    } catch {
      // Já fechado por fora (ex.: o cliente derrubou o TCP primeiro) — sem efeito.
    }
  }

  clearTimers(): void {
    if (this.authTimeoutTimer) clearTimeout(this.authTimeoutTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.sessionRecheckTimer) clearInterval(this.sessionRecheckTimer);
    if (this.tokenExpiryTimer) clearTimeout(this.tokenExpiryTimer);
    this.authTimeoutTimer = null;
    this.heartbeatTimer = null;
    this.sessionRecheckTimer = null;
    this.tokenExpiryTimer = null;
    for (const sub of this.subscriptions.values()) {
      if (sub.pendingLocationTimer) clearTimeout(sub.pendingLocationTimer);
      sub.pendingLocationTimer = null;
    }
  }
}
