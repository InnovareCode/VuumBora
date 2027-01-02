/**
 * Conversa da corrida (A9): só entre o passageiro e o motorista dela, só enquanto há motorista atribuído. O banco
 * (0067) repete as duas regras, apaga tudo no fim da corrida e dá o aviso em tempo real. O texto nunca vai para o log.
 */
import type { Pool } from 'pg';
import { notifyTripMessage } from '../services/push-notification-service.js';
import { getTripById } from './repository.js';
import type { TripStatus } from './types.js';

export type MessageRole = 'passenger' | 'driver';
export const MESSAGE_MAX_LENGTH = 500;
/** Teto do que o app recebe: conversa de corrida não chega perto disso. */
const MESSAGES_RETURNED = 200;
const OPEN_STATUSES: ReadonlySet<TripStatus> = new Set<TripStatus>(['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress']);

export interface TripMessageDto {
  readonly id: string;
  readonly mine: boolean;
  readonly text: string;
  readonly at: string;
  readonly read: boolean;
  /** Só nas próprias: o app reconhece a que acabou de enviar, mesmo se a resposta do envio se perder. */
  readonly clientId?: string;
}
export interface ConversationDto {
  /** `false` = não dá mais para escrever (corrida encerrada). */
  readonly open: boolean;
  readonly messages: readonly TripMessageDto[];
}

interface MessageRow { id: string; client_id: string; sender_role: MessageRole; body: string; created_at: Date; read_at: Date | null }

function toDto(row: MessageRow, role: MessageRole): TripMessageDto {
  const mine = row.sender_role === role;
  return { id: row.id, mine, text: row.body, at: row.created_at.toISOString(), read: row.read_at !== null, ...(mine ? { clientId: row.client_id } : {}) };
}

/** Espaços das pontas e caracteres de controle saem (o Postgres recusa o nulo); quebra de linha fica. */
export function cleanMessageText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim();
}

async function ownTrip(pool: Pool, role: MessageRole, accountId: string, tripId: string) {
  const trip = await getTripById(pool, tripId);
  return trip && (role === 'passenger' ? trip.passengerId : trip.driverId) === accountId ? trip : null;
}

export async function getConversation(pool: Pool, role: MessageRole, accountId: string, tripId: string): Promise<ConversationDto | null> {
  const trip = await ownTrip(pool, role, accountId, tripId);
  if (!trip) return null;
  const rows = await pool.query<MessageRow>(
    `SELECT id, client_id, sender_role, body, created_at, read_at FROM trip_messages WHERE trip_id = $1 ORDER BY seq DESC LIMIT ${MESSAGES_RETURNED}`,
    [tripId],
  );
  return { open: OPEN_STATUSES.has(trip.status), messages: rows.rows.reverse().map((row) => toDto(row, role)) };
}

export type SendMessageOutcome =
  | { readonly kind: 'ok'; readonly message: TripMessageDto }
  | { readonly kind: 'not_found' | 'conversation_closed' };

export async function sendMessage(
  pool: Pool,
  role: MessageRole,
  accountId: string,
  tripId: string,
  input: { readonly clientId: string; readonly text: string },
): Promise<SendMessageOutcome> {
  const trip = await ownTrip(pool, role, accountId, tripId);
  if (!trip) return { kind: 'not_found' };
  if (!OPEN_STATUSES.has(trip.status)) return { kind: 'conversation_closed' };
  let inserted;
  try {
    inserted = await pool.query<MessageRow>(
      `INSERT INTO trip_messages (trip_id, sender_role, sender_id, client_id, body) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (trip_id, sender_id, client_id) DO NOTHING
       RETURNING id, client_id, sender_role, body, created_at, read_at`,
      [tripId, role, accountId, input.clientId, input.text],
    );
  } catch (err) {
    // A corrida acabou (ou mudou de motorista) entre a leitura acima e a gravação.
    const constraint = (err as { constraint?: string }).constraint;
    if (constraint === 'trip_messages_trip_open' || constraint === 'trip_messages_sender_mismatch') return { kind: 'conversation_closed' };
    throw err;
  }
  const fresh = inserted.rows[0];
  if (fresh) {
    const recipient = role === 'passenger' ? trip.driverId : trip.passengerId;
    if (recipient) notifyTripMessage(recipient, role, tripId, fresh.id, input.text);
    return { kind: 'ok', message: toDto(fresh, role) };
  }
  const existing = await pool.query<MessageRow>(
    `SELECT id, client_id, sender_role, body, created_at, read_at FROM trip_messages WHERE trip_id = $1 AND sender_id = $2 AND client_id = $3`,
    [tripId, accountId, input.clientId],
  );
  return existing.rows[0] ? { kind: 'ok', message: toDto(existing.rows[0], role) } : { kind: 'conversation_closed' };
}

/** Marca como lido o que o OUTRO escreveu, só até `lastId`: mensagem que chegou depois, e a pessoa não viu, continua por ler. */
export async function markConversationRead(pool: Pool, role: MessageRole, accountId: string, tripId: string, lastId: string): Promise<boolean> {
  if (!(await ownTrip(pool, role, accountId, tripId))) return false;
  await pool.query(
    `UPDATE trip_messages SET read_at = now()
      WHERE trip_id = $1 AND sender_role <> $2 AND read_at IS NULL
        AND seq <= (SELECT seq FROM trip_messages WHERE id = $3 AND trip_id = $1)`,
    [tripId, role, lastId],
  );
  return true;
}
