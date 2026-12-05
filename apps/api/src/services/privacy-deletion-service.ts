/**
 * Fase L4 da fila LGPD (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B2/§B6/§B7, LG1-LG3): executa a
 * eliminação do sujeito VINCULADO ao pedido, pelo painel.
 *
 *   fulfilDeletion — POST /v1/admin/privacy/requests/:id/fulfil/deletion (papel `dono`, step-up SEMPRE,
 *   `Idempotency-Key` obrigatória). Atende os três tipos de sujeito concreto:
 *     - `account`: a MESMA `delete_account()` que o app usa (LG2: 409 `active_trip` se há corrida em voo,
 *       nos dois papéis — passageiro OU motorista);
 *     - `driver_application`: a lógica de `scripts/delete-driver-application.mjs` — DELETE, recusado com
 *       409 `driver_already_linked` se a candidatura já está vinculada a um motorista (`drivers.application_id`);
 *     - `waitlist`: a lógica de `scripts/delete-waitlist.mjs` — DELETE simples.
 *
 * LG1 (`identity_not_verified`) e `request_closed` são o MESMO portão de `correctSubject`/`fulfilExport`
 * (`privacy-request-service.ts`/`privacy-export-service.ts`) — nunca reimplementado.
 *
 * Esta rota NUNCA muda `privacy_requests.status`/`version` (mesmo precedente de `correctSubject`/
 * `fulfilExport`: "exportar/corrigir não é uma transição de ciclo de vida, é uma execução" — fechar o
 * pedido continua sendo `POST .../close`, fora desta fatia).
 *
 * Idempotência (LG3, "mesmo padrão que risk-case-service.ts já usa" — `replayOrConflict` do `resolveCase`):
 * mesma `Idempotency-Key` da execução anterior = replay (devolve o MESMO resultado, sem tocar em nada de
 * novo); qualquer OUTRA chave, uma vez que a exclusão já aconteceu = 409 `idempotency_key_reused` — a
 * exclusão é via de mão única, não há "conteúdo" de negócio que legitimamente mude entre duas chamadas
 * (diferente de `resolveCase`, que compara resolução/nota). Isso cobre duas abas clicando ao mesmo tempo:
 * a `Idempotency-Key` real de cada aba pode diferir, mas a replay-check roda DEPOIS do step-up e DENTRO da
 * transação que trava o pedido — a segunda aba só decide depois que a primeira já comitou.
 */
import type { Pool, PoolClient } from 'pg';
import { TERMINAL_STATUSES } from '../domain/privacy-request.js';
import type { AdminUser } from '../domain/admin.js';
import type { StepUpInput } from '../domain/step-up.js';
import { deleteAccountRow, type DeleteAccountOutcome } from '../repositories/identity-repository.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import * as deletionRepo from '../repositories/privacy-deletion-repository.js';
import * as repo from '../repositories/privacy-request-repository.js';
import { getDummyHash } from './identity-service.js';
import type { SettingsContext, StepUpFailure } from './admin-operations-settings-service.js';
import { verifyStepUp, type StepUpOutcome } from './admin-two-factor-service.js';
import type { AdminActor } from './privacy-request-service.js';

export type { SettingsContext, StepUpFailure };

function runStepUp(pool: Pool, admin: AdminUser, stepUp: StepUpInput, context: SettingsContext): Promise<StepUpOutcome> {
  if (!context.twoFactor) return Promise.resolve({ kind: 'two_factor_unavailable' });
  return verifyStepUp(pool, admin, stepUp, { ipAddress: context.ipAddress }, context.twoFactor, 'privacy_request.deletion_executed');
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

export type FulfilDeletionOutcome =
  | { readonly kind: 'ok'; readonly outcome: deletionRepo.DeletionOutcome }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'not_found' | 'request_closed' | 'subject_not_linked' | 'identity_not_verified' | 'active_trip' | 'driver_already_linked' | 'idempotency_key_reused' | 'request_conflict' | 'unavailable' };

interface Prepared {
  readonly requestId: string;
  readonly subjectKind: 'account' | 'driver_application' | 'waitlist';
  readonly subjectId: string;
}

/**
 * Mesmo molde de `resolveCase#replayOrConflict`: chave igual = replay (devolve o resultado de quando
 * executou de fato); chave diferente = `idempotency_key_reused`. `null` = nunca executou, segue o fluxo normal.
 */
function replayOrConflict(last: deletionRepo.LastDeletionAudit, idempotencyKey: string): FulfilDeletionOutcome {
  if (last.idempotencyKey === idempotencyKey) return { kind: 'ok', outcome: last.outcome };
  return { kind: 'idempotency_key_reused' };
}

/**
 * Ordem: 404 → `request_closed` (ciclo já terminou) → `subject_not_linked` (`unidentified`) →
 * `identity_not_verified` (LG1) → step-up (fora da transação de dado, mesma ordem de `fulfilExport`) →
 * replay/conflito pela `Idempotency-Key` → eliminação (por tipo de sujeito, com os erros próprios de cada
 * um) → grava as DUAS trilhas, comita.
 */
export async function fulfilDeletion(
  pool: Pool,
  requestId: string,
  input: { readonly stepUp: StepUpInput },
  actor: AdminActor,
  admin: AdminUser,
  idempotencyKey: string,
  context: SettingsContext,
  bcryptCost: number,
): Promise<FulfilDeletionOutcome> {
  const prepared = await attempt<Prepared | FulfilDeletionOutcome>(pool, async (client) => {
    const row = await repo.lockRequestById(client, requestId);
    if (!row) throw new Abort({ kind: 'not_found' as const });
    if (TERMINAL_STATUSES.includes(row.status)) throw new Abort({ kind: 'request_closed' as const });
    if (row.subjectKind === 'unidentified') throw new Abort({ kind: 'subject_not_linked' as const });
    if (row.identityStatus !== 'verified') throw new Abort({ kind: 'identity_not_verified' as const });
    return { requestId, subjectKind: row.subjectKind as Prepared['subjectKind'], subjectId: (row.subjectAccountId ?? row.subjectApplicationId ?? row.subjectWaitlistId)! };
  });
  if (!('subjectKind' in prepared)) return prepared;

  const gate = await runStepUp(pool, admin, input.stepUp, context);
  if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };

  return attempt<FulfilDeletionOutcome>(pool, async (client) => {
    // O step-up acima roda FORA de transação, e a primeira soltou a trava da linha: entre uma e outra, outro
    // admin pode ter re-vinculado o pedido a OUTRO sujeito (`linkSubject`, que devolve a identidade a
    // `pending`) ou encerrado o pedido. Sem reconferir, esta execução apagaria o sujeito ANTIGO com a
    // identidade de ninguém. Retravar aqui também serializa duas abas: a segunda só lê a auditoria depois que
    // a primeira comitou, que é o que faz a garantia de execução única (LG3) valer de verdade.
    const current = await repo.lockRequestById(client, requestId);
    if (!current) throw new Abort({ kind: 'not_found' as const });
    if (TERMINAL_STATUSES.includes(current.status)) throw new Abort({ kind: 'request_closed' as const });
    if (current.identityStatus !== 'verified') throw new Abort({ kind: 'identity_not_verified' as const });
    const currentSubjectId = current.subjectAccountId ?? current.subjectApplicationId ?? current.subjectWaitlistId;
    if (current.subjectKind !== prepared.subjectKind || currentSubjectId !== prepared.subjectId) {
      throw new Abort({ kind: 'request_conflict' as const });
    }

    const last = await deletionRepo.lastDeletionAudit(client, requestId);
    if (last) throw new Abort(replayOrConflict(last, idempotencyKey));

    let outcome: deletionRepo.DeletionOutcome;
    if (prepared.subjectKind === 'account') {
      const dummyHash = await getDummyHash(bcryptCost);
      const result: DeleteAccountOutcome = await deleteAccountRow(client, prepared.subjectId, dummyHash);
      if (result === 'active_trip') throw new Abort({ kind: 'active_trip' as const });
      // 'ok' e 'already_deleted' são o MESMO sucesso (mesma regra de `identity-repository.ts#deleteAccountRow`);
      // 'not_found' é defensivo (a conta nunca é apagada de verdade) — segue como sucesso de todo jeito, só avisa.
      outcome = 'account_deleted';
    } else if (prepared.subjectKind === 'driver_application') {
      const linked = await deletionRepo.isDriverApplicationLinkedToDriver(client, prepared.subjectId);
      if (linked) throw new Abort({ kind: 'driver_already_linked' as const });
      await deletionRepo.deleteDriverApplication(client, prepared.subjectId);
      outcome = 'application_deleted';
    } else {
      await deletionRepo.deleteWaitlistSignup(client, prepared.subjectId);
      outcome = 'waitlist_deleted';
    }

    await repo.insertEvent(client, {
      requestId, kind: 'deletion_executed', fromStatus: null, toStatus: null, adminId: actor.adminId, actor: 'admin',
      note: 'Dado do titular eliminado a pedido, pelo painel.',
    });
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'privacy_request.deletion_executed', targetType: 'privacy_request', targetId: requestId,
      after: { outcome, idempotencyKey }, ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', outcome };
  });
}
