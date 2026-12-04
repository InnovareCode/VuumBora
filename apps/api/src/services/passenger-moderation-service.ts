/**
 * Bloqueio e desbloqueio de CONTA DE PASSAGEIRO pelo painel — A-BLOQ (`docs/itens-abertos.md` bloco 8;
 * `docs/paridade-uber-99.md` linha "Bloquear passageiro"). Espelha `services/document-review-service.ts`
 * (`suspend`/`reinstate`, D5) — mesmo padrão de transação, mesma simplicidade de idempotência (estado
 * natural, sem comparação de corpo pela chave) — trocando `drivers.status` por `accounts.status`
 * (0010 já reservava `'blocked'`; só faltava quem grava).
 *
 * Decisões de produto (DECLARADAS aqui, não implícitas — mesmo molde do cabeçalho de
 * `admin-driver-category-service.ts`, PG-03/CD-02):
 *
 *  - Quem bloqueia/desbloqueia: papel `dono`/`operacao` — mesma matriz de `trips/admin-route.ts` (operação
 *     sobre CONTA e sobre CORRIDA são a mesma função no painel). NÃO é `revisor_documentos`: bloquear
 *     passageiro não tem nada a ver com revisão de documento de motorista.
 *  - SEM step-up: é decisão de CASO (um passageiro, um motivo), não mutação de CONFIGURAÇÃO — o único
 *     gênero que exige reautenticação neste projeto (SMTP, despacho, categorias globais, geografia,
 *     armazenamento, pagamento). Mesma régua que `admin-driver-category-service.ts` já registrou.
 *  - Reversível: sempre (`unblockPassenger`), sem pendência equivalente ao `approvalBlockers` do motorista
 *     (passageiro não tem documento a vencer; não existe "desbloqueio bloqueado").
 *  - **Corrida EM ANDAMENTO no momento do bloqueio (a decisão que mais importa, por isso não fica
 *     implícita): bloquear cancela, na MESMA transação, a corrida não terminal do passageiro — em
 *     QUALQUER fase, não só `in_progress`.** Reaproveita a MESMA régua administrativa do N18
 *     (`cancelTrip(status, 'admin')` de `@vuumbora/domain`, a mesma que `trips/admin-service.ts#adminCancelTrip`
 *     usa) em vez de inventar uma segunda. Um passageiro bloqueado (em geral por abuso/fraude/segurança)
 *     não pode continuar com uma corrida em curso só porque a suspensão da CONTA não suspende a CORRIDA
 *     por si só — `fare_quotes_guard` (0026) já impede COTAÇÃO nova para conta não-ativa, mas a corrida que
 *     já existe teria de ser cancelada à parte se eu não fizesse isso aqui. A cobrança desse cancelamento
 *     (dinheiro já em jogo com o motorista a caminho) é decisão do M6 — mesmo adiamento que o comentário do
 *     N18 já registra para o cancelamento administrativo comum.
 *  - O bloqueio também revoga TODAS as sessões (`refresh_token_families`, motivo `account_inactive`,
 *     reservado desde a 0022): sem isto, um aparelho já logado continuaria USANDO o app até o próximo
 *     refresh falhar sozinho (o `status <> 'active'` já é exigido na query de refresh — isto só faz o
 *     corte ser IMEDIATO e visível na linha, não um efeito colateral silencioso de outra query).
 *  - Esta porta NUNCA opera sobre conta de MOTORISTA (`lockPassengerAccount` filtra por
 *     `account_type = 'passenger'`): bloquear motorista continua sendo `drivers.status = 'suspended'`
 *     (D5) — duas contas, dois caminhos, sem um driblar o outro.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { cancelTrip as decideCancelTrip } from '@vuumbora/domain';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import {
  blockPassengerAccount,
  isSamePassengerEmail,
  lockPassengerAccount,
  revokeSessionsForBlock,
  unblockPassengerAccount,
} from '../repositories/passenger-moderation-repository.js';
import { applyTripTransition, insertTripEvent, lockCurrentTripForPassenger } from '../trips/repository.js';

export interface ModerationActor {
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

/** Sai da transação sem gravar nada, levando o resultado (mesmo truque de `document-review-service.ts`). */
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

const iso = (date: Date) => date.toISOString();

/** Texto FIXO (não vem do admin): o cancelamento é EFEITO do bloqueio, não uma segunda decisão a documentar. */
const AUTO_CANCEL_REASON = 'Corrida cancelada automaticamente: passageiro bloqueado no painel.';

export type BlockOutcome =
  | { readonly kind: 'ok'; readonly block: { readonly passengerId: string; readonly status: 'blocked'; readonly blockedAt: string; readonly cancelledTripId?: string } }
  | { readonly kind: 'not_found' | 'own_registration' };

/** Já bloqueado: devolve o bloqueio ORIGINAL, sem gravar de novo (nem tentar cancelar corrida outra vez — já não há nenhuma não terminal). */
export async function blockPassenger(pool: Pool, passengerId: string, reason: string, actor: ModerationActor, idempotencyKey: string, log: FastifyBaseLogger): Promise<BlockOutcome> {
  return inTransaction(pool, (client) => blockPassengerWithClient(client, passengerId, reason, actor, idempotencyKey, log));
}

/**
 * O MESMO bloqueio, mas no `client` de uma transação que o CHAMADOR já abriu — para `risk-case-service.ts`
 * (A2, `docs/arquitetura-antifraude-e-fila-lgpd.md` §A6: "chama o mesmo blockPassenger da 0048 na MESMA
 * transação") conseguir resolver o caso e bloquear a conta atomicamente. `blockPassenger` acima é só este
 * corpo dentro da transação própria que a rota `/passengers/:id/block` já esperava. Nunca lança (early
 * exit é sempre um `return`, nunca um `throw`): os dois pontos de saída cedo (não encontrado, próprio
 * cadastro) acontecem ANTES de qualquer escrita, então terminar a transação do chamador neles é seguro.
 */
export async function blockPassengerWithClient(client: PoolClient, passengerId: string, reason: string, actor: ModerationActor, idempotencyKey: string, log: FastifyBaseLogger): Promise<BlockOutcome> {
  {
    const account = await lockPassengerAccount(client, passengerId);
    if (!account || account.status === 'deleted') return { kind: 'not_found' };
    if (account.status === 'blocked') {
      return { kind: 'ok', block: { passengerId, status: 'blocked', blockedAt: iso(account.blockedAt!) } };
    }
    if (await isSamePassengerEmail(client, actor.adminId, account.email)) return { kind: 'own_registration' };

    const blockedAt = await blockPassengerAccount(client, passengerId, actor.adminId, reason);
    await revokeSessionsForBlock(client, passengerId);
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'passenger.blocked', targetType: 'passenger', targetId: passengerId,
      before: { status: account.status }, after: { status: 'blocked', reasonLength: reason.length, idempotencyKey }, ipAddress: actor.ipAddress,
    });

    const activeTrip = await lockCurrentTripForPassenger(client, passengerId);
    if (!activeTrip) return { kind: 'ok', block: { passengerId, status: 'blocked', blockedAt: iso(blockedAt) } };

    const decision = decideCancelTrip(activeTrip.status, 'admin');
    if (!decision.ok) {
      // Não deveria acontecer (`CANCELLABLE_FROM.admin` cobre toda fase não terminal); se acontecer, o
      // bloqueio da CONTA já valeu (a trilha acima já comitaria) — só a corrida fica como estava, e o
      // log avisa em vez de quebrar o bloqueio por uma corrida que o grafo não soube cancelar.
      log.error({ event: 'passenger_block_trip_cancel_skipped', tripId: activeTrip.id, status: activeTrip.status });
      return { kind: 'ok', block: { passengerId, status: 'blocked', blockedAt: iso(blockedAt) } };
    }
    const updated = await applyTripTransition(client, {
      tripId: activeTrip.id,
      from: [activeTrip.status],
      to: 'cancelled',
      set: { cancelled_at: new Date().toISOString(), cancelled_by: 'admin', cancellation_reason: AUTO_CANCEL_REASON },
    });
    if (!updated) return { kind: 'ok', block: { passengerId, status: 'blocked', blockedAt: iso(blockedAt) } };

    await insertTripEvent(client, {
      tripId: activeTrip.id, fromStatus: activeTrip.status, toStatus: 'cancelled', actorType: 'admin', actorId: actor.adminId,
      reason: AUTO_CANCEL_REASON, idempotencyKey: `passenger-block:${idempotencyKey}`,
    });
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'trip.cancelled_by_passenger_block', targetType: 'trip', targetId: activeTrip.id,
      before: { status: activeTrip.status }, after: { status: 'cancelled', passengerId, reason: AUTO_CANCEL_REASON }, ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', block: { passengerId, status: 'blocked', blockedAt: iso(blockedAt), cancelledTripId: activeTrip.id } };
  }
}

export type UnblockOutcome =
  | { readonly kind: 'ok'; readonly unblock: { readonly passengerId: string; readonly status: 'active'; readonly unblockedAt: string } }
  | { readonly kind: 'not_found' | 'own_registration' | 'passenger_not_blocked' };

/** Já desbloqueado (reativado com a reversão gravada): devolve a reversão original. */
export async function unblockPassenger(pool: Pool, passengerId: string, actor: ModerationActor, idempotencyKey: string): Promise<UnblockOutcome> {
  return attempt<UnblockOutcome>(pool, async (client) => {
    const account = await lockPassengerAccount(client, passengerId);
    if (!account || account.status === 'deleted') throw new Abort<UnblockOutcome>({ kind: 'not_found' });
    if (account.status === 'active' && account.unblockedAt) {
      return { kind: 'ok', unblock: { passengerId, status: 'active', unblockedAt: iso(account.unblockedAt) } };
    }
    if (account.status !== 'blocked') throw new Abort<UnblockOutcome>({ kind: 'passenger_not_blocked' });
    if (await isSamePassengerEmail(client, actor.adminId, account.email)) throw new Abort<UnblockOutcome>({ kind: 'own_registration' });

    const unblockedAt = await unblockPassengerAccount(client, passengerId, actor.adminId);
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'passenger.unblocked', targetType: 'passenger', targetId: passengerId,
      before: { status: 'blocked' }, after: { status: 'active', idempotencyKey }, ipAddress: actor.ipAddress,
    });
    return { kind: 'ok', unblock: { passengerId, status: 'active', unblockedAt: iso(unblockedAt) } };
  });
}
