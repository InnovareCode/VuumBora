/**
 * EventBus sobre LISTEN/NOTIFY do Postgres (N12 — `docs/plano-m5.md`): o aviso é
 * TRANSACIONAL, só sai no COMMIT de quem publica (comportamento nativo do
 * Postgres) — nunca chega antes da verdade no banco. Hoje só a fila (`queue.ts`)
 * assina, para acordar o trabalhador; C6 (tempo real) é o próximo a assinar, para
 * `trip_events` → socket.
 *
 * `publishEvent` usa o CLIENT da transação que já está mudando o dado — por isso
 * fica pendente até o COMMIT dessa mesma transação. A ASSINATURA, ao contrário,
 * precisa de uma conexão PRÓPRIA e dedicada, fora do pool: `LISTEN` é por sessão,
 * e o pool pode devolver essa conexão pra outra query a qualquer momento.
 */
import { Client, type PoolClient } from 'pg';

export type EventListener = (payload: string) => void;

export interface EventBus {
  /** Assina um canal; devolve a função que cancela a assinatura. */
  subscribe(channel: string, listener: EventListener): () => void;
  /**
   * Resolve quando a conexão de escuta terminou o PRIMEIRO `LISTEN` dos canais assinados
   * até aqui. Serve para teste determinístico ("espere a assinatura, não um `sleep`") — nunca é
   * preciso esperar por ela em produção, o `subscribe` já funciona antes disso (fila no `connect`).
   */
  readonly ready: Promise<void>;
  close(): Promise<void>;
}

export async function publishEvent(client: PoolClient, channel: string, payload = ''): Promise<void> {
  await client.query('SELECT pg_notify($1, $2)', [channel, payload]);
}

const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 10_000;
const CHANNEL_NAME_PATTERN = /^[a-z_][a-z0-9_]*$/;

function assertValidChannelName(channel: string): void {
  if (!CHANNEL_NAME_PATTERN.test(channel)) {
    throw new Error(`nome de canal inválido para LISTEN: "${channel}"`);
  }
}

/**
 * Conexão dedicada que escuta um conjunto de canais e reconecta sozinha (com
 * recuo exponencial) se a sessão cair — a queda de uma conexão de ESCUTA nunca
 * deve exigir reiniciar o processo todo. Reassina todos os canais ao reconectar.
 */
export function createPostgresEventBus(connectionString: string): EventBus {
  const listenersByChannel = new Map<string, Set<EventListener>>();
  let client: Client | null = null;
  let closed = false;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleReconnect(): void {
    if (closed) return;
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** reconnectAttempt, RECONNECT_MAX_MS);
    reconnectAttempt += 1;
    // Guardado para `close()` poder cancelar: sem isto, um `close()` chamado bem no meio de uma
    // queda de conexão deixava este timer pendurado, que recriava uma conexão NOVA depois de "fechado".
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (closed) return;
      void connect().catch((err) => {
        console.error(`[event-bus] falha ao reconectar: ${err instanceof Error ? err.message : String(err)}`);
        scheduleReconnect();
      });
    }, delay);
  }

  async function connect(): Promise<void> {
    const next = new Client({ connectionString });
    next.on('error', (err) => {
      console.error(`[event-bus] erro na conexão de escuta: ${err.message}`);
    });
    next.on('end', () => {
      if (!closed && client === next) {
        client = null;
        scheduleReconnect();
      }
    });
    next.on('notification', (msg) => {
      const set = listenersByChannel.get(msg.channel);
      if (!set) return;
      for (const listener of set) listener(msg.payload ?? '');
    });
    await next.connect();
    for (const channel of listenersByChannel.keys()) {
      await next.query(`LISTEN ${channel}`);
    }
    client = next;
    reconnectAttempt = 0;
  }

  const initialConnect = connect().catch((err) => {
    console.error(`[event-bus] falha ao conectar: ${err instanceof Error ? err.message : String(err)}`);
    scheduleReconnect();
  });

  return {
    ready: initialConnect,
    subscribe(channel, listener) {
      assertValidChannelName(channel);
      let set = listenersByChannel.get(channel);
      const isNewChannel = !set;
      if (!set) {
        set = new Set();
        listenersByChannel.set(channel, set);
      }
      set.add(listener);
      if (isNewChannel) {
        // Assina assim que a conexão inicial estiver pronta (ou de imediato, se já está).
        void initialConnect.then(() => {
          if (client) return client.query(`LISTEN ${channel}`);
          return undefined;
        }).catch((err) => {
          console.error(`[event-bus] falha ao assinar "${channel}": ${err instanceof Error ? err.message : String(err)}`);
        });
      }
      return () => {
        set!.delete(listener);
      };
    },
    async close() {
      closed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (client) {
        await client.end().catch(() => undefined);
        client = null;
      }
    },
  };
}
