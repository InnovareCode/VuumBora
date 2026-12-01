/**
 * Laço do processo trabalhador (C3): reivindica um trabalho por vez (`claimAndRun`);
 * quando não há nenhum, dorme até o próximo `NOTIFY` da fila OU até o intervalo de
 * segurança (relógio local só como ATALHO — um trabalho com `run_at` futuro, como
 * uma retentativa ou um `expire_offer` agendado, não gera `NOTIFY` novo na hora
 * certa; o poll garante que ele roda mesmo assim). No boot, a primeira volta do
 * laço já tenta reivindicar sem esperar nada — é o que faz trabalho atrasado rodar
 * depois de um reinício.
 */
import type { Pool } from 'pg';
import { createPostgresEventBus, type EventBus } from './event-bus.js';
import { JOBS_CHANNEL, claimAndRun } from './queue.js';
import type { JobRegistry } from './registry.js';

export interface RunWorkerOptions {
  readonly pool: Pool;
  /** Conexão dedicada e própria para LISTEN — nunca a do pool (ver `event-bus.ts`). */
  readonly databaseUrl: string;
  readonly registry: JobRegistry;
  readonly pollIntervalMs?: number;
  readonly maxAttempts?: number;
  /** Teto de espera no desligamento pelo trabalho em andamento — depois disso, desliga os recursos de qualquer jeito. */
  readonly shutdownTimeoutMs?: number;
  /** Gancho de observação para teste: chamado sempre que uma volta do laço não achou nada pendente. */
  readonly onIdle?: () => void;
}

export interface WorkerHandle {
  /** Para de pedir trabalho NOVO e espera o trabalho em andamento (se algum) terminar, até o teto. */
  stop(): Promise<void>;
  /** Resolve quando a assinatura do `NOTIFY` já está de pé — só para teste determinístico, ver `EventBus.ready`. */
  readonly ready: Promise<void>;
}

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

export function runWorker(options: RunWorkerOptions): WorkerHandle {
  const { pool, registry } = options;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;

  let stopping = false;
  let wake: (() => void) | null = null;

  const eventBus: EventBus = createPostgresEventBus(options.databaseUrl);
  const unsubscribe = eventBus.subscribe(JOBS_CHANNEL, () => wake?.());

  function sleepUntilWakeOrTimeout(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        wake = null;
        resolve();
      }, ms);
      wake = () => {
        clearTimeout(timer);
        wake = null;
        resolve();
      };
    });
  }

  async function loop(): Promise<void> {
    while (!stopping) {
      const outcome = await claimAndRun(
        pool,
        (kind) => registry.get(kind),
        options.maxAttempts === undefined ? {} : { maxAttempts: options.maxAttempts },
      );
      if (stopping) return;
      if (outcome === 'idle') {
        options.onIdle?.();
        await sleepUntilWakeOrTimeout(pollIntervalMs);
      }
    }
  }

  const running = loop().catch((err) => {
    console.error(`[worker] laço principal parou com erro inesperado: ${err instanceof Error ? err.message : String(err)}`);
  });

  let stopPromise: Promise<void> | null = null;

  return {
    ready: eventBus.ready,
    // Idempotente e com timer sempre limpo: sem isto, chamar `stop()` mais de uma vez (ex.: SIGTERM
    // seguido de SIGINT) ou deixar o timeout "perder" a corrida pro `running` mantinha um `setTimeout`
    // de até `shutdownTimeoutMs` pendurado — processo de teste/CLI que não derruba sozinho.
    stop(): Promise<void> {
      if (stopPromise) return stopPromise;
      stopping = true;
      wake?.(); // acorda do sleep de ocioso; NÃO interrompe um trabalho em andamento
      stopPromise = (async () => {
        let timer: ReturnType<typeof setTimeout>;
        const timeout = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, shutdownTimeoutMs);
        });
        try {
          await Promise.race([running, timeout]);
        } finally {
          clearTimeout(timer!);
        }
        unsubscribe();
        await eventBus.close();
      })();
      return stopPromise;
    },
  };
}
