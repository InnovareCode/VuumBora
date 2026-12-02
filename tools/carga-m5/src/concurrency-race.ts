/**
 * Alvo NOVO aberto pela correção da 0038 (`docs/sql/migrations/0038_jobs_allow_reschedule_while_running.sql`):
 * antes, o índice único da fila garantia que NUNCA existia mais de um trabalho `dispatch` pendente para a
 * mesma corrida — nem em voo, nem livre. Agora um trabalho em execução (`locked_at` preenchido) pode
 * coexistir, pela duração de UMA transação, com o seu próprio reagendamento (livre). Isto significa que,
 * em teoria, dois `claimAndRun` podiam processar DOIS trabalhos `dispatch` diferentes da MESMA corrida
 * quase ao mesmo tempo — algo que antes da 0038 o índice tornava impossível por construção.
 *
 * Em vez de tentar reconstruir a coreografia exata da fila (frágil, depende de timing), este módulo testa
 * a invariante que REALMENTE importa diretamente: chama `createDispatchJobHandler` DUAS (ou mais) vezes,
 * DE VERDADE EM PARALELO (`Promise.all`, conexões/transações SEPARADAS), para a MESMA corrida — exatamente
 * o que duas execuções concorrentes de `dispatch` fariam, venha essa concorrência de onde vier na fila. Se
 * a trava de linha em `trips` (`lockTripById`, FOR UPDATE) + a conferência `hasPendingOfferForTrip` DEPOIS
 * da trava não bastarem, uma corrida ganha duas ofertas pendentes ou dois motoristas atribuídos — e as
 * auditorias A1/A3/A4 (`audit.ts`), chamadas no final escopadas a estas corridas, têm de achar.
 */
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { createDispatchJobHandler } from '../../../apps/api/src/dispatch/dispatch-job.js';
import type { ClaimedJob } from '../../../apps/api/src/jobs/types.js';
import { setAvailabilityPersisted } from '../../../apps/api/src/dispatch/availability-service.js';
import { requestTrip } from '../../../apps/api/src/trips/passenger-service.js';
import { driverWithVehicle, insertAccount, insertFareQuote, scatteredPosition } from './fixtures.js';
import { quietLog } from './db.js';
import { auditA1, auditA3, auditA4 } from './audit.js';

const DEPS = { cityCode: 'natal', matrix: null }; // sem Mapbox: haversine sempre, determinístico.

function syntheticJob(tripId: string): ClaimedJob {
  return { id: randomUUID(), kind: 'dispatch', tripId, payload: {}, attempts: 0 };
}

async function runDispatchInOwnTransaction(pool: Pool, tripId: string): Promise<{ ok: boolean; error?: string }> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    await createDispatchJobHandler(DEPS)(syntheticJob(tripId), client);
    await client.query('COMMIT');
    return { ok: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    client.release();
  }
}

export interface RaceRepResult {
  readonly tripId: string;
  readonly concurrency: number;
  readonly driverCount: number;
  readonly results: readonly { ok: boolean; error?: string }[];
  readonly finalPendingOffers: number;
  readonly finalAcceptedOffers: number;
}

/**
 * Uma repetição: `driverCount` motoristas online (candidatos reais), 1 corrida `searching_driver`, e
 * `concurrency` execuções de `handleDispatchJob` disparadas ao MESMO TEMPO (`Promise.all`) para essa MESMA
 * corrida — a condição exata que a 0038 passou a permitir que chegasse a existir na fila.
 */
export async function runConcurrentDispatchRace(api: Pool, owner: Pool, reviewerId: string, concurrency: number, driverCount: number, label: string): Promise<RaceRepResult> {
  const drivers = [];
  for (let i = 0; i < driverCount; i++) {
    const d = await driverWithVehicle(owner, reviewerId, `race-${label}-${i}`);
    const pos = scatteredPosition(i);
    const outcome = await setAvailabilityPersisted(api, d.driverId, true, { latitude: pos.lat, longitude: pos.lng });
    if (outcome.kind !== 'ok') throw new Error(`carga-m5/race: motorista não ficou online (${outcome.kind})`);
    drivers.push(d);
  }

  const passengerId = await insertAccount(owner, 'passenger', `race-${label}`);
  const quoteId = await insertFareQuote(owner, passengerId);
  const outcome = await requestTrip({ pool: api, log: quietLog, allowUnbilledTrips: true }, passengerId, { quoteId, paymentMethodId: 'test' }, randomUUID());
  if (outcome.kind !== 'ok') throw new Error(`carga-m5/race: requestTrip falhou (${outcome.kind})`);
  const tripId = outcome.tripId;

  const results = await Promise.all(Array.from({ length: concurrency }, () => runDispatchInOwnTransaction(api, tripId)));

  const counts = await owner.query<{ status: string; n: string }>(`SELECT status, count(*) AS n FROM trip_offers WHERE trip_id = $1 GROUP BY status`, [tripId]);
  const pending = Number(counts.rows.find((r) => r.status === 'pending')?.n ?? 0);
  const accepted = Number(counts.rows.find((r) => r.status === 'accepted')?.n ?? 0);

  // Desliga os motoristas desta repetição (não precisam continuar candidatos nas próximas).
  for (const d of drivers) await setAvailabilityPersisted(api, d.driverId, false, null).catch(() => undefined);

  return { tripId, concurrency, driverCount, results, finalPendingOffers: pending, finalAcceptedOffers: accepted };
}

export interface RaceSuiteResult {
  readonly reps: readonly RaceRepResult[];
  readonly tripIds: readonly string[];
  readonly offerCountViolations: number;
  readonly auditViolations: number;
}

/**
 * A suíte inteira: várias repetições, com 0/1/2/5 motoristas candidatos e 2/3/5 execuções concorrentes de
 * `dispatch` por repetição — depois, A1/A3/A4 escopadas a TODAS as corridas desta suíte (nunca à rodada
 * principal, que já tem o próprio corte de tempo).
 */
export async function runConcurrencyRaceSuite(api: Pool, owner: Pool, reviewerId: string): Promise<RaceSuiteResult> {
  const plan: ReadonlyArray<{ concurrency: number; driverCount: number; reps: number }> = [
    { concurrency: 2, driverCount: 0, reps: 4 }, // os dois batem no "sem candidato" — o próprio ramo que a 0038 corrigiu.
    { concurrency: 2, driverCount: 1, reps: 6 }, // 1 só candidato: os dois disputam a MESMA oferta.
    { concurrency: 3, driverCount: 1, reps: 4 }, // 3 vias, 1 candidato: pressão maior na mesma trava.
    { concurrency: 2, driverCount: 5, reps: 4 }, // vários candidatos: podem escolher motoristas DIFERENTES.
    { concurrency: 5, driverCount: 5, reps: 2 }, // 5 vias, 5 candidatos: o caso mais hostil.
  ];

  const reps: RaceRepResult[] = [];
  let label = 0;
  for (const { concurrency, driverCount, reps: repCount } of plan) {
    for (let i = 0; i < repCount; i++) {
      label += 1;
      reps.push(await runConcurrentDispatchRace(api, owner, reviewerId, concurrency, driverCount, `${label}`));
    }
  }

  const tripIds = reps.map((r) => r.tripId);
  // Nunca mais de 1 oferta PENDENTE ou ACEITA ao mesmo tempo para a MESMA corrida — I1 garante isto no
  // banco; isto é a checagem de sanidade mais direta, antes mesmo de rodar A1/A3/A4.
  const offerCountViolations = reps.filter((r) => r.finalPendingOffers > 1 || r.finalAcceptedOffers > 1).length;

  const [a1, a3, a4] = await Promise.all([auditA1(api, { tripIds }), auditA3(api, { tripIds }), auditA4(api, { tripIds })]);
  const auditViolations = a1.violations.length + a3.violations.length + a4.violations.length;

  return { reps, tripIds, offerCountViolations, auditViolations };
}
