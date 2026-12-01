/**
 * Processo trabalhador (N11 do `docs/plano-m5.md`: "mesmo código,
 * `apps/api/dist/worker.js`, processo separado"). Fatia C3: fila real no
 * Postgres (`src/jobs/queue.ts`, `FOR UPDATE SKIP LOCKED`), despertar por
 * `LISTEN/NOTIFY` (`src/jobs/event-bus.ts`) e laço de execução com reentrega e
 * desligamento ordenado (`src/jobs/runner.ts`).
 *
 * O registro de handlers nasce VAZIO aqui: C4 (`trips/**`) e C5 (`dispatch/**`)
 * são quem registra o que cada tipo de trabalho (`dispatch`, `expire_offer`,
 * `search_timeout`) faz de fato. Até essas fatias existirem, nada enfileira
 * esses trabalhos — este arquivo só fica de pé, pronto para processá-los no dia
 * em que existirem.
 *
 * Importa `env.js` só para confirmar o boot (DATABASE_URL etc. válidos) e usa o
 * MESMO pool de `db.js` que o servidor HTTP usa — o trabalhador não abre porta,
 * não serve `/healthz`; o sinal de vida dele para o Easypanel é o PROCESSO
 * continuar rodando (sem healthcheck HTTP configurado para este serviço — ver
 * roteiro de H0).
 */
import { checkDatabaseConnection, closePool, pool } from './db.js';
import { env } from './env.js';
import { createJobRegistry } from './jobs/registry.js';
import { runWorker } from './jobs/runner.js';

const POLL_INTERVAL_MS = 5_000;
const HEARTBEAT_MS = 60_000;

async function main(): Promise<void> {
  const ok = await checkDatabaseConnection();
  if (!ok) {
    console.error('[worker] não conseguiu falar com o banco no boot — encerrando (o Easypanel reinicia).');
    await closePool().catch(() => undefined);
    process.exit(1);
  }

  const registry = createJobRegistry();
  // registerTripJobs(registry) / registerDispatchJobs(registry) entram aqui quando C4/C5 nascerem.

  console.log(`[worker] no ar (NODE_ENV=${env.NODE_ENV}).`);

  const handle = runWorker({
    pool,
    databaseUrl: env.DATABASE_URL,
    registry,
    pollIntervalMs: POLL_INTERVAL_MS,
  });

  const heartbeat = setInterval(() => {
    console.log(`[worker] heartbeat ${new Date().toISOString()}`);
  }, HEARTBEAT_MS);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[worker] recebido ${signal}, encerrando...`);
    clearInterval(heartbeat);
    await handle.stop();
    await closePool();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void main();
