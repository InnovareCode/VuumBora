/**
 * O trabalhador em miniatura (mesmo padrão de `drainJobs()` em `apps/api/test/dispatch-flow.test.ts`), mas
 * rodando em CICLO CONTÍNUO em vez de "drenar uma vez": é isto que faz o arnês parecer o `worker.ts` real —
 * processa `dispatch`/`expire_offer`/`search_timeout` conforme eles são enfileirados pelos robôs, pela fila
 * REAL (`claimAndRun`), não por chamada direta do handler.
 */
import type { Pool } from 'pg';
import { createDispatchJobHandler } from '../../../apps/api/src/dispatch/dispatch-job.js';
import { handleExpireOfferJob } from '../../../apps/api/src/dispatch/expire-job.js';
import { handleSearchTimeoutJob } from '../../../apps/api/src/dispatch/search-timeout-job.js';
import { claimAndRun, createJobRegistry } from '../../../apps/api/src/jobs/index.js';

const POLL_IDLE_MS = 80;
/** Vários "processos" em paralelo, mesmo código/registro — prova viva de C3 (SKIP LOCKED: nunca pegam o mesmo trabalho). */
const DEFAULT_CONCURRENT_WORKERS = 6;

export interface LoadWorker {
  stop(): Promise<void>;
}

export function startLoadWorker(pool: Pool, concurrentWorkers = DEFAULT_CONCURRENT_WORKERS): LoadWorker {
  const registry = createJobRegistry();
  registry.register('dispatch', createDispatchJobHandler({ cityCode: 'natal', matrix: null })); // sem Mapbox: haversine sempre, determinístico
  registry.register('expire_offer', handleExpireOfferJob);
  registry.register('search_timeout', handleSearchTimeoutJob);

  let stopped = false;

  const loops = Array.from({ length: concurrentWorkers }, () =>
    (async () => {
      while (!stopped) {
        const outcome = await claimAndRun(pool, (kind) => registry.get(kind));
        if (outcome !== 'worked') {
          await new Promise((resolve) => setTimeout(resolve, POLL_IDLE_MS));
        }
      }
    })(),
  );

  return {
    async stop() {
      stopped = true;
      await Promise.all(loops);
    },
  };
}
