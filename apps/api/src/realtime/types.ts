/**
 * Protocolo de `GET /v1/realtime` (M5, fatia C6 — `docs/plano-m5.md` §4.2). Tipos puros, sem
 * dependência de `ws`/Fastify: o resto do módulo (route.ts) é que fala com o socket de verdade.
 */
import type { OfferResult } from '../dispatch/offer-service.js';
import type { TripStatus } from '../trips/types.js';

export type AccountType = 'passenger' | 'driver';

/** app → servidor. */
export type ClientFrame =
  | { readonly type: 'auth'; readonly token: string }
  | { readonly type: 'subscribe'; readonly tripId: string }
  | { readonly type: 'unsubscribe'; readonly tripId: string };

/** servidor → app. */
export type ServerFrame =
  | { readonly type: 'auth.ok'; readonly accountType: AccountType; readonly tokenExpiresAt: string; readonly serverTime: number }
  | { readonly type: 'trip.status'; readonly tripId: string; readonly seq: number; readonly status: TripStatus; readonly sentAt: number }
  | {
      readonly type: 'trip.location';
      readonly tripId: string;
      readonly seq: number;
      readonly point: { readonly latitude: number; readonly longitude: number };
      readonly heading?: number;
      readonly at: string;
      readonly sentAt: number;
    }
  /** Só ao motorista dono da oferta: ela chegou (`pending`) ou acabou. App que não conhece o quadro o ignora. */
  | { readonly type: 'offer.changed'; readonly offerId: string; readonly result: OfferResult }
  /** Mensagem nova ou lida na corrida: só diz que mudou. O app relê a conversa por HTTP, e o texto não passa por aqui. */
  | { readonly type: 'chat.changed'; readonly tripId: string }
  | { readonly type: 'resync' }
  | { readonly type: 'ping'; readonly serverTime: number };

/**
 * Códigos de fechamento do §4.2. `1012` (reinício do servidor) é o único que não nasce de uma
 * recusa — é o `onClose` do próprio app (`route.ts`) fechando toda conexão viva no desligamento.
 */
export const CLOSE_CODES = {
  /** Token inválido/vencido ou sessão revogada (a conta renova pelo voo único e reconecta). */
  UNAUTHORIZED: 4401,
  /** Sem `auth` nos primeiros `AUTH_FRAME_TIMEOUT_MS`. */
  AUTH_TIMEOUT: 4408,
  /** Substituído por uma conexão mais nova da MESMA conta. */
  REPLACED: 4409,
  /** Mais de `MAX_FRAMES_PER_SECOND` quadros por segundo. */
  RATE_LIMITED: 4429,
  /** Desligamento ordenado do servidor. */
  SERVER_RESTART: 1012,
} as const;

/** Prazo para o primeiro quadro `auth` chegar (§4.2: "em até 5 s, senão fecha 4408"). */
export const AUTH_FRAME_TIMEOUT_MS = 5_000;
/** Intervalo do `ping` do servidor (N13: "20 s" — bem abaixo do corte medido do Traefik em R0, ~100-125 s). */
export const HEARTBEAT_INTERVAL_MS = 20_000;
/** Teto de quadros recebidos por segundo, por conexão (§4.2: "4429 quadros demais (> 10/s)"). */
export const MAX_FRAMES_PER_SECOND = 10;
/** Teto de emissão de `trip.location` por corrida, por conexão (§4.2/§5: "no máximo 1 a cada 2 s"). */
export const LOCATION_THROTTLE_MS = 2_000;
/** Reconfirma a sessão mesmo sem `account_revoked` (§4.2: "a sessão é reconferida a cada 60 s"). */
export const SESSION_RECHECK_INTERVAL_MS = 60_000;

/** §5: a posição do motorista só vai ao PASSAGEIRO nesta janela ("de driver_assigned a in_progress"). */
export const LOCATION_VISIBLE_STATUSES: ReadonlySet<TripStatus> = new Set<TripStatus>([
  'driver_assigned',
  'driver_en_route',
  'driver_arrived',
  'in_progress',
]);
