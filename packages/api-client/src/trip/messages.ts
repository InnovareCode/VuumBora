/**
 * Conversa da corrida (A9): a porta, o adaptador `http`, o mock e o controlador que as telas dos dois apps usam.
 * Servidor: `apps/api/src/trips/message-route.ts`. O aviso de tempo real (`chat.changed`) não traz o texto: ele só manda
 * reler. Por isso perder um aviso não perde mensagem, e a consulta periódica cobre a conexão caída.
 */
import type { TripId } from '@vuumbora/domain';
import { createAuthedRequester, type AuthedHttpOptions } from '../http/authed-requester';
import type { Result } from '../index';
import { fieldsOfCatalog, type ErrorCatalog } from '../server-error';
import { failWith, notFound, succeed } from './result';
import type { RealtimeConnection } from './types';

export interface TripMessage {
  readonly id: string;
  readonly mine: boolean;
  readonly text: string;
  readonly at: string;
  /** Lida por quem recebeu. */
  readonly read: boolean;
  /** Só nas próprias: o `clientId` do envio. */
  readonly clientId?: string;
}
export interface TripConversation {
  /** `false` = a corrida terminou e não dá mais para escrever. */
  readonly open: boolean;
  readonly messages: readonly TripMessage[];
}

export interface TripMessagePort {
  list(tripId: TripId): Promise<Result<TripConversation>>;
  /** Repetir com o MESMO `clientId` devolve a mesma mensagem, nunca cria outra. */
  send(tripId: TripId, input: { readonly clientId: string; readonly text: string }): Promise<Result<TripMessage>>;
  markRead(tripId: TripId, lastId: string): Promise<Result<true>>;
  /** Avisa que a conversa mudou (ou pode ter mudado). Devolve como parar. */
  subscribe(tripId: TripId, onChange: () => void): () => void;
}

export const TRIP_MESSAGE_MAX_LENGTH = 500;

export const TRIP_MESSAGE_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  not_found: { status: 404, message: 'Corrida não encontrada.' },
  conversation_closed: { status: 409, message: 'A conversa terminou junto com a corrida.' },
  too_many_messages: { status: 429, message: 'Muitas mensagens seguidas. Espere um pouco.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;
const FIELDS = fieldsOfCatalog(TRIP_MESSAGE_ERRORS);

function parseMessage(value: unknown): TripMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, mine, text, at, read, clientId } = value as Record<string, unknown>;
  if (typeof id !== 'string' || typeof mine !== 'boolean' || typeof text !== 'string' || typeof at !== 'string' || typeof read !== 'boolean') return null;
  return { id, mine, text, at, read, ...(typeof clientId === 'string' ? { clientId } : {}) };
}

function parseConversation(value: unknown): TripConversation | null {
  if (typeof value !== 'object' || value === null) return null;
  const { open, messages } = value as Record<string, unknown>;
  if (typeof open !== 'boolean' || !Array.isArray(messages)) return null;
  const parsed = messages.map(parseMessage);
  return parsed.every((message) => message !== null) ? { open, messages: parsed } : null;
}

export interface TripMessageHttpOptions extends AuthedHttpOptions {
  readonly role: 'passenger' | 'driver';
  readonly connection: Pick<RealtimeConnection, 'onEvent'>;
}

export function createTripMessageHttpAdapter(options: TripMessageHttpOptions): TripMessagePort {
  const request = createAuthedRequester(options, 'createTripMessageHttpAdapter');
  const pathOf = (tripId: TripId) => `${options.role === 'driver' ? '/v1/driver/trips' : '/v1/trips'}/${encodeURIComponent(tripId)}/messages`;
  return {
    list: (tripId) => request({ method: 'GET', path: pathOf(tripId), fields: FIELDS, parse: parseConversation }),
    send: (tripId, { clientId, text }) => request({ method: 'POST', path: pathOf(tripId), body: { clientId, text }, fields: FIELDS, parse: parseMessage }),
    markRead: (tripId, lastId) => request({ method: 'POST', path: `${pathOf(tripId)}/read`, body: { lastId }, fields: FIELDS, parse: () => true as const }),
    subscribe: (tripId, onChange) =>
      options.connection.onEvent((event) => {
        // `auth.ok` e `resync`: algo pode ter chegado enquanto a conexão estava fora.
        if (event.type === 'auth.ok' || event.type === 'resync' || (event.type === 'chat.changed' && event.tripId === tripId)) onChange();
      }),
  };
}

export interface MockTripMessages {
  readonly port: TripMessagePort;
  /** O outro lado escreve. */
  readonly receive: (tripId: TripId, text: string) => void;
}

/** Conversa em memória para a demonstração: o outro lado responde uma vez, pouco depois da primeira mensagem. */
export function createMockTripMessages(options: { readonly reply?: string; readonly replyAfterMs?: number; readonly exists?: (tripId: TripId) => boolean } = {}): MockTripMessages {
  const conversations = new Map<string, TripMessage[]>();
  const listeners = new Map<string, Set<() => void>>();
  const sent = new Map<string, TripMessage>();
  const replied = new Set<string>();
  let counter = 0;
  const of = (tripId: TripId) => conversations.get(tripId) ?? [];
  const store = (tripId: TripId, messages: TripMessage[]) => {
    conversations.set(tripId, messages);
    for (const listener of listeners.get(tripId) ?? []) listener();
  };
  const add = (tripId: TripId, text: string, clientId?: string): TripMessage => {
    const message = { id: `message-${++counter}`, mine: clientId !== undefined, text, at: new Date().toISOString(), read: false, ...(clientId ? { clientId } : {}) };
    store(tripId, [...of(tripId), message]);
    return message;
  };
  const receive = (tripId: TripId, text: string) => {
    conversations.set(tripId, of(tripId).map((message) => (message.mine ? { ...message, read: true } : message)));
    add(tripId, text);
  };
  const exists = options.exists ?? (() => true);
  return {
    receive,
    port: {
      list: async (tripId) => (exists(tripId) ? succeed({ open: true, messages: of(tripId) }) : failWith(notFound())),
      send: async (tripId, { clientId, text }) => {
        if (!exists(tripId)) return failWith(notFound());
        const previous = sent.get(clientId);
        if (previous) return succeed(previous);
        const message = add(tripId, text, clientId);
        sent.set(clientId, message);
        const { reply } = options;
        if (reply && !replied.has(tripId)) {
          replied.add(tripId);
          setTimeout(() => receive(tripId, reply), options.replyAfterMs ?? 2_500);
        }
        return succeed(message);
      },
      markRead: async (tripId, lastId) => {
        const until = of(tripId).findIndex((message) => message.id === lastId);
        if (of(tripId).some((message, index) => index <= until && !message.mine && !message.read)) {
          store(tripId, of(tripId).map((message, index) => (index <= until && !message.mine ? { ...message, read: true } : message)));
        }
        return succeed(true as const);
      },
      subscribe: (tripId, onChange) => {
        const set = listeners.get(tripId) ?? new Set();
        listeners.set(tripId, set.add(onChange));
        return () => void set.delete(onChange);
      },
    },
  };
}

export type ConversationEntryStatus = 'sending' | 'failed' | 'sent' | 'read';
export interface ConversationEntry {
  /** Estável do envio à confirmação: a bolha não pisca quando o servidor responde. */
  readonly key: string;
  readonly text: string;
  readonly mine: boolean;
  readonly at: string;
  readonly status: ConversationEntryStatus;
}
export interface ConversationState {
  readonly loaded: boolean;
  readonly open: boolean;
  readonly entries: readonly ConversationEntry[];
  readonly unread: number;
}
export interface ConversationController {
  getState(): ConversationState;
  subscribe(listener: () => void): () => void;
  send(text: string): void;
  retry(key: string): void;
  /** A pessoa está com a conversa na tela: o que chega conta como lido. */
  setViewing(viewing: boolean): void;
  stop(): void;
}

interface Outgoing { readonly clientId: string; readonly text: string; readonly at: string; failed: boolean }

const EMPTY: ConversationState = { loaded: false, open: true, entries: [], unread: 0 };

export function createConversationController(options: {
  readonly port: TripMessagePort;
  readonly tripId: TripId;
  readonly newId: () => string;
  /** Só para a conexão caída; com ela de pé, quem avisa é o servidor. */
  readonly pollMs?: number;
}): ConversationController {
  const { port, tripId } = options;
  const listeners = new Set<() => void>();
  /** Ainda sem resposta do servidor, ou que falharam. */
  let outgoing: Outgoing[] = [];
  let server: TripConversation | null = null;
  let state = EMPTY;
  let viewing = false;
  let stopped = false;
  let requested = 0;
  let applied = 0;
  let markedUntil: string | null = null;

  function publish(): void {
    if (stopped) return;
    const messages = server?.messages ?? [];
    // O servidor já a tem, mesmo que a resposta do envio ainda não tenha voltado (ou se perdeu).
    outgoing = outgoing.filter((item) => !messages.some((message) => message.clientId === item.clientId));
    state = {
      loaded: server !== null,
      open: server?.open ?? true,
      unread: messages.filter((message) => !message.mine && !message.read).length,
      entries: [
        ...messages.map((message): ConversationEntry => ({
          key: message.clientId ?? message.id, text: message.text, mine: message.mine, at: message.at, status: message.read ? 'read' : 'sent',
        })),
        ...outgoing.map((item): ConversationEntry => ({ key: item.clientId, text: item.text, mine: true, at: item.at, status: item.failed ? 'failed' : 'sending' })),
      ],
    };
    for (const listener of listeners) listener();
    markSeen();
  }

  function markSeen(): void {
    if (!viewing || state.unread === 0) return;
    const last = server!.messages.filter((message) => !message.mine).at(-1)!;
    if (markedUntil === last.id) return;
    markedUntil = last.id;
    void port.markRead(tripId, last.id).then((result) => {
      if (!result.ok) markedUntil = null; // a próxima leitura tenta de novo
      else void refresh();
    });
  }

  async function refresh(): Promise<void> {
    if (stopped) return;
    const turn = ++requested;
    const result = await port.list(tripId);
    // Resposta que saiu antes de outra já aplicada traria a conversa de volta no tempo.
    if (stopped || turn < applied || !result.ok) return;
    applied = turn;
    server = result.data;
    publish();
  }

  async function deliver(item: Outgoing): Promise<void> {
    const result = await port.send(tripId, { clientId: item.clientId, text: item.text });
    if (stopped) return;
    if (!result.ok) {
      item.failed = true;
      publish();
      void refresh(); // a corrida pode ter terminado: a tela precisa saber que fechou
      return;
    }
    outgoing = outgoing.filter((other) => other !== item);
    applied = ++requested; // leitura que saiu antes desta resposta não conhece a mensagem
    if (server && !server.messages.some((message) => message.id === result.data.id)) server = { ...server, messages: [...server.messages, result.data] };
    publish();
    void refresh();
  }

  const stopListening = port.subscribe(tripId, () => void refresh());
  const timer = setInterval(() => void refresh(), options.pollMs ?? 15_000);
  void refresh();

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    send(raw) {
      const text = raw.trim();
      if (!text || stopped) return;
      const item: Outgoing = { clientId: options.newId(), text, at: new Date().toISOString(), failed: false };
      outgoing = [...outgoing, item];
      publish();
      void deliver(item);
    },
    retry(key) {
      const item = outgoing.find((other) => other.clientId === key && other.failed);
      if (!item) return;
      item.failed = false;
      publish();
      void deliver(item);
    },
    setViewing(next) {
      viewing = next;
      if (next) markSeen();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      stopListening();
      listeners.clear();
    },
  };
}
