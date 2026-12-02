#!/usr/bin/env node
/**
 * Arnês de carga M5 — C8 (`docs/plano-m5.md` §11/§12). Versão SEM homologação: 200 pedidos, Postgres real
 * LOCAL. `node --import tsx tools/carga-m5/src/run.ts` a partir da raiz do repo, com `DATABASE_URL`
 * (ou `CARGA_M5_DATABASE_URL`) apontando para um Postgres de teste terminado em `_test`.
 *
 * Flags: --drivers N (padrão 50) --passengers N (padrão 20) --total N (padrão 200) --workers N (padrão 6)
 *        --skip-mutation (pula a prova por mutação — só para iteração rápida; NUNCA para o veredito oficial)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, OWNER_DATABASE_URL, owner, quietLog, shutdownPools } from './db.js';
import { createReviewer, driverWithVehicle, insertAccount, scatteredPosition } from './fixtures.js';
import { prepararBanco } from '../../../apps/api/src/migrate.js';
import { startLoadWorker } from './worker.js';
import { startDriverBot } from './driver-bot.js';
import { createRequestBudget, startPassengerBot } from './passenger-bot.js';
import { runAllAudits } from './audit.js';
import { runMutationProof } from './mutation.js';
import { runConcurrencyRaceSuite } from './concurrency-race.js';
import { newStats } from './stats.js';
import { renderReport, writeReport } from './report.js';

interface Args {
  drivers: number;
  passengers: number;
  total: number;
  workers: number;
  skipMutation: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const get = (flag: string, fallback: number): number => {
    const i = argv.indexOf(flag);
    return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : fallback;
  };
  return {
    drivers: get('--drivers', 50),
    passengers: get('--passengers', 20),
    total: get('--total', 200),
    workers: get('--workers', 6),
    skipMutation: argv.includes('--skip-mutation'),
  };
}

/** Lotes pequenos: o pool `owner` tem `max: 10` — paralelismo irrestrito aqui só faria todo mundo esperar o mesmo teto. */
async function inBatches<T, R>(items: readonly T[], batchSize: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    out.push(...(await Promise.all(batch.map((item, j) => fn(item, i + j)))));
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const startedAt = new Date();
  console.log(`[carga-m5] iniciando: ${args.drivers} motoristas, ${args.passengers} passageiros, meta de ${args.total} pedidos.`);

  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });

  const reviewerId = await createReviewer(owner);
  console.log('[carga-m5] migração conferida; criando motoristas...');
  const drivers = await inBatches(Array.from({ length: args.drivers }, (_, i) => i), 8, (i) => driverWithVehicle(owner, reviewerId, `drv-${i}`));
  console.log(`[carga-m5] ${drivers.length} motoristas aprovados com veículo ativo.`);

  const passengers = await inBatches(Array.from({ length: args.passengers }, (_, i) => i), 10, (i) => insertAccount(owner, 'passenger', `psg-${i}`));
  console.log(`[carga-m5] ${passengers.length} passageiros criados.`);

  const worker = startLoadWorker(api, args.workers);
  const stats = newStats();
  const budget = createRequestBudget(args.total);

  const driverBots = drivers.map((d, i) =>
    startDriverBot(api, owner, quietLog, stats, {
      driverId: d.driverId,
      position: scatteredPosition(i),
      pollMs: 120,
      offerTtlMs: 15_000, // `DEFAULT_SETTINGS.offerTtlSeconds` (`dispatch/repository.ts`) — sem override de `dispatch_settings` no banco de teste.
      pForeignAccept: 0.04,
      pDoubleAccept: 0.08, // banda [0, 0.08)
      pLateAccept: 0.08 + 0.05, // banda [0.08, 0.13)
      pDecline: 0.13 + 0.1, // banda [0.13, 0.23) — o resto (0.23..1) é aceite normal
    }),
  );

  const passengerBots = passengers.map((p) => startPassengerBot(api, owner, quietLog, stats, p, budget, 0.15));

  await Promise.all(passengerBots.map((b) => b.done));
  const mainRunFinishedAt = new Date();
  console.log(`[carga-m5] rodada principal terminada: ${stats.requested} pedidos, ${stats.accepted} aceites, ${stats.completed} concluídas.`);

  driverBots.forEach((b) => b.stop());
  await Promise.all(driverBots.map((b) => b.done));
  await worker.stop();

  const mainAudits = await runAllAudits(api, { createdBefore: mainRunFinishedAt });
  for (const a of mainAudits) console.log(`[carga-m5] auditoria ${a.name}: ${a.violations.length} violação(ões) — ${a.description}`);

  let mutation;
  if (args.skipMutation) {
    console.log('[carga-m5] --skip-mutation: PULANDO a prova por mutação (NUNCA use isto para o veredito oficial).');
    mutation = { mutantFoundDuplicate: false, violationsWithMutation: -1, guardRestored: false, violationsAfterRestore: -1, log: ['--skip-mutation: prova não executada.'] };
  } else {
    console.log('[carga-m5] rodando a prova por mutação (derruba I2/I3, confirma a dupla, restaura, confirma 0)...');
    mutation = await runMutationProof(api, owner); // já imprime cada passo em tempo real.
  }

  console.log('[carga-m5] alvo novo da 0038: suíte de corrida concorrente (dispatch em paralelo de verdade, mesma corrida)...');
  const raceSuite = await runConcurrencyRaceSuite(api, owner, reviewerId);
  console.log(
    `[carga-m5] suíte de concorrência: ${raceSuite.reps.length} repetições, ` +
      `${raceSuite.offerCountViolations} com mais de 1 oferta pendente/aceita, ${raceSuite.auditViolations} violação(ões) de auditoria.`,
  );

  const finishedAt = new Date();
  const report = renderReport(
    { drivers: args.drivers, passengers: args.passengers, totalRequested: args.total, startedAt, mainRunFinishedAt, finishedAt },
    stats,
    mainAudits,
    mutation,
    raceSuite,
  );

  const here = path.dirname(fileURLToPath(import.meta.url));
  const reportPath = path.resolve(here, '../../../docs/veredito-iris-m5-carga.md');
  await writeReport(reportPath, report);
  console.log(`[carga-m5] relatório escrito em ${reportPath}`);

  const anyViolation = mainAudits.some((a) => a.violations.length > 0);
  const mutationOk = args.skipMutation || (mutation.mutantFoundDuplicate && mutation.guardRestored);
  const raceOk = raceSuite.offerCountViolations === 0 && raceSuite.auditViolations === 0;
  await shutdownPools();

  if (anyViolation || !mutationOk || !raceOk) {
    console.error('[carga-m5] REPROVADO — ver o relatório.');
    process.exitCode = 1;
  } else {
    console.log('[carga-m5] APROVADO.');
  }
}

main().catch(async (err) => {
  console.error('[carga-m5] erro fatal:', err);
  await shutdownPools().catch(() => undefined);
  process.exitCode = 1;
});
