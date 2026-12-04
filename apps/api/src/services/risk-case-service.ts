/**
 * Lógica de negócio do caso humano do antifraude — fases A2+A3 (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §A2/§A3/§A6). Camadas: rota (`admin-risk-route.ts`, validação de forma) → este serviço (regra + transação) →
 * `risk-case-repository.ts` (SQL).
 *
 * Escopo: listar a fila, o detalhe (sinais + contenções + sujeito resumido), `resolve`, abrir caso à mão
 * (`openCaseManually`), assumir (`assignCase`) e liberar contenção isolada (`releaseHold`).
 *
 * `resolve` com `blocked`/`suspended` chama `blockPassengerWithClient`/`suspendWithClient` NA MESMA
 * transação (§A6: "chama o mesmo blockPassenger da 0048 na mesma transação") — por isso o risco de
 * `blocked_by`/autor sem admin não existe aqui: o autor é SEMPRE `actor.adminId`, nunca o corpo.
 *
 * PENDÊNCIA CONHECIDA (documentada para quem abrir a A3): `accounts.block_case_id` e
 * `drivers.suspension_case_id` (migração 0051, "fora desta migração, de propósito") ainda não existem —
 * o vínculo caso→bloqueio fica só em `risk_cases.resolution`/`resolved_at`, nunca em `accounts`/`drivers`.
 * A prova AF10 ("resolver como blocked... e caso vinculado") está no plano faseado sob A3, não aqui.
 *
 * SEGUNDA PENDÊNCIA (mesma família): nem `risk_cases` (abertura à mão) nem `risk_holds` (liberação
 * isolada) ganharam coluna própria para a nota do admin na migração 0051 — só `resolution_note` existe,
 * e nasce com o `resolve`. O `note` de `openCaseManually`/`releaseHold` vive SÓ em
 * `admin_audit_log.after.note`, SEM a escrubagem que `resolution_note` já tem prevista. Registrar para o
 * Cronos decidir se vale uma coluna (`risk_cases.opening_note`/`risk_holds.release_note`) — não inventei
 * uma aqui para não migrar schema fora do que foi pedido nesta fatia.
 *
 * DECISÃO EXPLÍCITA sobre `releaseHold` (pedida no handoff): soltar a contenção `no_new_offers` NÃO
 * devolve o motorista ao ar sozinho. `risk_holds_force_driver_offline` (0053) só dispara em INSERT —
 * não existe gatilho simétrico que ligue `driver_online_state.online` de volta num release/expiração.
 * Isso é intencional: forçar TRUE um estado que o app não pediu (app fechado, turno encerrado, GPS
 * parado) seria o sistema inventando presença — o mesmo motivo pelo qual o antifraude nunca age sozinho
 * (§A3, PG-52/AF-D1). Depois do release, `driver_availability_blockers()` já não devolve
 * `driver_under_review` (a vigência olha `released_at`/`expires_at`), então a PRÓXIMA tentativa do
 * motorista de ficar online passa — mas é ele quem tem que pedir, pelo caminho normal do app.
 */
import type { Pool, PoolClient } from 'pg';
import type { OpenCaseInput, ReleaseHoldInput, ResolveCaseInput, RiskCaseQueueQuery, RiskCaseResolution } from '../domain/risk-case.js';
import { isResolutionApplicable, isRoleAllowedForResolution } from '../domain/risk-case.js';
import { decodeCursor, encodeCursor } from '../domain/pagination.js';
import { isUuid } from '../domain/driver-onboarding.js';
import type { AdminRole } from '../domain/admin.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import * as repo from '../repositories/risk-case-repository.js';
import { blockPassengerWithClient } from './passenger-moderation-service.js';
import { suspendWithClient } from './document-review-service.js';
import type { FastifyBaseLogger } from 'fastify';

export interface RiskActor {
  readonly adminId: string;
  readonly role: AdminRole;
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
// Fila (GET /risk/cases)
// ---------------------------------------------------------------------------------------------------------------------

export interface RiskCaseQueueItem {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: repo.RiskCaseRow['subjectKind'];
  readonly status: repo.RiskCaseRow['status'];
  readonly priority: repo.RiskCaseRow['priority'];
  readonly openedAt: string;
  readonly lastSignalAt: string | null;
  readonly signalCount: number;
  readonly resolvedAt: string | null;
  readonly resolution: RiskCaseResolution | null;
}

export type QueueOutcome =
  | { readonly kind: 'ok'; readonly items: readonly RiskCaseQueueItem[]; readonly nextCursor?: string }
  | { readonly kind: 'invalid_cursor' };

function toQueueItem(row: repo.RiskCaseRow): RiskCaseQueueItem {
  return {
    id: row.id, subjectAccountId: row.subjectAccountId, subjectKind: row.subjectKind, status: row.status,
    priority: row.priority, openedAt: row.openedAt, lastSignalAt: row.lastSignalAt, signalCount: row.signalCount,
    resolvedAt: row.resolvedAt, resolution: row.resolution,
  };
}

/** Sem e-mail nem nome na lista (mesmo padrão de `privacy-request-service.ts#listQueue`): só o detalhe mostra. */
export async function listCases(pool: Pool, query: RiskCaseQueueQuery, actor: RiskActor): Promise<QueueOutcome> {
  let after: { openedAt: string; id: string } | null = null;
  if (query.cursor !== null) {
    const decoded = decodeCursor(query.cursor);
    if (!decoded || !isUuid(decoded.id)) return { kind: 'invalid_cursor' };
    after = { openedAt: decoded.createdAt, id: decoded.id };
  }
  const rows = await repo.listCases(pool, {
    status: query.status, priority: query.priority, subjectKind: query.subjectKind, after, limit: query.limit,
  });
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > query.limit && last ? encodeCursor(last.openedAt, last.id) : undefined;
  await insertAuditLog(pool, {
    adminId: actor.adminId, action: 'risk_case.listed', targetType: 'risk_case', targetId: null,
    after: { status: query.status, priority: query.priority, subjectKind: query.subjectKind, count: page.length, paged: query.cursor !== null },
    ipAddress: actor.ipAddress,
  });
  return { kind: 'ok', items: page.map(toQueueItem), ...(nextCursor !== undefined ? { nextCursor } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Detalhe (GET /risk/cases/:id)
// ---------------------------------------------------------------------------------------------------------------------

export interface RiskCaseSubject {
  readonly id: string;
  readonly publicId: string;
  readonly accountType: 'passenger' | 'driver';
  readonly status: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly blockedAt: string | null;
  readonly driverStatus: string | null;
  readonly suspendedAt: string | null;
}

export interface RiskCaseSignal {
  readonly id: string;
  readonly ruleCode: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly observedValue: number;
  readonly thresholdApplied: number;
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface RiskCaseHold {
  readonly id: string;
  readonly kind: string;
  readonly ruleCode: string;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly releasedAt: string | null;
  readonly releaseReason: string | null;
}

export interface RiskCaseDetail {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: repo.RiskCaseRow['subjectKind'];
  readonly status: repo.RiskCaseRow['status'];
  readonly priority: repo.RiskCaseRow['priority'];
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
  readonly subject: RiskCaseSubject | null;
  readonly signals: readonly RiskCaseSignal[];
  readonly holds: readonly RiskCaseHold[];
}

/** `null` = 404. Cada chamada é uma visualização auditada (`risk_case.viewed`), sem cache (dado pessoal do sujeito). */
export async function getCaseDetail(pool: Pool, id: string, actor: RiskActor): Promise<RiskCaseDetail | null> {
  const row = await repo.findCaseById(pool, id);
  if (!row) return null;
  await insertAuditLog(pool, { adminId: actor.adminId, action: 'risk_case.viewed', targetType: 'risk_case', targetId: id, ipAddress: actor.ipAddress });
  const [subjectRow, signals, holds] = await Promise.all([
    repo.findSubjectSummary(pool, row.subjectAccountId),
    repo.listSignalsForCase(pool, id),
    repo.listHoldsForCase(pool, id),
  ]);
  return {
    id: row.id, subjectAccountId: row.subjectAccountId, subjectKind: row.subjectKind, status: row.status,
    priority: row.priority, openedAt: row.openedAt, openedBy: row.openedBy, assignedTo: row.assignedTo,
    lastSignalAt: row.lastSignalAt, signalCount: row.signalCount, resolvedAt: row.resolvedAt, resolvedBy: row.resolvedBy,
    resolution: row.resolution, resolutionNote: row.resolutionNote, version: row.version,
    subject: subjectRow ? {
      id: subjectRow.id, publicId: subjectRow.publicId, accountType: subjectRow.accountType, status: subjectRow.status,
      email: subjectRow.email, fullName: subjectRow.fullName, phone: subjectRow.phone, blockedAt: subjectRow.blockedAt,
      driverStatus: subjectRow.driverStatus, suspendedAt: subjectRow.suspendedAt,
    } : null,
    signals: signals.map((signal) => ({
      id: signal.id, ruleCode: signal.ruleCode, windowStart: signal.windowStart, windowEnd: signal.windowEnd,
      observedValue: signal.observedValue, thresholdApplied: signal.thresholdApplied, evidence: signal.evidence,
      createdAt: signal.createdAt,
    })),
    holds: holds.map((hold) => ({
      id: hold.id, kind: hold.kind, ruleCode: hold.ruleCode, startsAt: hold.startsAt, expiresAt: hold.expiresAt,
      releasedAt: hold.releasedAt, releaseReason: hold.releaseReason,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Resolver (POST /risk/cases/:id/resolve)
// ---------------------------------------------------------------------------------------------------------------------

export type ResolveOutcome =
  | { readonly kind: 'ok'; readonly case: { readonly id: string; readonly status: 'resolved'; readonly resolution: RiskCaseResolution; readonly resolvedAt: string; readonly version: number } }
  | { readonly kind: 'not_found' | 'own_registration' | 'case_already_resolved' | 'case_conflict' | 'resolution_not_applicable' | 'driver_suspend_role_required' | 'idempotency_key_reused' };

/**
 * Achado do Órion: a rota EXIGE `Idempotency-Key`, mas até aqui nunca comparava contra o pedido anterior
 * — repetir a MESMA chave devolvia `case_already_resolved` em vez da resposta original (ao contrário do
 * padrão real do projeto, `document-review-service.ts#approve/reject`). Mesma chave + mesmo pedido
 * (resolução e nota idênticas) = replay, devolve a resposta de quando resolveu de fato; mesma chave com
 * outro conteúdo = `idempotency_key_reused`; chave diferente = o conflito de sempre, `case_already_resolved`.
 */
function replayOrConflict(row: repo.RiskCaseRow, last: { readonly idempotencyKey: string | null } | null, key: string, input: ResolveCaseInput): ResolveOutcome {
  if (last && last.idempotencyKey === key) {
    if (row.resolution !== input.resolution || row.resolutionNote !== input.note) return { kind: 'idempotency_key_reused' };
    return { kind: 'ok', case: { id: row.id, status: 'resolved', resolution: row.resolution!, resolvedAt: row.resolvedAt!, version: row.version } };
  }
  return { kind: 'case_already_resolved' };
}

/**
 * Ordem: 404 → já resolvido (replay pela `Idempotency-Key`, ou 409 `case_already_resolved`/
 * `idempotency_key_reused`) → versão não bate (409 `case_conflict`) → resolução incompatível com o tipo
 * de sujeito (409 `resolution_not_applicable`) → papel do admin não alcança `suspended` (403
 * `driver_suspend_role_required` — o gatilho `drivers_suspender_role` do banco recusaria do mesmo jeito;
 * checar aqui dá um erro limpo em vez de 503) → efeito (block/suspend, que pode devolver 403
 * `own_registration`) → grava o caso resolvido → libera contenções vigentes (§A6: "toda resolução libera
 * as contenções vigentes do caso") → audita.
 */
export async function resolveCase(pool: Pool, caseId: string, input: ResolveCaseInput, actor: RiskActor, log: FastifyBaseLogger, idempotencyKey: string): Promise<ResolveOutcome> {
  return attempt<ResolveOutcome>(pool, async (client) => {
    const row = await repo.lockCaseById(client, caseId);
    if (!row) throw new Abort<ResolveOutcome>({ kind: 'not_found' });
    if (row.status === 'resolved') {
      const last = await repo.lastResolveAudit(client, caseId);
      throw new Abort<ResolveOutcome>(replayOrConflict(row, last, idempotencyKey, input));
    }
    if (row.version !== input.expectedVersion) throw new Abort<ResolveOutcome>({ kind: 'case_conflict' });
    if (!isResolutionApplicable(input.resolution, row.subjectKind)) throw new Abort<ResolveOutcome>({ kind: 'resolution_not_applicable' });
    if (!isRoleAllowedForResolution(input.resolution, actor.role)) throw new Abort<ResolveOutcome>({ kind: 'driver_suspend_role_required' });

    if (input.resolution === 'blocked') {
      const outcome = await blockPassengerWithClient(client, row.subjectAccountId, input.note, actor, `risk-case:${caseId}`, log);
      if (outcome.kind === 'own_registration') throw new Abort<ResolveOutcome>({ kind: 'own_registration' });
      // `not_found` só ocorre se a conta sumiu entre a abertura do caso e o resolve (ex.: exclusão LGPD
      // concluída nesse intervalo) — a conta não existe mais para bloquear, mas o caso ainda pode ser
      // encerrado; log avisa em vez de travar o admin numa resolução impossível.
      if (outcome.kind === 'not_found') log.warn({ event: 'risk_case_resolve_subject_vanished', caseId, subjectAccountId: row.subjectAccountId, resolution: 'blocked' });
    } else if (input.resolution === 'suspended') {
      const outcome = await suspendWithClient(client, row.subjectAccountId, input.note, actor, `risk-case:${caseId}`);
      if (outcome.kind === 'own_registration') throw new Abort<ResolveOutcome>({ kind: 'own_registration' });
      if (outcome.kind === 'not_found') log.warn({ event: 'risk_case_resolve_subject_vanished', caseId, subjectAccountId: row.subjectAccountId, resolution: 'suspended' });
    }

    const resolved = await repo.resolveCase(client, caseId, { resolvedBy: actor.adminId, resolution: input.resolution, resolutionNote: input.note });
    const releasedHolds = await repo.releaseActiveHoldsForCase(client, caseId, actor.adminId, 'cleared');
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'risk_case.resolved', targetType: 'risk_case', targetId: caseId,
      before: { status: row.status, version: row.version },
      after: { status: 'resolved', resolution: input.resolution, version: resolved.version, releasedHolds, idempotencyKey },
      ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', case: { id: resolved.id, status: 'resolved', resolution: input.resolution, resolvedAt: resolved.resolvedAt!, version: resolved.version } };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Abrir caso à mão (POST /risk/cases) — fase A3
// ---------------------------------------------------------------------------------------------------------------------

export interface RiskCaseSummary {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: repo.RiskCaseRow['subjectKind'];
  readonly status: repo.RiskCaseRow['status'];
  readonly priority: repo.RiskCaseRow['priority'];
  readonly openedAt: string;
  readonly openedBy: string | null;
  readonly version: number;
}

function toSummary(row: repo.RiskCaseRow): RiskCaseSummary {
  return {
    id: row.id, subjectAccountId: row.subjectAccountId, subjectKind: row.subjectKind, status: row.status,
    priority: row.priority, openedAt: row.openedAt, openedBy: row.openedBy, version: row.version,
  };
}

export type OpenCaseOutcome =
  | { readonly kind: 'ok'; readonly case: RiskCaseSummary }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'case_already_open'; readonly caseId: string }
  | { readonly kind: 'idempotency_key_reused' };

/**
 * `POST /risk/cases` (§A6) — abre caso quando a suspeita vem de denúncia, não da varredura (A1).
 * `opened_by` SEMPRE `actor.adminId` (nunca o corpo).
 *
 * Idempotência: diferente de `resolveCase`, o recurso NÃO EXISTE antes desta chamada — não há linha
 * para travar com `FOR UPDATE`. O replay procura a última vez que ESTE admin usou esta `Idempotency-Key`
 * (`lastManualOpenAudit`, por admin+chave, não por `target_id`): mesmo sujeito e mesma nota devolvem o
 * MESMO caso; conteúdo diferente é `idempotency_key_reused`.
 *
 * Um sujeito só tem UM caso não resolvido (`risk_cases_one_open_per_subject`, 0051) — se já existe,
 * `409 case_already_open` com o id do caso existente (o admin navega até lá); nunca duplica nem alimenta
 * silenciosamente (diferente da varredura, que soma sinal — aqui não há sinal nenhum para somar).
 */
export async function openCaseManually(pool: Pool, input: OpenCaseInput, actor: RiskActor, idempotencyKey: string): Promise<OpenCaseOutcome> {
  return attempt<OpenCaseOutcome>(pool, async (client) => {
    const replay = await repo.lastManualOpenAudit(client, actor.adminId, idempotencyKey);
    if (replay) {
      if (replay['subjectAccountId'] !== input.subjectAccountId || replay['note'] !== input.note) {
        throw new Abort<OpenCaseOutcome>({ kind: 'idempotency_key_reused' });
      }
      const row = await repo.findCaseById(client, replay['caseId'] as string);
      if (row) throw new Abort<OpenCaseOutcome>({ kind: 'ok', case: toSummary(row) });
      // O caso do replay sumiu (nunca deveria — risk_cases não tem DELETE para vuumbora_api): segue e abre de novo.
    }

    const subjectKind = await repo.findSubjectKind(client, input.subjectAccountId);
    if (!subjectKind) throw new Abort<OpenCaseOutcome>({ kind: 'not_found' });

    const created = await repo.insertManualCase(client, { subjectAccountId: input.subjectAccountId, subjectKind, openedBy: actor.adminId });
    if (!created) {
      const existing = await repo.findOpenCaseBySubject(client, input.subjectAccountId);
      throw new Abort<OpenCaseOutcome>({ kind: 'case_already_open', caseId: existing!.id });
    }

    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'risk_case.opened_manually', targetType: 'risk_case', targetId: created.id,
      after: { caseId: created.id, subjectAccountId: input.subjectAccountId, note: input.note, idempotencyKey },
      ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', case: toSummary(created) };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Assumir (POST /risk/cases/:id/assign) — fase A3
// ---------------------------------------------------------------------------------------------------------------------

export type AssignOutcome =
  | { readonly kind: 'ok'; readonly case: { readonly id: string; readonly assignedTo: string; readonly version: number } }
  | { readonly kind: 'not_found' | 'case_already_resolved' | 'idempotency_key_reused' };

/**
 * `POST /risk/cases/:id/assign` (§A6) — reivindica o caso para SI MESMO. `assignedTo` é SEMPRE
 * `actor.adminId` (não há corpo: "a si mesmo"). Sempre sobrescreve qualquer responsável anterior — é
 * um claim, não uma exclusividade: evita um caso ficar preso a um admin que saiu de férias. Também move
 * `open` → `in_review` (nada no código fazia essa transição até aqui: a varredura só cria `open`, e
 * `resolve` só sai dela para `resolved`).
 *
 * Idempotência: o único "conteúdo" de um assign é QUEM assina (não há corpo) — então o replay (mesma
 * chave) só é válido se for o MESMO admin de antes; a mesma chave usada por um admin DIFERENTE é
 * `idempotency_key_reused` (mesmo molde de `replayOrConflict` do `resolveCase`, adaptado: aqui o "campo
 * que pode divergir" é o ator, não um campo do corpo).
 */
export async function assignCase(pool: Pool, caseId: string, actor: RiskActor, idempotencyKey: string): Promise<AssignOutcome> {
  return attempt<AssignOutcome>(pool, async (client) => {
    const row = await repo.lockCaseById(client, caseId);
    if (!row) throw new Abort<AssignOutcome>({ kind: 'not_found' });
    if (row.status === 'resolved') throw new Abort<AssignOutcome>({ kind: 'case_already_resolved' });

    const last = await repo.lastAssignAudit(client, caseId);
    if (last && last.idempotencyKey === idempotencyKey) {
      if (last.adminId !== actor.adminId) throw new Abort<AssignOutcome>({ kind: 'idempotency_key_reused' });
      // Replay: o MESMO admin, a MESMA chave — não reassume de novo nem bate a versão outra vez.
      return { kind: 'ok', case: { id: row.id, assignedTo: row.assignedTo ?? actor.adminId, version: row.version } };
    }

    const updated = await repo.assignCase(client, caseId, actor.adminId);
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'risk_case.assigned', targetType: 'risk_case', targetId: caseId,
      before: { assignedTo: row.assignedTo, status: row.status }, after: { assignedTo: actor.adminId, status: 'in_review', idempotencyKey },
      ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', case: { id: updated.id, assignedTo: updated.assignedTo!, version: updated.version } };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Liberar contenção isolada (POST /risk/holds/:id/release) — fase A3
// ---------------------------------------------------------------------------------------------------------------------

export type ReleaseHoldOutcome =
  | { readonly kind: 'ok'; readonly hold: { readonly id: string; readonly caseId: string; readonly releasedAt: string; readonly releasedBy: string; readonly releaseReason: 'cleared' } }
  | { readonly kind: 'not_found' | 'hold_already_released' | 'idempotency_key_reused' };

/**
 * `POST /risk/holds/:id/release` (§A6) — solta a contenção antes do prazo. `release_reason` é SEMPRE
 * `'cleared'` aqui (nunca `'expired'`, que só nasce sozinho da leitura de `expires_at`; nunca
 * `'converted'`, que é efeito exclusivo de `resolveCase` ao bloquear/suspender o sujeito). Ver o
 * cabeçalho do arquivo para a decisão sobre o motorista NÃO voltar ao ar sozinho.
 *
 * Idempotência: mesmo molde de `replayOrConflict` do `resolveCase` — já liberada + mesma chave + mesma
 * nota = replay (devolve o resultado de quando liberou de fato); mesma chave com nota diferente =
 * `idempotency_key_reused`; chave diferente = `hold_already_released`.
 */
export async function releaseHold(pool: Pool, holdId: string, input: ReleaseHoldInput, actor: RiskActor, idempotencyKey: string): Promise<ReleaseHoldOutcome> {
  return attempt<ReleaseHoldOutcome>(pool, async (client) => {
    const row = await repo.lockHoldById(client, holdId);
    if (!row) throw new Abort<ReleaseHoldOutcome>({ kind: 'not_found' });

    if (row.releasedAt !== null) {
      const last = await repo.lastHoldReleaseAudit(client, holdId);
      if (last && last.idempotencyKey === idempotencyKey) {
        if (last.note !== input.note) throw new Abort<ReleaseHoldOutcome>({ kind: 'idempotency_key_reused' });
        throw new Abort<ReleaseHoldOutcome>({ kind: 'ok', hold: { id: row.id, caseId: row.caseId, releasedAt: row.releasedAt, releasedBy: row.releasedBy!, releaseReason: 'cleared' } });
      }
      throw new Abort<ReleaseHoldOutcome>({ kind: 'hold_already_released' });
    }

    const released = await repo.releaseHoldById(client, holdId, actor.adminId);
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'risk_hold.released', targetType: 'risk_hold', targetId: holdId,
      before: { releasedAt: null }, after: { note: input.note, idempotencyKey },
      ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', hold: { id: released.id, caseId: released.caseId, releasedAt: released.releasedAt!, releasedBy: released.releasedBy!, releaseReason: 'cleared' } };
  });
}
