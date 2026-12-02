/**
 * PROVA POR MUTAÇÃO (obrigatória, `docs/plano-m5.md` §11/§12 C8): derruba os índices I2 (`trip_offers`,
 * no máximo uma oferta PENDENTE por motorista) e I3 (`trips`, no máximo uma corrida ATIVA por motorista) e
 * confere que o arnês ACHA a dupla atribuição que isso abre. Cirúrgico de propósito — chama `insertOffer`
 * e `acceptOffer` diretamente com os IDs que escolhe, em vez de depender do `dispatch-job` escolher o MESMO
 * motorista por coincidência de posição — assim a prova não depende de timing nem de nenhum outro robô
 * estar online.
 *
 * Nunca toca código-fonte (TypeScript): a mutação é só `DROP INDEX` / `CREATE INDEX` (DDL reversível), a
 * mesma definição exata da migração `0027_create_trip_core.sql`.
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { insertOffer } from '../../../apps/api/src/dispatch/repository.js';
import { acceptOffer } from '../../../apps/api/src/dispatch/offer-service.js';
import { requestTrip } from '../../../apps/api/src/trips/passenger-service.js';
import { createReviewer, driverWithVehicle, insertAccount, insertFareQuote } from './fixtures.js';
import { auditA1, auditA3 } from './audit.js';
import { quietLog } from './db.js';

const I2_INDEX = 'trip_offers_one_pending_per_driver';
const I3_INDEX = 'trips_one_active_per_driver';

async function dropGuards(owner: Pool): Promise<void> {
  await owner.query(`DROP INDEX IF EXISTS ${I2_INDEX}`);
  await owner.query(`DROP INDEX IF EXISTS ${I3_INDEX}`);
}

/** Mesma definição exata da migração 0027 — restaura, não "um índice parecido". */
async function restoreGuards(owner: Pool): Promise<void> {
  await owner.query(`CREATE UNIQUE INDEX IF NOT EXISTS ${I3_INDEX} ON trips (driver_id)
    WHERE status IN ('driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress')`);
  await owner.query(`CREATE UNIQUE INDEX IF NOT EXISTS ${I2_INDEX} ON trip_offers (driver_id) WHERE status = 'pending'`);
}

async function withTx<T>(pool: Pool, fn: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function makeSearchingTrip(api: Pool, owner: Pool, label: string): Promise<{ passengerId: string; tripId: string }> {
  const passengerId = await insertAccount(owner, 'passenger', `mut-${label}`);
  const quoteId = await insertFareQuote(owner, passengerId);
  const outcome = await requestTrip({ pool: api, log: quietLog, allowUnbilledTrips: true }, passengerId, { quoteId, paymentMethodId: 'test' }, randomUUID());
  if (outcome.kind !== 'ok') throw new Error(`carga-m5/mutation: requestTrip falhou inesperadamente (${outcome.kind})`);
  return { passengerId, tripId: outcome.tripId };
}

/**
 * Cancela a corrida E resolve qualquer oferta PENDENTE dela (`trip_offers`, SQL direto) — cancelar a
 * corrida, sozinho, não muda o status da oferta (gap conhecido e documentado de `cancelPassengerTrip`,
 * fora do escopo desta prova). Sem isto, a oferta ficava "pending" para sempre e o PRÓXIMO passo da prova
 * (que depende do motorista estar livre de ofertas pendentes) falhava por um motivo que não é o que a
 * prova quer medir.
 */
async function cancelViaSql(owner: Pool, tripId: string): Promise<void> {
  await owner.query(
    `UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'admin', cancellation_reason = 'other' WHERE id = $1`,
    [tripId],
  );
  await owner.query(`UPDATE trip_offers SET status = 'expired' WHERE trip_id = $1 AND status = 'pending'`, [tripId]);
}

export interface MutationProofResult {
  readonly mutantFoundDuplicate: boolean;
  readonly violationsWithMutation: number;
  readonly guardRestored: boolean;
  readonly violationsAfterRestore: number;
  readonly log: string[];
}

/**
 * 1) Guarda intacta: confirma a linha de base (I2 recusa a segunda oferta pendente).
 * 2) Derruba I2/I3; força a dupla atribuição; audita; TEM de achar violação (senão: `throw`, a fatia é
 *    REPROVADA, não entregue com ressalva).
 * 3) Restaura; repete com corridas NOVAS; confirma que volta a recusar (0 violações).
 */
export async function runMutationProof(api: Pool, owner: Pool): Promise<MutationProofResult> {
  const log: string[] = [];
  const push = (line: string): void => {
    log.push(line);
    console.log(`[carga-m5/mutation] ${line}`);
  };
  const reviewerId = await createReviewer(owner);
  const driver = await driverWithVehicle(owner, reviewerId, 'mutante');

  // 1) Linha de base, guarda intacta.
  const baseline1 = await makeSearchingTrip(api, owner, 'baseline-1');
  const baseline2 = await makeSearchingTrip(api, owner, 'baseline-2');
  const baselineOffer1 = await withTx(api, (c) => insertOffer(c, { tripId: baseline1.tripId, driverId: driver.driverId, isFavorite: false, ttlSeconds: 60 }));
  if (baselineOffer1.kind !== 'ok') throw new Error('carga-m5/mutation: 1ª oferta da linha de base deveria ser aceita pelo índice');
  const baselineOffer2 = await withTx(api, (c) => insertOffer(c, { tripId: baseline2.tripId, driverId: driver.driverId, isFavorite: false, ttlSeconds: 60 }));
  if (baselineOffer2.kind !== 'conflict') {
    throw new Error('carga-m5/mutation: ANTES de qualquer mutação, I2 deveria recusar a 2ª oferta pendente ao mesmo motorista — fixture inválida, abortando a prova.');
  }
  push('linha de base (guarda intacta): I2 recusou a 2ª oferta pendente, como esperado.');
  await cancelViaSql(owner, baseline1.tripId);
  await cancelViaSql(owner, baseline2.tripId);

  // 2) Mutação: derruba I2 e I3.
  await dropGuards(owner);
  push(`mutação aplicada: DROP INDEX ${I2_INDEX}, ${I3_INDEX}.`);

  const t1 = await makeSearchingTrip(api, owner, 'mutante-1');
  const t2 = await makeSearchingTrip(api, owner, 'mutante-2');
  const offer1 = await withTx(api, (c) => insertOffer(c, { tripId: t1.tripId, driverId: driver.driverId, isFavorite: false, ttlSeconds: 60 }));
  const offer2 = await withTx(api, (c) => insertOffer(c, { tripId: t2.tripId, driverId: driver.driverId, isFavorite: false, ttlSeconds: 60 }));
  if (offer1.kind !== 'ok' || offer2.kind !== 'ok') {
    throw new Error('carga-m5/mutation: com I2 derrubado, as DUAS ofertas pendentes para o mesmo motorista deveriam ter sido inseridas.');
  }
  const deps = { pool: api, log: quietLog };
  const accept1 = await acceptOffer(deps, driver.driverId, offer1.offer.id, randomUUID());
  const accept2 = await acceptOffer(deps, driver.driverId, offer2.offer.id, randomUUID());
  push(`aceite 1: ${accept1.kind}; aceite 2: ${accept2.kind}.`);
  if (accept1.kind !== 'ok' || accept2.kind !== 'ok') {
    throw new Error('carga-m5/mutation: com I3 derrubado, os DOIS aceites deveriam ter vencido (dupla atribuição) — a mutação não abriu a falha esperada.');
  }

  const mutatedTripIds = [t1.tripId, t2.tripId];
  const a1 = await auditA1(api, { tripIds: mutatedTripIds });
  const a3 = await auditA3(api, { tripIds: mutatedTripIds });
  const violationsWithMutation = a1.violations.length + a3.violations.length;
  const mutantFoundDuplicate = violationsWithMutation > 0;
  push(`auditoria com a mutação aplicada: A1=${a1.violations.length} violação(ões), A3=${a3.violations.length} violação(ões).`);

  await cancelViaSql(owner, t1.tripId);
  await cancelViaSql(owner, t2.tripId);

  if (!mutantFoundDuplicate) {
    throw new Error('carga-m5/mutation: a mutação (derrubar I2/I3) deveria ter produzido dupla atribuição detectável pela auditoria, e NÃO produziu — o arnês não prova nada. REPROVAR a fatia.');
  }

  // 3) Restaura e confirma que volta a 0 com o MESMO driver, corridas NOVAS.
  await restoreGuards(owner);
  push('mutação desfeita: índices recriados com a definição exata da migração 0027.');

  const t3 = await makeSearchingTrip(api, owner, 'restaurado-1');
  const t4 = await makeSearchingTrip(api, owner, 'restaurado-2');
  const offer3 = await withTx(api, (c) => insertOffer(c, { tripId: t3.tripId, driverId: driver.driverId, isFavorite: false, ttlSeconds: 60 }));
  const offer4 = await withTx(api, (c) => insertOffer(c, { tripId: t4.tripId, driverId: driver.driverId, isFavorite: false, ttlSeconds: 60 }));
  const guardRestored = offer3.kind === 'ok' && offer4.kind === 'conflict';
  push(`pós-restauração: 1ª oferta = ${offer3.kind}, 2ª oferta (mesmo motorista, ainda ocupado) = ${offer4.kind}.`);

  if (offer3.kind === 'ok') {
    await acceptOffer(deps, driver.driverId, offer3.offer.id, randomUUID());
  }
  const a3AfterRestore = await auditA3(api, { tripIds: [t3.tripId, t4.tripId] });
  const violationsAfterRestore = a3AfterRestore.violations.length;
  push(`auditoria após restaurar: A3=${violationsAfterRestore} violação(ões) — meta 0.`);

  await cancelViaSql(owner, t3.tripId);
  await cancelViaSql(owner, t4.tripId);

  if (!guardRestored || violationsAfterRestore !== 0) {
    throw new Error('carga-m5/mutation: depois de restaurar os índices, a guarda deveria voltar a recusar a 2ª oferta e a auditoria deveria voltar a 0 — não voltou. REPROVAR a fatia.');
  }

  return { mutantFoundDuplicate, violationsWithMutation, guardRestored, violationsAfterRestore, log };
}
