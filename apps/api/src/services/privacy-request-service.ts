/**
 * Lógica de negócio da fila LGPD — fases L0+L1 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B). Camadas:
 * rota (`admin-privacy-route.ts`, validação de forma) → este serviço (regra + transação) →
 * `privacy-request-repository.ts` (SQL).
 *
 * Escopo: registrar pedido chegado por e-mail, listar a fila, o detalhe com a trilha (L0); buscar/vincular
 * sujeito e verificar identidade por código de e-mail OU manualmente (L1); corrigir nome/telefone da CONTA
 * vinculada (L3, `correctSubject`). Exportar/excluir ainda são L2/L4.
 *
 * Toda escrita grava DUAS trilhas na MESMA transação: `admin_audit_log` (CR-09, ações do painel) e
 * `privacy_request_events` (§B4, "trilha de prestação de contas do pedido" — nunca o mesmo papel do
 * `admin_audit_log`, que é append-only e NUNCA apagado): por isso a nota/descrição livre do titular NUNCA
 * vai para o `admin_audit_log`, só o `after` com metadados — mesmo cuidado de `document-review-service.ts`
 * com a nota interna de recusa).
 */
import type { Pool, PoolClient } from 'pg';
import {
  dueStatusOf, isReceivedAtInRange, type ConfirmIdentityInput, type CorrectionInput, type CreateRequestInput,
  type DueStatus, type LinkRiskCaseInput, type LinkSubjectInput, type PrivacyRequestStatus, type QueueQuery,
  TERMINAL_STATUSES,
} from '../domain/privacy-request.js';
import { decodeCursor, encodeCursor } from '../domain/pagination.js';
import { isUuid } from '../domain/driver-onboarding.js';
import type { AdminRole } from '../domain/admin.js';
import { generateEmailCode, hashEmailCode } from '../lib/email-code.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import { consumeEmailCode, issueEmailCode } from '../repositories/email-code-repository.js';
import * as repo from '../repositories/privacy-request-repository.js';
import * as riskCaseRepo from '../repositories/risk-case-repository.js';
import { deliverCode, type MailDeps } from './code-delivery.js';

export interface AdminActor {
  readonly adminId: string;
  readonly role: AdminRole;
  readonly ipAddress: string | null;
}

/** Config mínima que estas funções precisam de `AuthConfig` (lib/auth-config.ts) — importar o tipo inteiro
 * acoplaria a identidade dos apps à fila LGPD por um detalhe de assinatura; só os campos usados. */
export interface IdentityCodeConfig {
  readonly pepper: string;
  readonly emailCodeTtlSeconds: number;
  readonly emailCodeMinIntervalSeconds: number;
  readonly emailCodeMaxPerHour: number;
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
  readonly identityStatus: string;
  readonly identityMethod: string | null;
  readonly status: PrivacyRequestStatus;
  readonly receivedAt: string;
  readonly dueAt: string;
  readonly deadlineDaysApplied: number;
  readonly dueStatus: DueStatus;
  /** Fase L7 (§B2/§A3, art. 20): caso do antifraude vinculado — só não-nulo em `type === 'automated_review'`. */
  readonly riskCaseId: string | null;
  /** Concorrência otimista (L1): toda chamada de `subject`/`identity/confirm` precisa do valor ATUAL. */
  readonly version: number;
  readonly createdAt: string;
}

export type CreateOutcome = { readonly kind: 'ok'; readonly request: CreatedRequest } | { readonly kind: 'received_at_out_of_range' };

function toCreatedRequest(row: repo.RequestRow, now: Date): CreatedRequest {
  return {
    id: row.id, protocol: row.protocol, type: row.type, channel: row.channel, subjectKind: row.subjectKind,
    identityStatus: row.identityStatus, identityMethod: row.identityMethod,
    status: row.status, receivedAt: row.receivedAt, dueAt: row.dueAt, deadlineDaysApplied: row.deadlineDaysApplied,
    dueStatus: dueStatusOf(row.dueAt, now, row.status), riskCaseId: row.riskCaseId, version: row.version, createdAt: row.createdAt,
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

export type QueueItem = CreatedRequest;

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
    items: page.map((row) => toCreatedRequest(row, now)),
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

// ---------------------------------------------------------------------------------------------------------------------
// Buscar sujeito (POST /privacy/subject-lookup) — fase L1 (§B5/§B7)
// ---------------------------------------------------------------------------------------------------------------------

/** Nunca audita o e-mail buscado (§B7: "privacy_subject.looked_up (sem o e-mail)") — só a CONTAGEM de cada tipo. */
export async function lookupSubject(pool: Pool, email: string, actor: AdminActor): Promise<repo.SubjectLookupResult> {
  const result = await repo.subjectLookupByEmail(pool, email);
  await insertAuditLog(pool, {
    adminId: actor.adminId, action: 'privacy_subject.looked_up', targetType: 'privacy_subject', targetId: null,
    after: { accounts: result.accounts.length, driverApplications: result.driverApplications.length, waitlistSignups: result.waitlistSignups.length },
    ipAddress: actor.ipAddress,
  });
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// Vincular sujeito (POST /privacy/requests/:id/subject) — fase L1 (§B6/§B7)
// ---------------------------------------------------------------------------------------------------------------------

export type LinkSubjectOutcome =
  | { readonly kind: 'ok'; readonly request: CreatedRequest }
  | { readonly kind: 'not_found' | 'subject_not_found' | 'request_closed' | 'request_conflict' };

/**
 * Ordem: 404 (pedido) → 409 `request_closed` (ciclo já terminou) → 409 `request_conflict` (versão não
 * bate) → 404 `subject_not_found` (o id apontado não existe na tabela do `subjectKind` escolhido) →
 * grava o vínculo. Nenhuma escrita acontece antes do último passo — todo exit antecipado pode usar
 * `Abort` sem risco de perder uma mutação já aplicada.
 *
 * Achado do Órion (auditoria A2/L1): trocar o SUJEITO vinculado reseta `identityStatus`/`identityMethod`
 * para `pending`/`null` — um pedido `verified` para a conta A não pode continuar `verified` depois de
 * apontar para a conta B, senão L2-L4 (exportar/excluir) herdam esse portão furado. O reset só é visível
 * no evento/auditoria quando muda algo de fato (identidade já estava `verified`/`failed`): vincular um
 * pedido recém-criado (`pending` por padrão) à sua PRIMEIRA conta não gera nota nem campo extra.
 *
 * Fase L7, mesma classe de furo: o vínculo com o caso do antifraude também cai quando o sujeito muda. O
 * caso é de UMA conta; mantê-lo deixaria o pedido da pessoa B apontando para o caso da pessoa A, e
 * `risk_case_already_linked` impediria de corrigir.
 */
export async function linkSubject(pool: Pool, requestId: string, input: LinkSubjectInput, actor: AdminActor): Promise<LinkSubjectOutcome> {
  return attempt<LinkSubjectOutcome>(pool, async (client) => {
    const row = await repo.lockRequestById(client, requestId);
    if (!row) throw new Abort<LinkSubjectOutcome>({ kind: 'not_found' });
    if (TERMINAL_STATUSES.includes(row.status)) throw new Abort<LinkSubjectOutcome>({ kind: 'request_closed' });
    if (row.version !== input.expectedVersion) throw new Abort<LinkSubjectOutcome>({ kind: 'request_conflict' });

    const exists = await repo.subjectExists(client, input.subjectKind, input.subjectId);
    if (!exists) throw new Abort<LinkSubjectOutcome>({ kind: 'subject_not_found' });

    const subjectChanged = row.subjectKind !== input.subjectKind
      || row.subjectAccountId !== (input.subjectKind === 'account' ? input.subjectId : null)
      || row.subjectApplicationId !== (input.subjectKind === 'driver_application' ? input.subjectId : null)
      || row.subjectWaitlistId !== (input.subjectKind === 'waitlist' ? input.subjectId : null);
    const identityReset = subjectChanged && row.identityStatus !== 'pending';
    const riskCaseUnlinked = subjectChanged && row.riskCaseId !== null;
    const notes = [
      ...(identityReset ? ['Identidade resetada porque o sujeito vinculado mudou.'] : []),
      ...(riskCaseUnlinked ? ['Vínculo com o caso do antifraude removido porque o sujeito vinculado mudou.'] : []),
    ];

    const linked = await repo.linkSubject(client, requestId, {
      subjectKind: input.subjectKind,
      subjectAccountId: input.subjectKind === 'account' ? input.subjectId : null,
      subjectApplicationId: input.subjectKind === 'driver_application' ? input.subjectId : null,
      subjectWaitlistId: input.subjectKind === 'waitlist' ? input.subjectId : null,
      resetIdentity: subjectChanged,
    });
    await repo.insertEvent(client, {
      requestId, kind: 'subject_linked', fromStatus: null, toStatus: null, adminId: actor.adminId, actor: 'admin',
      note: notes.length > 0 ? notes.join(' ') : null,
    });
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'privacy_request.subject_linked', targetType: 'privacy_request', targetId: requestId,
      // subjectId é uma REFERÊNCIA (UUID), não o dado pessoal em si — igual a qualquer outro link por id neste serviço.
      before: { subjectKind: row.subjectKind, ...(riskCaseUnlinked ? { riskCaseId: row.riskCaseId } : {}) },
      after: {
        subjectKind: input.subjectKind, subjectId: input.subjectId,
        ...(identityReset ? { identityReset: true } : {}), ...(riskCaseUnlinked ? { riskCaseUnlinked: true } : {}),
      },
      ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', request: toCreatedRequest(linked, new Date()) };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Vincular ao caso do antifraude (POST /privacy/requests/:id/risk-case) — fase L7 (§B2/§A3, art. 20)
// ---------------------------------------------------------------------------------------------------------------------

export type LinkRiskCaseOutcome =
  | { readonly kind: 'ok'; readonly request: CreatedRequest }
  | { readonly kind: 'not_found' | 'request_closed' | 'request_conflict' | 'request_type_not_applicable' | 'risk_case_not_found' | 'subject_mismatch' | 'risk_case_already_linked' };

/**
 * Ordem: 404 (pedido) → 409 `request_closed` → 409 `request_conflict` (versão do PEDIDO não bate) → 409
 * `request_type_not_applicable` (só `automated_review` liga a caso — CHECK `privacy_requests_risk_case_type_valid`,
 * 0057, é a segunda linha de defesa) → 409 `risk_case_already_linked` (pedido já aponta para OUTRO caso — não
 * existe rota para desfazer ou trocar, de propósito, ver nota abaixo; só a troca de SUJEITO derruba o
 * vínculo, em `linkSubject`) → 404 `risk_case_not_found` (o caso apontado não existe) → 409
 * `subject_mismatch` (o pedido precisa estar vinculado à MESMA conta do caso — um caso é sempre sobre uma
 * conta, `risk_cases.subject_account_id`; pedido ainda `unidentified` ou vinculado a OUTRO sujeito cai
 * aqui) → liga (ou confirma o
 * mesmo vínculo de novo, idempotente) → sobe a prioridade do caso para `high`.
 *
 * DECISÃO (pedida no handoff, "a prioridade não volta sozinha"): esta fase não cria um "desvincular". Sem
 * essa rota, não existe caminho para a prioridade baixar de volta por este fluxo — e mesmo que um dia
 * exista, a subida para `high` NUNCA deve descer sozinha só porque o vínculo saiu (quem decide se o caso
 * ainda merece prioridade alta é quem RESOLVE o caso, não quem desfaz uma referência). `bumpPriorityToHigh`
 * segue a MESMA régua de `risk-sweep-service.ts` (`priority = CASE WHEN ... THEN 'high' ELSE priority END`):
 * só escalona, nunca chama para baixar. Replinkar ao MESMO caso é um no-op seguro (idempotente); replinkar
 * a um caso DIFERENTE é recusado (`risk_case_already_linked`) em vez de trocar silenciosamente qual caso
 * "ganhou" o art. 20 — se a equipe vinculou o caso errado, a correção é um caso para o Cronos decidir
 * (coluna course-correction fora desta fatia, mesma classe de pendência que `risk_cases.opening_note` em
 * `risk-case-service.ts`).
 */
export async function linkRiskCase(pool: Pool, requestId: string, input: LinkRiskCaseInput, actor: AdminActor): Promise<LinkRiskCaseOutcome> {
  return attempt<LinkRiskCaseOutcome>(pool, async (client) => {
    const row = await repo.lockRequestById(client, requestId);
    if (!row) throw new Abort<LinkRiskCaseOutcome>({ kind: 'not_found' });
    if (TERMINAL_STATUSES.includes(row.status)) throw new Abort<LinkRiskCaseOutcome>({ kind: 'request_closed' });
    if (row.version !== input.expectedVersion) throw new Abort<LinkRiskCaseOutcome>({ kind: 'request_conflict' });
    if (row.type !== 'automated_review') throw new Abort<LinkRiskCaseOutcome>({ kind: 'request_type_not_applicable' });
    if (row.riskCaseId !== null && row.riskCaseId !== input.riskCaseId) throw new Abort<LinkRiskCaseOutcome>({ kind: 'risk_case_already_linked' });

    const riskCase = await riskCaseRepo.lockCaseById(client, input.riskCaseId);
    if (!riskCase) throw new Abort<LinkRiskCaseOutcome>({ kind: 'risk_case_not_found' });
    if (row.subjectKind !== 'account' || row.subjectAccountId !== riskCase.subjectAccountId) throw new Abort<LinkRiskCaseOutcome>({ kind: 'subject_mismatch' });

    const alreadyLinked = row.riskCaseId === input.riskCaseId;
    // `bumpPriorityToHigh` sempre devolve priority='high' (escalonou agora, ou já estava); o que varia é
    // se ELA precisou mudar algo — por isso a nota/auditoria comparam contra `riskCase.priority` (o valor
    // ANTES desta chamada), não contra o retorno.
    const priorityWasRaised = riskCase.priority !== 'high';
    await riskCaseRepo.bumpPriorityToHigh(client, riskCase.id);

    const linked = alreadyLinked ? row : await repo.linkRiskCase(client, requestId, input.riskCaseId);
    if (!alreadyLinked) {
      await repo.insertEvent(client, {
        requestId, kind: 'risk_case_linked', fromStatus: null, toStatus: null, adminId: actor.adminId, actor: 'admin',
        note: priorityWasRaised
          ? 'Vinculado ao caso do antifraude; prioridade do caso elevada para alta (art. 20).'
          : 'Vinculado ao caso do antifraude.',
      });
      await insertAuditLog(client, {
        adminId: actor.adminId, action: 'privacy_request.risk_case_linked', targetType: 'privacy_request', targetId: requestId,
        after: { riskCaseId: input.riskCaseId, priorityRaised: priorityWasRaised }, ipAddress: actor.ipAddress,
      });
    }
    return { kind: 'ok', request: toCreatedRequest(linked, new Date()) };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Verificação de identidade — enviar código (POST /privacy/requests/:id/identity/send-code) — fase L1 (§B5)
// ---------------------------------------------------------------------------------------------------------------------

/** §B7: no máximo 3 códigos por PEDIDO por dia — contado em `privacy_request_events`, não no teto (por
 * CONTA) de `account_email_codes`: uma conta pode ter mais de um pedido LGPD ao mesmo tempo. */
const IDENTITY_CODE_DAILY_LIMIT = 3;

export type SendCodeOutcome =
  | { readonly kind: 'ok'; readonly emailSent: boolean }
  | { readonly kind: 'not_found' | 'request_closed' | 'subject_not_linked' | 'code_rate_limited' | 'unavailable' };

type SendCodePrepared = { readonly kind: 'ready'; readonly email: string; readonly fullName: string; readonly code: string } | SendCodeOutcome;

/**
 * `email_code` só existe quando o pedido está vinculado a uma CONTA (§B5: candidatura/inscrição não têm
 * `account_id` — a verificação delas é `manual`). Nenhuma escrita antes de `issueEmailCode`: todo exit
 * antecipado (inclusive o teto de 3/dia) é seguro com `Abort`. O e-mail só é ENVIADO depois do `COMMIT`
 * (nunca reter a transação durante I/O de rede) — mesmo padrão do cadastro em `identity-service.ts`.
 */
export async function sendIdentityCode(pool: Pool, requestId: string, actor: AdminActor, config: IdentityCodeConfig, deps: MailDeps): Promise<SendCodeOutcome> {
  const prepared = await attempt<SendCodePrepared>(pool, async (client) => {
    const row = await repo.lockRequestById(client, requestId);
    if (!row) throw new Abort<SendCodePrepared>({ kind: 'not_found' });
    if (TERMINAL_STATUSES.includes(row.status)) throw new Abort<SendCodePrepared>({ kind: 'request_closed' });
    if (row.subjectKind !== 'account' || !row.subjectAccountId) throw new Abort<SendCodePrepared>({ kind: 'subject_not_linked' });

    const sentToday = await repo.countRequestEventsSince(client, requestId, 'identity_code_sent', new Date(Date.now() - 24 * 60 * 60 * 1000));
    if (sentToday >= IDENTITY_CODE_DAILY_LIMIT) throw new Abort<SendCodePrepared>({ kind: 'code_rate_limited' });

    const account = await repo.findAccountContactById(client, row.subjectAccountId);
    if (!account || account.status !== 'active') throw new Abort<SendCodePrepared>({ kind: 'subject_not_linked' });

    const code = generateEmailCode();
    const issued = await issueEmailCode(client, {
      accountId: account.id, purpose: 'privacy_request', codeHash: hashEmailCode(config.pepper, 'privacy_request', account.id, code),
      ttlSeconds: config.emailCodeTtlSeconds, minIntervalSeconds: config.emailCodeMinIntervalSeconds, maxPerHour: config.emailCodeMaxPerHour,
    });
    if (issued.outcome === 'too_soon' || issued.outcome === 'rate_limited') throw new Abort<SendCodePrepared>({ kind: 'code_rate_limited' });
    // 'unknown'/'account_inactive': corrida rarissima entre o lock do pedido (acima) e o lock da conta
    // (dentro de issueEmailCode) — a conta vinculada sumiu/foi bloqueada nesse intervalo.
    if (issued.outcome !== 'issued') throw new Abort<SendCodePrepared>({ kind: 'unavailable' });

    await repo.insertEvent(client, {
      requestId, kind: 'identity_code_sent', fromStatus: null, toStatus: null, adminId: actor.adminId, actor: 'admin', note: null,
    });
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'privacy_request.identity_code_sent', targetType: 'privacy_request', targetId: requestId,
      after: { method: 'email_code' }, ipAddress: actor.ipAddress,
    });
    return { kind: 'ready', email: account.email, fullName: account.fullName, code };
  });

  if (prepared.kind !== 'ready') return prepared;
  const emailSent = await deliverCode(deps, { purpose: 'privacy_request', to: prepared.email, fullName: prepared.fullName, code: prepared.code, ttlSeconds: config.emailCodeTtlSeconds });
  return { kind: 'ok', emailSent };
}

// ---------------------------------------------------------------------------------------------------------------------
// Verificação de identidade — confirmar (POST /privacy/requests/:id/identity/confirm) — fase L1 (§B5)
// ---------------------------------------------------------------------------------------------------------------------

export type ConfirmIdentityOutcome =
  | { readonly kind: 'ok'; readonly request: CreatedRequest }
  | { readonly kind: 'invalid_code'; readonly attemptsLeft: number }
  | { readonly kind: 'code_locked' | 'code_expired' }
  | { readonly kind: 'not_found' | 'request_closed' | 'request_conflict' | 'subject_not_linked' | 'type_not_applicable' | 'forbidden' | 'unavailable' };

/**
 * `manual` só para o papel `dono` (§B5) — checado ANTES de abrir transação (nada a desfazer). Dentro da
 * transação: 404 → `request_closed` → `request_conflict` → `subject_not_linked` (sem sujeito vinculado,
 * nenhum dos dois métodos faz sentido) → **`verified` não regride** (achado do Órion: sem este guarda,
 * um pedido já verificado podia ser rebaixado a `failed` por quem só erra o código até travar — a partir
 * daqui `confirmIdentity` é idempotente, devolve o estado atual sem tocar em código nem regravar evento)
 * → `type_not_applicable` (`email_code` exige `subjectKind='account'`; candidatura/inscrição só verificam
 * por `manual`).
 *
 * `config` é `null` quando `AUTH_PEPPER`/`AUTH_EMAIL_CODE_*` (lib/auth-config.ts) não estão configurados —
 * a ROTA já recusa com 503 antes de chamar esta função quando `input.method === 'email_code'` (não dá pra
 * mandar/conferir código sem pepper); o `if (!config)` abaixo é a segunda linha de defesa, nunca a
 * primeira, e nunca é alcançado pelo caminho `manual` (que não usa `config`).
 *
 * A partir de `consumeEmailCode`: CUIDADO — a função do banco já ESCREVE (fecha o código, soma tentativa)
 * em TODO outcome exceto `'no_code'`. Por isso, dali em diante, toda saída usa `return` direto (nunca
 * `Abort`, que FAZ ROLLBACK e desfaria essa escrita — ver `feedback_compor_mesma_transacao_refatora_para_withclient`
 * na memória, mesmo risco, desta vez dentro do próprio arquivo).
 */
export async function confirmIdentity(pool: Pool, requestId: string, input: ConfirmIdentityInput, actor: AdminActor, config: IdentityCodeConfig | null): Promise<ConfirmIdentityOutcome> {
  if (input.method === 'manual' && actor.role !== 'dono') return { kind: 'forbidden' };

  return attempt<ConfirmIdentityOutcome>(pool, async (client) => {
    const row = await repo.lockRequestById(client, requestId);
    if (!row) throw new Abort<ConfirmIdentityOutcome>({ kind: 'not_found' });
    if (TERMINAL_STATUSES.includes(row.status)) throw new Abort<ConfirmIdentityOutcome>({ kind: 'request_closed' });
    if (row.version !== input.expectedVersion) throw new Abort<ConfirmIdentityOutcome>({ kind: 'request_conflict' });
    if (row.subjectKind === 'unidentified') throw new Abort<ConfirmIdentityOutcome>({ kind: 'subject_not_linked' });
    // Nenhuma escrita ainda nesta chamada: Abort é seguro. `verified` é terminal para este fluxo — nem
    // reenviar `manual` nem errar um `email_code` novo pode voltar atrás.
    if (row.identityStatus === 'verified') throw new Abort<ConfirmIdentityOutcome>({ kind: 'ok', request: toCreatedRequest(row, new Date()) });

    if (input.method === 'manual') {
      const updated = await repo.setIdentityStatus(client, requestId, { identityStatus: 'verified', identityMethod: 'manual' });
      await repo.insertEvent(client, {
        requestId, kind: 'identity_verified', fromStatus: null, toStatus: null, adminId: actor.adminId, actor: 'admin', note: input.note,
      });
      await insertAuditLog(client, {
        adminId: actor.adminId, action: 'privacy_request.identity_verified', targetType: 'privacy_request', targetId: requestId,
        // Nunca a NOTA no admin_audit_log (pode citar documento/fato de terceiro) — só o método.
        after: { method: 'manual' }, ipAddress: actor.ipAddress,
      });
      return { kind: 'ok', request: toCreatedRequest(updated, new Date()) };
    }

    if (row.subjectKind !== 'account' || !row.subjectAccountId) throw new Abort<ConfirmIdentityOutcome>({ kind: 'type_not_applicable' });
    if (!config) throw new Abort<ConfirmIdentityOutcome>({ kind: 'unavailable' });

    const codeHash = hashEmailCode(config.pepper, 'privacy_request', row.subjectAccountId, input.code);
    const consumed = await consumeEmailCode(client, row.subjectAccountId, 'privacy_request', codeHash);

    if (consumed.outcome === 'no_code') throw new Abort<ConfirmIdentityOutcome>({ kind: 'code_expired' }); // nada escrito: Abort é seguro
    if (consumed.outcome === 'invalid') return { kind: 'invalid_code', attemptsLeft: consumed.attemptsLeft }; // precisa COMMITAR a tentativa (+1)
    if (consumed.outcome === 'expired') return { kind: 'code_expired' }; // precisa COMMITAR o fechamento do código

    if (consumed.outcome === 'locked') {
      await repo.setIdentityStatus(client, requestId, { identityStatus: 'failed', identityMethod: 'email_code' });
      await repo.insertEvent(client, {
        // A trilha é LIDA POR GENTE: prosa em português, nunca o código da causa. O token legível por
        // máquina já fica no `admin_audit_log` (`after.reason = 'locked'`), que é onde ele serve.
        requestId, kind: 'identity_failed', fromStatus: null, toStatus: null, adminId: actor.adminId, actor: 'admin',
        note: 'Verificação por código bloqueada após tentativas erradas demais.',
      });
      await insertAuditLog(client, {
        adminId: actor.adminId, action: 'privacy_request.identity_failed', targetType: 'privacy_request', targetId: requestId,
        after: { method: 'email_code', reason: 'locked' }, ipAddress: actor.ipAddress,
      });
      return { kind: 'code_locked' };
    }

    // consumed.outcome === 'ok'
    const updated = await repo.setIdentityStatus(client, requestId, { identityStatus: 'verified', identityMethod: 'email_code' });
    await repo.insertEvent(client, {
      requestId, kind: 'identity_verified', fromStatus: null, toStatus: null, adminId: actor.adminId, actor: 'admin', note: null,
    });
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'privacy_request.identity_verified', targetType: 'privacy_request', targetId: requestId,
      after: { method: 'email_code' }, ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', request: toCreatedRequest(updated, new Date()) };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Registro automático da exclusão pelo APP (LG10, §B1/§B8) — chamado por `identity-service.ts#deleteAccount`,
// NA MESMA transação de `delete_account()` (mesmo padrão "*WithClient" de `blockPassengerWithClient`/
// `suspendWithClient`, compor sem abrir uma segunda transação — `feedback_compor_mesma_transacao_refatora_para_withclient`).
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Nunca lança `Abort` (não há "recusa" aqui: quem chama já confirmou que `delete_account()` devolveu `'ok'`)
 * — qualquer erro sobe de verdade e ROLLBACK desfaz TUDO, inclusive a anonimização já feita nesta mesma
 * transação (prova LG10: "falha forçada depois do INSERT desfaz tudo"). `requesterEmail` é o e-mail REAL,
 * capturado pelo chamador ANTES de `delete_account()` rodar (depois dela a coluna já virou o anonimizado).
 */
export async function recordSelfServiceDeletionWithClient(client: PoolClient, accountId: string, requesterEmail: string): Promise<void> {
  const deadline = await repo.findDeadline(client, 'deletion');
  if (!deadline) throw new Error(`privacy_request_deadlines sem linha para o tipo "deletion"`);
  const now = (await client.query<{ now: Date }>(`SELECT now() AS now`)).rows[0]!.now;
  const year = now.getUTCFullYear();
  const protocol = await repo.nextProtocol(client, year);
  const row = await repo.insertSelfServiceDeletionRequest(client, {
    protocol, subjectAccountId: accountId, requesterEmail, deadlineDaysApplied: deadline.days,
  });
  await repo.insertEvent(client, {
    requestId: row.id, kind: 'deletion_executed', fromStatus: null, toStatus: null, adminId: null, actor: 'system',
    note: 'Conta excluída pelo titular, diretamente no aplicativo.',
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Corrigir nome/telefone (POST /privacy/requests/:id/fulfil/correction) — fase L3 (§B2/§B7, LG6)
// ---------------------------------------------------------------------------------------------------------------------

export type CorrectionField = 'fullName' | 'phone';

export type CorrectSubjectOutcome =
  | { readonly kind: 'ok'; readonly fields: readonly CorrectionField[] }
  | { readonly kind: 'not_found' | 'request_closed' | 'subject_not_linked' | 'identity_not_verified' | 'type_not_applicable' };

/**
 * LG1: sem identidade VERIFICADA, nada executa — 409 `identity_not_verified` (esta é a primeira rota de
 * execução da fila; L0/L1 nunca chegavam a checar isto). Escopo desta fatia (§B7, catálogo de erros:
 * "`type_not_applicable` (ex.: correção de candidatura)"): só sujeito `account` tem `fullName`/`phone`
 * corrigíveis pelo painel — `driver_application` (candidatura) e `waitlist` (inscrição) ficam de fora
 * (a segunda nem tem essas colunas). Papel `dono` é checado na ROTA (`requireAdminRole('dono')`), não aqui
 * — mesmo padrão de `manual` em `confirmIdentity`, mas desta vez a checagem é a ÚNICA porta de entrada, não
 * um caminho dentro de vários.
 *
 * Sem `expectedVersion`: esta operação nunca muda `privacy_requests` (nem `version`) — ela só lê o pedido
 * para confirmar identidade/vínculo e escreve na CONTA. Mesmo precedente de `sendIdentityCode` (também sem
 * `expectedVersion`). A concorrência real é da CONTA, protegida pelo `FOR UPDATE` de `lockAccountContactById`
 * na MESMA transação.
 *
 * Idempotência por ESTADO (mesma receita de `passenger-moderation-service.ts#blockPassenger`: "estado
 * natural, sem comparação de corpo pela chave"): se os valores pedidos já são os valores atuais da conta
 * (reenvio, ou corpo que não muda nada), nenhuma escrita nova acontece — nem evento, nem auditoria — e a
 * resposta volta com `fields: []`. O `Idempotency-Key` (exigido na ROTA, §B7 "obrigatório em toda
 * `fulfil/*`") garante a intenção do cliente; a garantia real contra duplicar o EFEITO é este estado.
 */
export async function correctSubject(pool: Pool, requestId: string, input: CorrectionInput, actor: AdminActor): Promise<CorrectSubjectOutcome> {
  return attempt<CorrectSubjectOutcome>(pool, async (client) => {
    const row = await repo.lockRequestById(client, requestId);
    if (!row) throw new Abort<CorrectSubjectOutcome>({ kind: 'not_found' });
    if (TERMINAL_STATUSES.includes(row.status)) throw new Abort<CorrectSubjectOutcome>({ kind: 'request_closed' });
    if (row.subjectKind === 'unidentified') throw new Abort<CorrectSubjectOutcome>({ kind: 'subject_not_linked' });
    if (row.identityStatus !== 'verified') throw new Abort<CorrectSubjectOutcome>({ kind: 'identity_not_verified' });
    if (row.subjectKind !== 'account' || !row.subjectAccountId) throw new Abort<CorrectSubjectOutcome>({ kind: 'type_not_applicable' });

    // FK `ON DELETE SET NULL` (0050) garante que, se a conta existisse e fosse apagada, `subjectAccountId`
    // já teria voltado a NULL (pego pelo `if` acima) — accounts nunca sofre DELETE de verdade neste projeto
    // (exclusão é anonimização, 0048), então este `!account` é defensivo, não um caminho esperado: um erro
    // aqui sobe como 503 (`internalFailure` da rota), não um código de negócio inventado para algo impossível.
    const account = await repo.lockAccountContactById(client, row.subjectAccountId);
    if (!account) throw new Error(`privacy_requests: subject_account_id ${row.subjectAccountId} não existe em accounts`);

    const nextFullName = input.fullName !== undefined ? input.fullName : account.fullName;
    const nextPhone = input.phone !== undefined ? input.phone : account.phone;
    const fields: CorrectionField[] = [];
    if (nextFullName !== account.fullName) fields.push('fullName');
    if (nextPhone !== account.phone) fields.push('phone');

    if (fields.length === 0) return { kind: 'ok', fields: [] };

    await repo.updateAccountContact(client, account.id, { fullName: nextFullName, phone: nextPhone });

    // A trilha é LIDA POR GENTE (§B4): prosa em português, com o valor antigo E o novo — nunca no
    // `admin_audit_log` (que não apaga nada, LG6); esta nota É escrubável (0050, L5).
    const notes: string[] = [];
    if (fields.includes('fullName')) notes.push(`Nome alterado de "${account.fullName}" para "${nextFullName}".`);
    if (fields.includes('phone')) {
      const from = account.phone ?? '(sem telefone)';
      const to = nextPhone ?? '(sem telefone)';
      notes.push(`Telefone alterado de "${from}" para "${to}".`);
    }
    await repo.insertEvent(client, {
      requestId, kind: 'corrected', fromStatus: null, toStatus: null, adminId: actor.adminId, actor: 'admin',
      note: notes.join(' '),
    });
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'privacy_request.corrected', targetType: 'privacy_request', targetId: requestId,
      // LG6: nunca o valor antigo nem o novo aqui — só os NOMES dos campos alterados.
      after: { fields }, ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', fields };
  });
}
