/** Camada de dados — único lugar que fala SQL com `risk_cases`/`risk_signals`/`risk_holds` (fase A2). */
import type { Pool, PoolClient } from 'pg';
import type { RiskCasePriority, RiskCaseResolution, RiskCaseStatus, RiskSubjectKind } from '../domain/risk-case.js';

type Queryable = Pool | PoolClient;

export interface RiskCaseRow {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: RiskSubjectKind;
  readonly status: RiskCaseStatus;
  readonly priority: RiskCasePriority;
  readonly openedAt: string;
  readonly openedBy: string | null;
  readonly assignedTo: string | null;
  readonly lastSignalAt: string | null;
  readonly signalCount: number;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolution: RiskCaseResolution | null;
  readonly resolutionNote: string | null;
  readonly version: number;
}

interface RiskCaseRowRaw {
  id: string;
  subject_account_id: string;
  subject_kind: string;
  status: string;
  priority: string;
  opened_at: Date;
  opened_by: string | null;
  assigned_to: string | null;
  last_signal_at: Date | null;
  signal_count: number;
  resolved_at: Date | null;
  resolved_by: string | null;
  resolution: string | null;
  resolution_note: string | null;
  version: number;
}

function mapCaseRow(row: RiskCaseRowRaw): RiskCaseRow {
  return {
    id: row.id,
    subjectAccountId: row.subject_account_id,
    subjectKind: row.subject_kind as RiskSubjectKind,
    status: row.status as RiskCaseStatus,
    priority: row.priority as RiskCasePriority,
    openedAt: row.opened_at.toISOString(),
    openedBy: row.opened_by,
    assignedTo: row.assigned_to,
    lastSignalAt: row.last_signal_at ? row.last_signal_at.toISOString() : null,
    signalCount: row.signal_count,
    resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
    resolvedBy: row.resolved_by,
    resolution: row.resolution as RiskCaseResolution | null,
    resolutionNote: row.resolution_note,
    version: row.version,
  };
}

const CASE_COLUMNS = `id, subject_account_id, subject_kind, status, priority, opened_at, opened_by, assigned_to,
       last_signal_at, signal_count, resolved_at, resolved_by, resolution, resolution_note, version`;

export interface ListCasesFilter {
  readonly status: RiskCaseStatus | null;
  readonly priority: RiskCasePriority | null;
  readonly subjectKind: RiskSubjectKind | null;
  readonly after: { readonly openedAt: string; readonly id: string } | null;
  readonly limit: number;
}

/** Mais recente primeiro (`opened_at DESC, id DESC`), keyset — mesmo padrão de `privacy-request-repository.ts`. Busca `limit + 1` para o chamador saber se há próxima página. */
export async function listCases(db: Queryable, filter: ListCasesFilter): Promise<readonly RiskCaseRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let i = 1;
  if (filter.status !== null) {
    conditions.push(`status = $${i++}`);
    params.push(filter.status);
  }
  if (filter.priority !== null) {
    conditions.push(`priority = $${i++}`);
    params.push(filter.priority);
  }
  if (filter.subjectKind !== null) {
    conditions.push(`subject_kind = $${i++}`);
    params.push(filter.subjectKind);
  }
  if (filter.after !== null) {
    conditions.push(`(opened_at, id) < ($${i++}::timestamptz, $${i++}::uuid)`);
    params.push(filter.after.openedAt, filter.after.id);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(filter.limit + 1);
  const result = await db.query<RiskCaseRowRaw>(
    `SELECT ${CASE_COLUMNS} FROM risk_cases ${where} ORDER BY opened_at DESC, id DESC LIMIT $${i}`,
    params,
  );
  return result.rows.map(mapCaseRow);
}

export async function findCaseById(db: Queryable, id: string): Promise<RiskCaseRow | null> {
  const result = await db.query<RiskCaseRowRaw>(`SELECT ${CASE_COLUMNS} FROM risk_cases WHERE id = $1`, [id]);
  const row = result.rows[0];
  return row ? mapCaseRow(row) : null;
}

/** Trava a linha para a decisão (`resolve`) — ninguém mais resolve o MESMO caso ao mesmo tempo. */
export async function lockCaseById(client: PoolClient, id: string): Promise<RiskCaseRow | null> {
  const result = await client.query<RiskCaseRowRaw>(`SELECT ${CASE_COLUMNS} FROM risk_cases WHERE id = $1 FOR UPDATE`, [id]);
  const row = result.rows[0];
  return row ? mapCaseRow(row) : null;
}

export interface ResolveCaseInput {
  readonly resolvedBy: string;
  readonly resolution: RiskCaseResolution;
  readonly resolutionNote: string;
}

/**
 * A chave de idempotência gravada na ÚLTIMA vez que este caso foi resolvido (achado do Órion: a rota exige
 * `Idempotency-Key`, mas até aqui nunca comparava — repetir o MESMO pedido devolvia `case_already_resolved`
 * em vez da resposta original). Mesma receita de `document-review-repository.ts#lastDecisionAudit`.
 */
export async function lastResolveAudit(db: Queryable, caseId: string): Promise<{ readonly idempotencyKey: string | null } | null> {
  const result = await db.query<{ key: string | null }>(
    `SELECT after ->> 'idempotencyKey' AS key
       FROM admin_audit_log
      WHERE target_type = 'risk_case' AND target_id = $1 AND action = 'risk_case.resolved'
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [caseId],
  );
  const row = result.rows[0];
  return row ? { idempotencyKey: row.key } : null;
}

/** Só chamar depois de `lockCaseById` ter confirmado `status <> 'resolved'` e a versão esperada — a trava já garante atomicidade. */
export async function resolveCase(client: PoolClient, id: string, input: ResolveCaseInput): Promise<RiskCaseRow> {
  const result = await client.query<RiskCaseRowRaw>(
    `UPDATE risk_cases
        SET status = 'resolved', resolved_at = now(), resolved_by = $2, resolution = $3, resolution_note = $4,
            version = version + 1
      WHERE id = $1
  RETURNING ${CASE_COLUMNS}`,
    [id, input.resolvedBy, input.resolution, input.resolutionNote],
  );
  return mapCaseRow(result.rows[0]!);
}

export interface RiskSignalRow {
  readonly id: string;
  readonly ruleCode: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly observedValue: number;
  readonly thresholdApplied: number;
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export async function listSignalsForCase(db: Queryable, caseId: string): Promise<readonly RiskSignalRow[]> {
  const result = await db.query<{
    id: string; rule_code: string; window_start: Date; window_end: Date;
    observed_value: number; threshold_applied: number; evidence: Record<string, unknown>; created_at: Date;
  }>(
    `SELECT id, rule_code, window_start, window_end, observed_value, threshold_applied, evidence, created_at
       FROM risk_signals WHERE case_id = $1 ORDER BY created_at DESC, id DESC`,
    [caseId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    ruleCode: row.rule_code,
    windowStart: row.window_start.toISOString(),
    windowEnd: row.window_end.toISOString(),
    observedValue: row.observed_value,
    thresholdApplied: row.threshold_applied,
    evidence: row.evidence,
    createdAt: row.created_at.toISOString(),
  }));
}

export interface RiskHoldRow {
  readonly id: string;
  readonly kind: string;
  readonly ruleCode: string;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly releasedAt: string | null;
  readonly releasedBy: string | null;
  readonly releaseReason: string | null;
}

export async function listHoldsForCase(db: Queryable, caseId: string): Promise<readonly RiskHoldRow[]> {
  const result = await db.query<{
    id: string; kind: string; rule_code: string; starts_at: Date; expires_at: Date;
    released_at: Date | null; released_by: string | null; release_reason: string | null;
  }>(
    `SELECT id, kind, rule_code, starts_at, expires_at, released_at, released_by, release_reason
       FROM risk_holds WHERE case_id = $1 ORDER BY starts_at DESC, id DESC`,
    [caseId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    ruleCode: row.rule_code,
    startsAt: row.starts_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    releasedAt: row.released_at ? row.released_at.toISOString() : null,
    releasedBy: row.released_by,
    releaseReason: row.release_reason,
  }));
}

/** Libera TODAS as contenções ainda vigentes do caso (§A6: "toda resolução libera as contenções vigentes do caso"). Sem efeito se não houver nenhuma. */
export async function releaseActiveHoldsForCase(client: PoolClient, caseId: string, releasedBy: string, reason: 'cleared' | 'converted'): Promise<number> {
  const result = await client.query(
    `UPDATE risk_holds SET released_at = now(), released_by = $2, release_reason = $3 WHERE case_id = $1 AND released_at IS NULL`,
    [caseId, releasedBy, reason],
  );
  return result.rowCount ?? 0;
}

export interface SubjectSummaryRow {
  readonly id: string;
  readonly publicId: string;
  readonly accountType: 'passenger' | 'driver';
  readonly status: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly blockedAt: string | null;
  readonly blockReason: string | null;
  readonly driverStatus: string | null;
  readonly suspendedAt: string | null;
  readonly suspensionReason: string | null;
}

/** Sujeito resumido do caso (§A6 "sujeito resumido") — junta `drivers` só quando a conta é de motorista. */
export async function findSubjectSummary(db: Queryable, accountId: string): Promise<SubjectSummaryRow | null> {
  const result = await db.query<{
    id: string; public_id: string; account_type: 'passenger' | 'driver'; status: string; email: string;
    full_name: string; phone: string | null; blocked_at: Date | null; block_reason: string | null;
    driver_status: string | null; suspended_at: Date | null; suspension_reason: string | null;
  }>(
    `SELECT acc.id, acc.public_id, acc.account_type, acc.status, acc.email, acc.full_name, acc.phone,
            acc.blocked_at, acc.block_reason, d.status AS driver_status, d.suspended_at, d.suspension_reason
       FROM accounts acc LEFT JOIN drivers d ON d.account_id = acc.id
      WHERE acc.id = $1`,
    [accountId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    publicId: row.public_id,
    accountType: row.account_type,
    status: row.status,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    blockedAt: row.blocked_at ? row.blocked_at.toISOString() : null,
    blockReason: row.block_reason,
    driverStatus: row.driver_status,
    suspendedAt: row.suspended_at ? row.suspended_at.toISOString() : null,
    suspensionReason: row.suspension_reason,
  };
}

/**
 * A3 (§A3.4/AF5): contenção VIGENTE de um `kind` para a conta — `released_at IS NULL` sozinho não basta
 * (uma contenção pode ter só VENCIDO, sem que ninguém a tenha liberado; AF6). Usada pela camada de SERVIÇO
 * (`quote-service.ts`, `no_new_trips`) — a camada de GATILHO equivalente é `fare_quotes_guard()`/
 * `driver_availability_blockers()` (migração 0053), nunca a mesma consulta reaproveitada: o banco não pode
 * confiar numa função de aplicação para a sua própria defesa em profundidade.
 */
export async function hasActiveHold(db: Queryable, subjectAccountId: string, kind: 'no_new_trips' | 'no_new_offers'): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM risk_holds WHERE subject_account_id = $1 AND kind = $2 AND released_at IS NULL AND expires_at > now() LIMIT 1`,
    [subjectAccountId, kind],
  );
  return (result.rowCount ?? 0) > 0;
}
