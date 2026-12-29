/**
 * Camada de dados da fila LGPD (fases L0+L1). Único lugar que fala SQL com `privacy_requests` /
 * `privacy_request_events` — e, para a busca de sujeito (L1), `accounts`/`driver_applications`/
 * `waitlist_signups` (SÓ leitura: nenhuma função aqui escreve nessas três).
 */
import type { Pool, PoolClient } from 'pg';
import type { ConcreteSubjectKind, DueFilter, PrivacyRequestStatus, PrivacyRequestType } from '../domain/privacy-request.js';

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
  readonly subjectAccountId: string | null;
  readonly subjectApplicationId: string | null;
  readonly subjectWaitlistId: string | null;
  readonly requesterEmail: string;
  readonly description: string | null;
  readonly receivedAt: string;
  readonly dueAt: string;
  readonly deadlineDaysApplied: number;
  readonly identityStatus: string;
  readonly identityMethod: string | null;
  readonly status: PrivacyRequestStatus;
  /** Fase L7 (§B2/§A3, art. 20): caso do antifraude vinculado — só não-nulo quando `type === 'automated_review'`. */
  readonly riskCaseId: string | null;
  readonly version: number;
  readonly createdAt: string;
}

interface RequestRowRaw {
  id: string;
  protocol: string;
  type: string;
  channel: string;
  subject_kind: string;
  subject_account_id: string | null;
  subject_application_id: string | null;
  subject_waitlist_id: string | null;
  requester_email: string;
  description: string | null;
  received_at: Date;
  due_at: Date;
  deadline_days_applied: number;
  identity_status: string;
  identity_method: string | null;
  status: string;
  risk_case_id: string | null;
  version: number;
  created_at: Date;
}

/** Colunas de `privacy_requests` lidas em TODA consulta — um lugar só, para nunca haver SELECT divergente. */
const REQUEST_COLUMNS = `id, protocol, type, channel, subject_kind, subject_account_id, subject_application_id,
       subject_waitlist_id, requester_email, description, received_at, due_at, deadline_days_applied,
       identity_status, identity_method, status, risk_case_id, version, created_at`;

function mapRequestRow(row: RequestRowRaw): RequestRow {
  return {
    id: row.id,
    protocol: row.protocol,
    type: row.type as PrivacyRequestType,
    channel: row.channel,
    subjectKind: row.subject_kind,
    subjectAccountId: row.subject_account_id,
    subjectApplicationId: row.subject_application_id,
    subjectWaitlistId: row.subject_waitlist_id,
    requesterEmail: row.requester_email,
    description: row.description,
    receivedAt: row.received_at.toISOString(),
    dueAt: row.due_at.toISOString(),
    deadlineDaysApplied: row.deadline_days_applied,
    identityStatus: row.identity_status,
    identityMethod: row.identity_method,
    status: row.status as PrivacyRequestStatus,
    riskCaseId: row.risk_case_id,
    version: row.version,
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
     RETURNING ${REQUEST_COLUMNS}`,
    [input.protocol, input.type, input.requesterEmail, input.description, input.receivedAtUtc, input.deadlineDaysApplied, input.createdBy],
  );
  return mapRequestRow(result.rows[0]!);
}

export interface InsertSelfServiceDeletionInput {
  readonly protocol: string;
  readonly subjectAccountId: string;
  /** Capturado pelo CHAMADOR antes de `delete_account()` rodar — depois dela o e-mail já é o anonimizado. */
  readonly requesterEmail: string;
  readonly deadlineDaysApplied: number;
}

/**
 * LG10 (§B1/§B8): a exclusão pelo PRÓPRIO APP grava, na MESMA transação de `delete_account()`, um pedido
 * `deletion`/`self_service` que já NASCE `fulfilled` — identidade `verified`/`app_session` (a sessão
 * autenticada É a prova) — para a fila virar "o registro único de pedidos atendidos" mesmo sem um admin
 * ter tocado nele. `created_by` fica NULL (sem admin) e `closed_at`/`closed_by`/`outcome` também ficam
 * NULL (ninguém "fechou" no sentido de ciclo de vida do painel — a CHECK `privacy_requests_closed_consistent`
 * só exige os três JUNTOS quando algum deles existe, nunca força `closed_at` por `status`).
 */
export async function insertSelfServiceDeletionRequest(client: PoolClient, input: InsertSelfServiceDeletionInput): Promise<RequestRow> {
  const result = await client.query<RequestRowRaw>(
    `INSERT INTO privacy_requests
       (protocol, type, channel, subject_kind, subject_account_id, requester_email, description,
        received_at, due_at, deadline_days_applied, identity_status, identity_method, status)
     VALUES ($1, 'deletion', 'self_service', 'account', $2, $3, NULL,
             now(), now() + ($4::int || ' days')::interval, $4, 'verified', 'app_session', 'fulfilled')
     RETURNING ${REQUEST_COLUMNS}`,
    [input.protocol, input.subjectAccountId, input.requesterEmail, input.deadlineDaysApplied],
  );
  return mapRequestRow(result.rows[0]!);
}

export async function findRequestById(db: Queryable, id: string): Promise<RequestRow | null> {
  const result = await db.query<RequestRowRaw>(
    `SELECT ${REQUEST_COLUMNS} FROM privacy_requests WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? mapRequestRow(row) : null;
}

/** Mesmo que `findRequestById`, mas TRAVA a linha (`FOR UPDATE`) — só dentro de uma transação, antes de
 * qualquer UPDATE de ciclo de vida (vincular sujeito, verificar identidade): mesmo padrão de
 * `risk-case-repository.ts#lockCaseById`. */
export async function lockRequestById(client: PoolClient, id: string): Promise<RequestRow | null> {
  const result = await client.query<RequestRowRaw>(
    `SELECT ${REQUEST_COLUMNS} FROM privacy_requests WHERE id = $1 FOR UPDATE`,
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
    `SELECT ${REQUEST_COLUMNS}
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

// ---------------------------------------------------------------------------------------------------------------------
// Fase L1: vincular sujeito, verificar identidade (§B5/§B6/§B7). SÓ chamar `linkSubject`/`setIdentityStatus`
// depois de `lockRequestById` ter confirmado status não-terminal e a versão esperada, na MESMA transação
// (mesmo padrão de `resolveCase`/`risk-case-repository.ts`) — a trava da linha garante a atomicidade.
// ---------------------------------------------------------------------------------------------------------------------

export interface LinkSubjectInput {
  readonly subjectKind: ConcreteSubjectKind;
  readonly subjectAccountId: string | null;
  readonly subjectApplicationId: string | null;
  readonly subjectWaitlistId: string | null;
  /** Achado do Órion (auditoria A2/L1): trocar o sujeito vinculado precisa invalidar qualquer verificação
   * anterior — um pedido `verified` para a conta A não pode continuar `verified` depois de apontar para a
   * conta B. O serviço decide QUANDO (`subjectKind`/`subjectId` realmente mudou); aqui é só o SQL. */
  readonly resetIdentity: boolean;
}

export async function linkSubject(client: PoolClient, id: string, input: LinkSubjectInput): Promise<RequestRow> {
  const result = await client.query<RequestRowRaw>(
    `UPDATE privacy_requests
        SET subject_kind = $2, subject_account_id = $3, subject_application_id = $4, subject_waitlist_id = $5,
            identity_status = CASE WHEN $6 THEN 'pending' ELSE identity_status END,
            identity_method = CASE WHEN $6 THEN NULL ELSE identity_method END,
            risk_case_id = CASE WHEN $6 THEN NULL ELSE risk_case_id END,
            version = version + 1
      WHERE id = $1
  RETURNING ${REQUEST_COLUMNS}`,
    [id, input.subjectKind, input.subjectAccountId, input.subjectApplicationId, input.subjectWaitlistId, input.resetIdentity],
  );
  return mapRequestRow(result.rows[0]!);
}

/** `identityMethod` sempre acompanha `identityStatus` em `'verified'`/`'failed'` (CHECK `privacy_requests_identity_method_consistent`, 0050). */
export async function setIdentityStatus(
  client: PoolClient,
  id: string,
  input: { readonly identityStatus: 'verified' | 'failed'; readonly identityMethod: string },
): Promise<RequestRow> {
  const result = await client.query<RequestRowRaw>(
    `UPDATE privacy_requests
        SET identity_status = $2, identity_method = $3, version = version + 1
      WHERE id = $1
  RETURNING ${REQUEST_COLUMNS}`,
    [id, input.identityStatus, input.identityMethod],
  );
  return mapRequestRow(result.rows[0]!);
}

// ---------------------------------------------------------------------------------------------------------------------
// Fase L7: vincular ao caso do antifraude (§B2/§A3, art. 20). Só chamar depois de `lockRequestById` ter
// confirmado tipo/status/versão, na MESMA transação que travou (e vai alterar) o caso em `risk-case-repository.ts`.
// ---------------------------------------------------------------------------------------------------------------------

export async function linkRiskCase(client: PoolClient, id: string, riskCaseId: string): Promise<RequestRow> {
  const result = await client.query<RequestRowRaw>(
    `UPDATE privacy_requests SET risk_case_id = $2, version = version + 1 WHERE id = $1 RETURNING ${REQUEST_COLUMNS}`,
    [id, riskCaseId],
  );
  return mapRequestRow(result.rows[0]!);
}

/** Quantos eventos de `kind` este pedido já teve desde `since` — base do teto "3 por pedido por dia" (§B7)
 * de `identity_code_sent`. Lido DENTRO da transação que já travou o pedido (`lockRequestById`): duas
 * chamadas simultâneas de `send-code` para o MESMO pedido se serializam pela trava da linha, não por isto. */
export async function countRequestEventsSince(db: Queryable, requestId: string, kind: string, since: Date): Promise<number> {
  const result = await db.query<{ count: string }>(
    `SELECT count(*) AS count FROM privacy_request_events WHERE request_id = $1 AND kind = $2 AND created_at > $3`,
    [requestId, kind, since],
  );
  // `count(*)` volta BIGINT (string no node-pg) — sempre converter explicitamente (achado registrado na
  // memória: sem o cast, comparar com número vira string vs number e nunca bate).
  return Number(result.rows[0]!.count);
}

export interface AccountContact {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly status: string;
}

/** Só o necessário para mandar/validar o código de e-mail (§B5 `email_code`) — nunca mais que isso. */
export async function findAccountContactById(db: Queryable, id: string): Promise<AccountContact | null> {
  const result = await db.query<{ id: string; email: string; full_name: string; status: string }>(
    `SELECT id, email, full_name, status FROM accounts WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? { id: row.id, email: row.email, fullName: row.full_name, status: row.status } : null;
}

/** O sujeito concreto existe mesmo (antes de vincular, L1)? Cada tabela tem sua própria identidade (PK). */
export async function subjectExists(db: Queryable, kind: ConcreteSubjectKind, id: string): Promise<boolean> {
  const table = kind === 'account' ? 'accounts' : kind === 'driver_application' ? 'driver_applications' : 'waitlist_signups';
  const result = await db.query<{ exists: boolean }>(`SELECT EXISTS(SELECT 1 FROM ${table} WHERE id = $1) AS exists`, [id]);
  return result.rows[0]!.exists;
}

export interface SubjectAccountMatch {
  readonly id: string;
  readonly accountType: string;
  readonly email: string;
  readonly fullName: string;
  readonly status: string;
  readonly createdAt: string;
}

export interface SubjectDriverApplicationMatch {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly status: string;
  readonly createdAt: string;
}

export interface SubjectWaitlistMatch {
  readonly id: string;
  readonly email: string;
  readonly createdAt: string;
}

export interface SubjectLookupResult {
  readonly accounts: readonly SubjectAccountMatch[];
  readonly driverApplications: readonly SubjectDriverApplicationMatch[];
  readonly waitlistSignups: readonly SubjectWaitlistMatch[];
}

/**
 * `POST /privacy/subject-lookup` (§B7): quem pede por um e-mail pode ter conta de passageiro E de
 * motorista (UNIQUE é `(account_type, email)`, não só `email` — `accounts_type_email_key`, 0010), então
 * mais de uma linha de conta é esperado, não um bug. `lower()` dos dois lados: nem `accounts.email`
 * (normalizado no CHECK) precisa, mas `driver_applications`/`waitlist_signups` não têm essa garantia.
 */
// ---------------------------------------------------------------------------------------------------------------------
// Fase L3: corrigir nome/telefone da CONTA vinculada (§B2/§B7, LG6). Mesmo padrão de
// `passenger-moderation-repository.ts#lockPassengerAccount`: trava a linha ANTES de qualquer UPDATE de
// ciclo de vida, na mesma transação que já travou o pedido (`lockRequestById`).
// ---------------------------------------------------------------------------------------------------------------------

export interface AccountContactForCorrection {
  readonly id: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly status: string;
}

export async function lockAccountContactById(client: PoolClient, id: string): Promise<AccountContactForCorrection | null> {
  const result = await client.query<{ id: string; full_name: string; phone: string | null; status: string }>(
    `SELECT id, full_name, phone, status FROM accounts WHERE id = $1 FOR UPDATE`,
    [id],
  );
  const row = result.rows[0];
  return row ? { id: row.id, fullName: row.full_name, phone: row.phone, status: row.status } : null;
}

/** Grava os valores FINAIS (já resolvidos pelo serviço — campo não informado mantém o atual). Chamar só
 * quando ao menos um dos dois difere do que `lockAccountContactById` leu (o serviço decide; aqui é só SQL). */
export async function updateAccountContact(client: PoolClient, id: string, input: { readonly fullName: string; readonly phone: string | null }): Promise<void> {
  await client.query(`UPDATE accounts SET full_name = $2, phone = $3 WHERE id = $1`, [id, input.fullName, input.phone]);
}

export async function subjectLookupByEmail(db: Queryable, email: string): Promise<SubjectLookupResult> {
  const [accounts, driverApplications, waitlistSignups] = await Promise.all([
    db.query<{ id: string; account_type: string; email: string; full_name: string; status: string; created_at: Date }>(
      `SELECT id, account_type, email, full_name, status, created_at FROM accounts WHERE lower(email) = $1 ORDER BY created_at ASC`,
      [email],
    ),
    db.query<{ id: string; email: string; name: string; status: string; created_at: Date }>(
      `SELECT id, email, name, status, created_at FROM driver_applications WHERE lower(email) = $1 ORDER BY created_at ASC`,
      [email],
    ),
    db.query<{ id: string; email: string; created_at: Date }>(
      `SELECT id, email, created_at FROM waitlist_signups WHERE lower(email) = $1 ORDER BY created_at ASC`,
      [email],
    ),
  ]);
  return {
    accounts: accounts.rows.map((row) => ({
      id: row.id, accountType: row.account_type, email: row.email, fullName: row.full_name, status: row.status,
      createdAt: row.created_at.toISOString(),
    })),
    driverApplications: driverApplications.rows.map((row) => ({
      id: row.id, email: row.email, name: row.name, status: row.status, createdAt: row.created_at.toISOString(),
    })),
    waitlistSignups: waitlistSignups.rows.map((row) => ({
      id: row.id, email: row.email, createdAt: row.created_at.toISOString(),
    })),
  };
}
