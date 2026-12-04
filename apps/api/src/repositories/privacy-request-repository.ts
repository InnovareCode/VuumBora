/** Camada de dados da fila LGPD (fase L0). Único lugar que fala SQL com `privacy_requests`/`privacy_request_events`. */
import type { Pool, PoolClient } from 'pg';
import type { DueFilter, PrivacyRequestStatus, PrivacyRequestType } from '../domain/privacy-request.js';

type Queryable = Pool | PoolClient;

export interface DeadlineRow {
  readonly days: number;
  readonly provisional: boolean;
}

export async function findDeadline(db: Queryable, type: PrivacyRequestType): Promise<DeadlineRow | null> {
  const result = await db.query<{ days: number; provisional: boolean }>(
    `SELECT days, provisional FROM privacy_request_deadlines WHERE type = $1`,
    [type],
  );
  const row = result.rows[0];
  return row ? { days: row.days, provisional: row.provisional } : null;
}

/**
 * Serializa a emissão do protocolo de UM ano (`pg_advisory_xact_lock`: libera só no fim da transação) e
 * devolve o próximo número livre — a trava evita duas criações concorrentes mintarem o MESMO número; a
 * UNIQUE de `protocol` é a segunda linha de defesa, nunca a primeira.
 */
export async function nextProtocol(client: PoolClient, year: number): Promise<string> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`privacy_requests:protocol:${year}`]);
  const result = await client.query<{ next: number }>(
    `SELECT COALESCE(MAX((regexp_match(protocol, '^LGPD-\\d{4}-(\\d+)$'))[1]::int), 0) + 1 AS next
       FROM privacy_requests WHERE protocol LIKE $1`,
    [`LGPD-${year}-%`],
  );
  const next = result.rows[0]!.next;
  return `LGPD-${year}-${String(next).padStart(6, '0')}`;
}

export interface InsertRequestInput {
  readonly protocol: string;
  readonly type: PrivacyRequestType;
  readonly requesterEmail: string;
  readonly description: string | null;
  /** `AAAA-MM-DDT00:00:00Z` — já no formato que o Postgres lê como instante UTC. */
  readonly receivedAtUtc: string;
  readonly deadlineDaysApplied: number;
  readonly createdBy: string;
}

export interface RequestRow {
  readonly id: string;
  readonly protocol: string;
  readonly type: PrivacyRequestType;
  readonly channel: string;
  readonly subjectKind: string;
  readonly requesterEmail: string;
  readonly description: string | null;
  readonly receivedAt: string;
  readonly dueAt: string;
  readonly deadlineDaysApplied: number;
  readonly identityStatus: string;
  readonly status: PrivacyRequestStatus;
  readonly createdAt: string;
}

interface RequestRowRaw {
  id: string;
  protocol: string;
  type: string;
  channel: string;
  subject_kind: string;
  requester_email: string;
  description: string | null;
  received_at: Date;
  due_at: Date;
  deadline_days_applied: number;
  identity_status: string;
  status: string;
  created_at: Date;
}

function mapRequestRow(row: RequestRowRaw): RequestRow {
  return {
    id: row.id,
    protocol: row.protocol,
    type: row.type as PrivacyRequestType,
    channel: row.channel,
    subjectKind: row.subject_kind,
    requesterEmail: row.requester_email,
    description: row.description,
    receivedAt: row.received_at.toISOString(),
    dueAt: row.due_at.toISOString(),
    deadlineDaysApplied: row.deadline_days_applied,
    identityStatus: row.identity_status,
    status: row.status as PrivacyRequestStatus,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * `due_at` é calculado com a MESMA expressão do CHECK `privacy_requests_due_at_matches_days` (0050) —
 * nunca em JavaScript, para não arriscar divergência de fuso/arredondamento entre o que o serviço grava
 * e o que o banco aceita. `channel` e `subject_kind` ficam fixos aqui: esta rota é SÓ "pedido chegado por
 * e-mail, ainda sem vínculo" — vincular a uma conta/candidatura/inscrição é a fase L1.
 *
 * `$6::int` é OBRIGATÓRIO no `(... || ' days')`: sem o cast explícito, o Postgres infere o tipo do
 * parâmetro $6 pelo contexto da concatenação (`text`) e aplica esse MESMO tipo ao segundo uso de $6 (a
 * coluna `deadline_days_applied`, `integer`) — `42804 datatype_mismatch` ("column ... is of type integer
 * but expression is of type text"). Achado rodando a query direto (ver handoff): um parâmetro usado duas
 * vezes em contextos de tipo diferentes exige o cast na PRIMEIRA aparição relevante.
 */
export async function insertRequest(client: PoolClient, input: InsertRequestInput): Promise<RequestRow> {
  const result = await client.query<RequestRowRaw>(
    `INSERT INTO privacy_requests
       (protocol, type, channel, subject_kind, requester_email, description, received_at, due_at, deadline_days_applied, created_by)
     VALUES ($1, $2, 'email', 'unidentified', $3, $4, $5::timestamptz, $5::timestamptz + ($6::int || ' days')::interval, $6, $7)
     RETURNING id, protocol, type, channel, subject_kind, requester_email, description,
               received_at, due_at, deadline_days_applied, identity_status, status, created_at`,
    [input.protocol, input.type, input.requesterEmail, input.description, input.receivedAtUtc, input.deadlineDaysApplied, input.createdBy],
  );
  return mapRequestRow(result.rows[0]!);
}

export async function findRequestById(db: Queryable, id: string): Promise<RequestRow | null> {
  const result = await db.query<RequestRowRaw>(
    `SELECT id, protocol, type, channel, subject_kind, requester_email, description,
            received_at, due_at, deadline_days_applied, identity_status, status, created_at
       FROM privacy_requests WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? mapRequestRow(row) : null;
}

export interface InsertEventInput {
  readonly requestId: string;
  readonly kind: string;
  readonly fromStatus: string | null;
  readonly toStatus: string | null;
  readonly adminId: string | null;
  readonly actor: 'admin' | 'system';
  readonly note: string | null;
}

export async function insertEvent(client: PoolClient, input: InsertEventInput): Promise<void> {
  await client.query(
    `INSERT INTO privacy_request_events (request_id, kind, from_status, to_status, admin_id, actor, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [input.requestId, input.kind, input.fromStatus, input.toStatus, input.adminId, input.actor, input.note],
  );
}

export interface EventRow {
  readonly id: string;
  readonly kind: string;
  readonly fromStatus: string | null;
  readonly toStatus: string | null;
  readonly adminId: string | null;
  readonly actor: 'admin' | 'system';
  readonly note: string | null;
  readonly createdAt: string;
}

export async function listEvents(db: Queryable, requestId: string): Promise<readonly EventRow[]> {
  const result = await db.query<{
    id: string; kind: string; from_status: string | null; to_status: string | null;
    admin_id: string | null; actor: 'admin' | 'system'; note: string | null; created_at: Date;
  }>(
    `SELECT id, kind, from_status, to_status, admin_id, actor, note, created_at
       FROM privacy_request_events WHERE request_id = $1 ORDER BY created_at ASC, id ASC`,
    [requestId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    adminId: row.admin_id,
    actor: row.actor,
    note: row.note,
    createdAt: row.created_at.toISOString(),
  }));
}

export interface ListQueueFilter {
  readonly status: PrivacyRequestStatus | null;
  readonly type: PrivacyRequestType | null;
  readonly due: DueFilter | null;
  readonly after: { readonly createdAt: string; readonly id: string } | null;
  readonly limit: number;
}

/** Mais recente primeiro (`created_at DESC, id DESC`), keyset — mesmo padrão de `pagination.ts`. Busca `limit + 1` para o chamador saber se há próxima página. */
export async function listQueue(db: Queryable, filter: ListQueueFilter): Promise<readonly RequestRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let i = 1;
  if (filter.status !== null) {
    conditions.push(`status = $${i++}`);
    params.push(filter.status);
  }
  if (filter.type !== null) {
    conditions.push(`type = $${i++}`);
    params.push(filter.type);
  }
  if (filter.due === 'overdue') {
    conditions.push(`due_at < now() AND status <> ALL($${i++}::text[])`);
    params.push(['fulfilled', 'partially_fulfilled', 'refused', 'withdrawn']);
  } else if (filter.due === 'soon') {
    conditions.push(`due_at >= now() AND due_at <= now() + interval '3 days' AND status <> ALL($${i++}::text[])`);
    params.push(['fulfilled', 'partially_fulfilled', 'refused', 'withdrawn']);
  }
  if (filter.after !== null) {
    conditions.push(`(created_at, id) < ($${i++}::timestamptz, $${i++}::uuid)`);
    params.push(filter.after.createdAt, filter.after.id);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(filter.limit + 1);
  const result = await db.query<RequestRowRaw>(
    `SELECT id, protocol, type, channel, subject_kind, requester_email, description,
            received_at, due_at, deadline_days_applied, identity_status, status, created_at
       FROM privacy_requests ${where}
      ORDER BY created_at DESC, id DESC
      LIMIT $${i}`,
    params,
  );
  return result.rows.map(mapRequestRow);
}

export interface DueAlertRow {
  readonly protocol: string;
  readonly dueAt: string;
}

/** Pedidos não terminais vencendo em até 3 dias ou já vencidos — para o resumo diário (§B3). */
export async function listDueSoonOrOverdue(db: Queryable, now: Date | null): Promise<readonly DueAlertRow[]> {
  const result = await db.query<{ protocol: string; due_at: Date }>(
    `SELECT protocol, due_at FROM privacy_requests
      WHERE status <> ALL($2::text[])
        AND due_at <= COALESCE($1::timestamptz, now()) + interval '3 days'
      ORDER BY due_at ASC`,
    [now, ['fulfilled', 'partially_fulfilled', 'refused', 'withdrawn']],
  );
  return result.rows.map((row) => ({ protocol: row.protocol, dueAt: row.due_at.toISOString() }));
}
