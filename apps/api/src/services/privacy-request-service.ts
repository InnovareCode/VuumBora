/**
 * Lógica de negócio da fila LGPD — fase L0 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B). Camadas:
 * rota (`admin-privacy-route.ts`, validação de forma) → este serviço (regra + transação) →
 * `privacy-request-repository.ts` (SQL).
 *
 * Escopo: registrar pedido chegado por e-mail, listar a fila e o detalhe com a trilha. Vínculo a
 * sujeito, verificação de identidade e execução (exportar/corrigir/excluir) são fases L1-L4.
 *
 * Toda escrita grava DUAS trilhas na MESMA transação: `admin_audit_log` (CR-09, ações do painel) e
 * `privacy_request_events` (§B4, "trilha de prestação de contas do pedido" — nunca o mesmo papel do
 * `admin_audit_log`, que é append-only e NUNCA apagado): por isso a nota/descrição livre do titular NUNCA
 * vai para o `admin_audit_log`, só o `after` com metadados — mesmo cuidado de `document-review-service.ts`
 * com a nota interna de recusa).
 */
import type { Pool, PoolClient } from 'pg';
import { dueStatusOf, isReceivedAtInRange, type CreateRequestInput, type DueStatus, type PrivacyRequestStatus, type QueueQuery } from '../domain/privacy-request.js';
import { decodeCursor, encodeCursor } from '../domain/pagination.js';
import { isUuid } from '../domain/driver-onboarding.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import * as repo from '../repositories/privacy-request-repository.js';

export interface AdminActor {
  readonly adminId: string;
  readonly ipAddress: string | null;
}

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

class Abort<T> {
  constructor(readonly result: T) {}
}

async function attempt<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  try {
    return await inTransaction(pool, work);
  } catch (err) {
    if (err instanceof Abort) return err.result as T;
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Registrar (POST /privacy/requests)
// ---------------------------------------------------------------------------------------------------------------------

export interface CreatedRequest {
  readonly id: string;
  readonly protocol: string;
  readonly type: string;
  readonly channel: string;
  readonly subjectKind: string;
  readonly status: PrivacyRequestStatus;
  readonly receivedAt: string;
  readonly dueAt: string;
  readonly deadlineDaysApplied: number;
  readonly dueStatus: DueStatus;
  readonly createdAt: string;
}

export type CreateOutcome = { readonly kind: 'ok'; readonly request: CreatedRequest } | { readonly kind: 'received_at_out_of_range' };

function toCreatedRequest(row: repo.RequestRow, now: Date): CreatedRequest {
  return {
    id: row.id, protocol: row.protocol, type: row.type, channel: row.channel, subjectKind: row.subjectKind,
    status: row.status, receivedAt: row.receivedAt, dueAt: row.dueAt, deadlineDaysApplied: row.deadlineDaysApplied,
    dueStatus: dueStatusOf(row.dueAt, now, row.status), createdAt: row.createdAt,
  };
}

/**
 * LG9: a janela de `receivedAt` é checada contra o relógio do BANCO (lido na mesma transação), não o do
 * processo — o CHECK `privacy_requests_received_at_range` é a última linha de defesa, nunca a primeira.
 * O protocolo usa o ANO de `receivedAt` (o ano em que o titular pediu, não o dia em que a equipe leu o
 * e-mail) — decisão registrada no handoff para o Atlas/dono confirmarem se preferirem o ano do registro.
 */
export async function createRequest(pool: Pool, input: CreateRequestInput, actor: AdminActor): Promise<CreateOutcome> {
  return attempt<CreateOutcome>(pool, async (client) => {
    const now = (await client.query<{ now: Date }>(`SELECT now() AS now`)).rows[0]!.now;
    if (!isReceivedAtInRange(input.receivedAt, now)) throw new Abort<CreateOutcome>({ kind: 'received_at_out_of_range' });

    const deadline = await repo.findDeadline(client, input.type);
    if (!deadline) throw new Error(`privacy_request_deadlines sem linha para o tipo "${input.type}"`);

    const year = Number(input.receivedAt.slice(0, 4));
    const protocol = await repo.nextProtocol(client, year);
    const row = await repo.insertRequest(client, {
      protocol,
      type: input.type,
      requesterEmail: input.requesterEmail,
      description: input.description,
      receivedAtUtc: `${input.receivedAt}T00:00:00Z`,
      deadlineDaysApplied: deadline.days,
      createdBy: actor.adminId,
    });
    await repo.insertEvent(client, {
      requestId: row.id, kind: 'created', fromStatus: null, toStatus: 'received',
      adminId: actor.adminId, actor: 'admin', note: null,
    });
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'privacy_request.created', targetType: 'privacy_request', targetId: row.id,
      // Nunca e-mail nem descrição (§B7): só metadados que não identificam o titular.
      after: { protocol: row.protocol, type: row.type, receivedAt: row.receivedAt, dueAt: row.dueAt, deadlineDaysApplied: row.deadlineDaysApplied },
      ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', request: toCreatedRequest(row, now) };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Fila (GET /privacy/requests)
// ---------------------------------------------------------------------------------------------------------------------

export interface QueueItem {
  readonly id: string;
  readonly protocol: string;
  readonly type: string;
  readonly channel: string;
  readonly subjectKind: string;
  readonly status: PrivacyRequestStatus;
  readonly receivedAt: string;
  readonly dueAt: string;
  readonly deadlineDaysApplied: number;
  readonly dueStatus: DueStatus;
  readonly createdAt: string;
}

export type QueueOutcome =
  | { readonly kind: 'ok'; readonly items: readonly QueueItem[]; readonly nextCursor?: string }
  | { readonly kind: 'invalid_cursor' };

/** Sem e-mail nem descrição na lista (mesmo padrão de `document-review-service.ts#listQueue`): o detalhe mostra. */
export async function listQueue(pool: Pool, query: QueueQuery, actor: AdminActor): Promise<QueueOutcome> {
  let after: { createdAt: string; id: string } | null = null;
  if (query.cursor !== null) {
    const decoded = decodeCursor(query.cursor);
    if (!decoded || !isUuid(decoded.id)) return { kind: 'invalid_cursor' };
    after = { createdAt: decoded.createdAt, id: decoded.id };
  }
  const rows = await repo.listQueue(pool, { status: query.status, type: query.type, due: query.due, after, limit: query.limit });
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > query.limit && last ? encodeCursor(last.createdAt, last.id) : undefined;
  await insertAuditLog(pool, {
    adminId: actor.adminId, action: 'privacy_request.listed', targetType: 'privacy_request', targetId: null,
    after: { status: query.status, type: query.type, due: query.due, count: page.length, paged: query.cursor !== null },
    ipAddress: actor.ipAddress,
  });
  const now = new Date();
  return {
    kind: 'ok',
    items: page.map((row) => ({
      id: row.id, protocol: row.protocol, type: row.type, channel: row.channel, subjectKind: row.subjectKind,
      status: row.status, receivedAt: row.receivedAt, dueAt: row.dueAt, deadlineDaysApplied: row.deadlineDaysApplied,
      dueStatus: dueStatusOf(row.dueAt, now, row.status), createdAt: row.createdAt,
    })),
    ...(nextCursor !== undefined ? { nextCursor } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Detalhe (GET /privacy/requests/:id)
// ---------------------------------------------------------------------------------------------------------------------

export interface RequestEvent {
  readonly kind: string;
  readonly fromStatus: string | null;
  readonly toStatus: string | null;
  readonly adminId: string | null;
  readonly actor: 'admin' | 'system';
  readonly note: string | null;
  readonly createdAt: string;
}

export interface RequestDetail extends CreatedRequest {
  readonly requesterEmail: string;
  readonly description: string | null;
  readonly events: readonly RequestEvent[];
}

/** O detalhe tem o e-mail do titular: só existe com a trilha gravada (`privacy_request.viewed`). `null` = 404. */
export async function getDetail(pool: Pool, id: string, actor: AdminActor): Promise<RequestDetail | null> {
  const row = await repo.findRequestById(pool, id);
  if (!row) return null;
  await insertAuditLog(pool, { adminId: actor.adminId, action: 'privacy_request.viewed', targetType: 'privacy_request', targetId: id, ipAddress: actor.ipAddress });
  const events = await repo.listEvents(pool, id);
  const now = new Date();
  return {
    ...toCreatedRequest(row, now),
    requesterEmail: row.requesterEmail,
    description: row.description,
    events: events.map((event) => ({
      kind: event.kind, fromStatus: event.fromStatus, toStatus: event.toStatus,
      adminId: event.adminId, actor: event.actor, note: event.note, createdAt: event.createdAt,
    })),
  };
}
