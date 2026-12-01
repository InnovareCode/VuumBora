/**
 * A prova do critério de aceite da fatia C3: **dois trabalhadores nunca executam o mesmo
 * trabalho** — com DOIS PROCESSOS DO SISTEMA OPERACIONAL de verdade (`child_process.spawn`,
 * dois `node --import tsx`), não dois objetos no mesmo processo. A garantia vem só do lock de
 * linha do Postgres (`FOR UPDATE SKIP LOCKED` dentro da transação que processa, em `queue.ts`)
 * — nada neste teste, nem no processo filho, sabe que existe um segundo trabalhador.
 *
 * Protocolo (ver `helpers/job-worker-process.ts`): os dois filhos avisam `READY` quando já
 * assinaram o `NOTIFY`; só DEPOIS disso o pai enfileira os trabalhos — handshake determinístico,
 * sem `sleep` para "dar tempo" de ligar (ver armadilha de corrida-com-sleep na memória da squad).
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { enqueueJob } from '../src/jobs/queue.js';
import { pool, prepareDatabase, shutdown } from './helpers/harness.js';

before(prepareDatabase);
after(shutdown);
before(async () => {
  await pool.query('DELETE FROM jobs');
});

const HERE = dirname(fileURLToPath(import.meta.url));
const CHILD_SCRIPT = join(HERE, 'helpers', 'job-worker-process.ts');
const DATABASE_URL = process.env['DATABASE_URL']!;

interface ChildHandle {
  readonly who: string;
  readonly proc: ChildProcessWithoutNullStreams;
  readonly lines: string[];
  waitFor(predicate: (line: string) => boolean, timeoutMs?: number): Promise<string>;
}

function spawnWorker(who: string, jobDelayMs = 0): ChildHandle {
  const proc = spawn(process.execPath, ['--import', 'tsx', CHILD_SCRIPT], {
    env: { ...process.env, DATABASE_URL, TEST_WORKER_ID: who, TEST_JOB_DELAY_MS: String(jobDelayMs) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines: string[] = [];
  const waiters: Array<{ predicate: (line: string) => boolean; resolve: (line: string) => void }> = [];
  let buffer = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (line.length === 0) continue;
      lines.push(line);
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        if (waiters[i]!.predicate(line)) {
          waiters[i]!.resolve(line);
          waiters.splice(i, 1);
        }
      }
    }
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (chunk: string) => {
    console.error(`[${who} stderr] ${chunk}`);
  });
  return {
    who,
    proc,
    lines,
    waitFor(predicate, timeoutMs = 10_000) {
      const already = lines.find(predicate);
      if (already) return Promise.resolve(already);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`[${who}] timeout esperando linha (${timeoutMs}ms)`)), timeoutMs);
        waiters.push({
          predicate,
          resolve: (line) => {
            clearTimeout(timer);
            resolve(line);
          },
        });
      });
    },
  };
}

async function stopWorker(handle: ChildHandle): Promise<number | null> {
  return new Promise((resolve) => {
    const fallback = setTimeout(() => {
      // Teto: se não desligar sozinho, o teste não deve travar — mata de qualquer jeito.
      if (!handle.proc.killed) handle.proc.kill();
    }, 8_000);
    handle.proc.once('exit', (code) => {
      clearTimeout(fallback); // senão este timer pendura o processo do teste por 8s mesmo com tudo passando
      resolve(code);
    });
    handle.proc.stdin.write('STOP\n');
  });
}

async function enqueueDispatchJobs(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { id } = await enqueueJob(client, { kind: 'dispatch', tripId: null, payload: { i } });
      await client.query('COMMIT');
      ids.push(id!);
    } finally {
      client.release();
    }
  }
  return ids;
}

async function waitFor(condition: () => Promise<boolean> | boolean, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await condition()) return;
    if (Date.now() > deadline) throw new Error('condição não satisfeita a tempo');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('dois processos reais disputando a MESMA fila', () => {
  test('cada trabalho é processado EXATAMENTE uma vez, nunca duas, somando os dois processos', async (t) => {
    t.diagnostic(`banco: ${DATABASE_URL}`);
    const JOB_COUNT = 40;

    const a = spawnWorker('A', 15);
    const b = spawnWorker('B', 15);
    try {
      // Os dois já estão ouvindo o NOTIFY ANTES de qualquer trabalho existir — contenção real
      // pelos mesmos 40 trabalhos desde o primeiro instante, não um pegando tudo antes do outro nascer.
      await Promise.all([a.waitFor((l) => l === 'READY'), b.waitFor((l) => l === 'READY')]);

      const ids = await enqueueDispatchJobs(JOB_COUNT);

      await waitFor(async () => {
        const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM jobs WHERE status = 'done'`);
        return rows[0]!.n >= JOB_COUNT;
      });

      const processedLines = [...a.lines, ...b.lines].filter((l) => l.startsWith('PROCESSED '));
      const byId = new Map<string, string[]>();
      for (const line of processedLines) {
        const [, id, who] = line.split(' ');
        const list = byId.get(id!) ?? [];
        list.push(who!);
        byId.set(id!, list);
      }

      const duplicated = [...byId.entries()].filter(([, whos]) => whos.length !== 1);
      assert.deepEqual(duplicated, [], 'nenhum trabalho pode ter sido processado 0 ou 2+ vezes');
      assert.deepEqual(new Set(byId.keys()), new Set(ids), 'todos os 40 trabalhos inseridos foram processados, nenhum sobrou nem apareceu id estranho');

      const byWorker = { A: processedLines.filter((l) => l.endsWith(' A')).length, B: processedLines.filter((l) => l.endsWith(' B')).length };
      t.diagnostic(`distribuição: A=${byWorker.A} B=${byWorker.B}`);
      assert.ok(byWorker.A > 0 && byWorker.B > 0, 'prova que os DOIS processos de fato disputaram a fila, não só um deles');

      const dbRows = await pool.query<{ status: string; attempts: number }>(`SELECT status, attempts FROM jobs WHERE id = ANY($1::uuid[])`, [ids]);
      for (const row of dbRows.rows) {
        assert.equal(row.status, 'done');
        assert.equal(row.attempts, 0, 'sucesso de primeira — nenhuma reentrega por falso conflito');
      }
    } finally {
      await Promise.all([stopWorker(a), stopWorker(b)]);
    }
  });
});
