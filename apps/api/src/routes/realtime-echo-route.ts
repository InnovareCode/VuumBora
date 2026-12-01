/**
 * ROTA DESCARTÁVEL da fatia R0 (`docs/plano-m5.md` §12) — existe só para provar, com o proxy REAL (Traefik do
 * Easypanel e, quando aplicável, a Cloudflare) na frente, que:
 *   1. o upgrade HTTP → WebSocket atravessa o proxy sem configuração extra;
 *   2. uma conexão ociosa sobrevive com batimento (`ping`/`pong` a cada `R0_HEARTBEAT_SECONDS`, padrão 20 s — N13);
 *   3. o cliente consegue reconectar depois de uma queda.
 *
 * APAGAR esta rota (e o registro em `app.ts`) quando a fatia C6 (WebSocket de verdade, `/v1/realtime`) nascer — não
 * é para conviver com o protocolo real de `trip.status`/`offer.created` do §4.2.
 *
 * Dupla trava, as duas por código (não "lembrar de desligar"):
 *   - Nunca registra em produção, mesmo com a variável abaixo em `true` (mesmo padrão de `lib/homologation-flags.ts`:
 *     `NODE_ENV=production`, inclusive AUSENTE, é o padrão seguro).
 *   - Fora da produção, só registra com `ENABLE_R0_WS_ECHO=true` explícito — nada de rota de teste viva por padrão
 *     nem em homologação, que o dono não pediu.
 *
 * Protocolo mínimo (não é o `/v1/realtime` final, só o necessário para medir o proxy):
 *   servidor → cliente  a cada R0_HEARTBEAT_SECONDS s: `{"type":"ping","seq":N,"serverTime":<epoch ms>}`
 *   cliente  → servidor  qualquer texto: ecoado de volta como `{"type":"echo","receivedAt":<epoch ms>,"body":<texto>}`
 *   Sem autenticação (rota descartável, sem dado sensível) — mas sem corpo, sem log de payload.
 */
import type { FastifyInstance } from 'fastify';

type Source = Readonly<Record<string, string | undefined>>;

export function shouldEnableR0WsEcho(source: Source = process.env): boolean {
  const isProduction = (source['NODE_ENV'] ?? 'production').trim() === 'production';
  if (isProduction) return false;
  return (source['ENABLE_R0_WS_ECHO'] ?? '').trim() === 'true';
}

export interface R0WsEchoOptions {
  readonly heartbeatSeconds?: number;
}

const DEFAULT_HEARTBEAT_SECONDS = 20;

/** Só chamar depois de `app.register(fastifyWebsocket)` — ver `app.ts`. */
export function registerR0WsEchoRoute(app: FastifyInstance, options: R0WsEchoOptions = {}): void {
  const heartbeatMs = (options.heartbeatSeconds ?? DEFAULT_HEARTBEAT_SECONDS) * 1000;

  app.get('/v1/_r0/echo-ws', { websocket: true }, (socket /* ws.WebSocket */) => {
    let seq = 0;
    const timer = setInterval(() => {
      seq += 1;
      try {
        socket.send(JSON.stringify({ type: 'ping', seq, serverTime: Date.now() }));
      } catch {
        // socket já fechando — o 'close' abaixo limpa o timer.
      }
    }, heartbeatMs);

    socket.on('message', (raw: Buffer) => {
      // Rota descartável: não loga o corpo (pode ser lixo de teste, mas é hábito que vale manter).
      const body = raw.toString('utf8').slice(0, 200);
      socket.send(JSON.stringify({ type: 'echo', receivedAt: Date.now(), body }));
    });

    socket.on('close', () => clearInterval(timer));
    socket.on('error', () => clearInterval(timer));
  });
}
