/**
 * Processo trabalhador MÍNIMO, para o teste que precisa de DOIS PROCESSOS reais
 * (`jobs-two-workers.test.ts`) — não dois objetos no mesmo processo. Fala com o Postgres
 * da `DATABASE_URL` herdada do ambiente (o mesmo banco do processo pai) e usa o `runWorker`
 * de produção sem nenhum atalho: a garantia "nunca o mesmo trabalho duas vezes" vem só do
 * lock de linha do Postgres (`FOR UPDATE SKIP LOCKED`), que vale IGUAL entre processos
 * (e entre máquinas) — nada aqui precisa saber que existe um segundo processo.
 *
 * Protocolo com o pai, por stdout (uma linha por evento, para o pai não precisar de IPC):
 *   READY                — já assinou o NOTIFY da fila; pode receber trabalho.
 *   PROCESSED <id> <who>  — processou o trabalho <id> (quem processou é só para o teste decidir
 *                           "os dois participaram", não prova nada por si — a prova é "cada id
 *                           aparece exatamente uma vez na soma dos dois processos").
 * Encerramento: lê `STOP\n` da ENTRADA padrão (não sinal de SO) — `child.kill('SIGTERM')` do
 * Node NÃO é confiável no Windows (a documentação do Node diz que o SO pode terminar o processo
 * sem rodar o handler), e este teste roda nesta máquina. `worker.ts` de produção continua usando
 * SIGTERM/SIGINT de verdade (o container do Easypanel é Linux); só este processo de TESTE precisa
 * de um jeito de desligar que funcione igual nas duas plataformas.
 */
import { Pool } from 'pg';
import { createJobRegistry } from '../../src/jobs/registry.js';
import { runWorker } from '../../src/jobs/runner.js';

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  throw new Error('DATABASE_URL ausente no processo filho de teste');
}
const who = process.env['TEST_WORKER_ID'] ?? 'worker';
const perJobDelayMs = Number(process.env['TEST_JOB_DELAY_MS'] ?? '0');

const pool = new Pool({ connectionString: databaseUrl, max: 2 });
const registry = createJobRegistry();
registry.register('dispatch', async (job) => {
  if (perJobDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, perJobDelayMs));
  }
  process.stdout.write(`PROCESSED ${job.id} ${who}\n`);
});

const handle = runWorker({ pool, databaseUrl, registry, pollIntervalMs: 200 });

void handle.ready.then(() => {
  process.stdout.write('READY\n');
});

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  await handle.stop();
  await pool.end();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  if (chunk.includes('STOP')) void shutdown();
});
process.stdin.resume();
