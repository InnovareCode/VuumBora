/**
 * Avança uma corrida já `driver_assigned` até `completed` por SQL direto (credencial DONA), mesma técnica de
 * `completedTripBetween()` em `apps/api/test/dispatch-flow.test.ts`. Fora do escopo do C8 (o arnês testa
 * ATRIBUIÇÃO, não o ciclo de embarque/PIN — aquele é C4, já tem suíte própria); isto existe só para LIBERAR
 * o motorista (I3) e o passageiro (I4) depressa, para a carga conseguir girar várias rodadas.
 *
 * Cada passo tem `WHERE status = <esperado>`: se outra coisa mudou a corrida nesse intervalo (uma corrida
 * de uma das rodadas adversárias, por exemplo), a função para e devolve `false` em vez de atropelar — nunca
 * escreve um status que não leu como atual.
 *
 * **Grava `trip_events` em cada passo** (mesmo sem passar pela rota real): a auditoria A3 reconstrói as
 * janelas de corrida ATIVA de cada motorista a partir de `trip_events` (`LEAD(created_at)` até o PRÓXIMO
 * evento da corrida) — sem nenhum evento depois do `driver_assigned`, a janela fica "aberta para sempre" e
 * A3 acusaria sobreposição FALSA na próxima corrida do mesmo motorista. Medido no smoke test desta mesma
 * ferramenta: 1 violação de A3 que não existia de verdade, até esta função parar de ser muda.
 */
import type { Pool, PoolClient } from 'pg';
import { insertTripEvent } from '../../../apps/api/src/trips/repository.js';

const STEPS: ReadonlyArray<readonly [string, string]> = [
  ['driver_assigned', 'driver_en_route'],
  ['driver_en_route', 'driver_arrived'],
  ['driver_arrived', 'in_progress'],
];

export async function advanceAssignedTripToCompleted(owner: Pool, tripId: string, driverId: string): Promise<boolean> {
  const client = owner as unknown as PoolClient; // owner.query tem a mesma forma; isto nunca é a transação real, só o INSERT de auditoria.
  for (const [from, to] of STEPS) {
    const r = await owner.query(`UPDATE trips SET status = $3 WHERE id = $1 AND status = $2`, [tripId, from, to]);
    if ((r.rowCount ?? 0) === 0) return false;
    await insertTripEvent(client, { tripId, fromStatus: from as never, toStatus: to as never, actorType: 'driver', actorId: driverId });
  }
  const r = await owner.query(
    `UPDATE trips SET status = 'completed', completed_at = now(), final_price_cents = 1500 WHERE id = $1 AND status = 'in_progress'`,
    [tripId],
  );
  if ((r.rowCount ?? 0) === 0) return false;
  await insertTripEvent(client, { tripId, fromStatus: 'in_progress' as never, toStatus: 'completed' as never, actorType: 'driver', actorId: driverId });
  return true;
}
