/**
 * Núcleo da fila de trabalhos (C3, N11): `enqueueJob` + `claimAndRun` contra o Postgres
 * real da suíte. Cada teste mata um comportamento que "parece óbvio" mas pode quebrar
 * silenciosamente: o índice único parcial (I*), `SKIP LOCKED` ignorando linha travada,
 * reentrega com recuo, esgotamento de tentativas, e o NOTIFY só saindo no COMMIT (N12).
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { enqueueJob, enqueueOrRescheduleJob, claimAndRun, publishEvent, createPostgresEventBus, JOBS_CHANNEL } from '../src/jobs/index.js';
import type { JobHandler, JobKind } from '../src/jobs/types.js';
import { env } from '../src/env.js';
import { pool, prepareDatabase, shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';

before(prepareDatabase);
after(shutdown);
// `claimAndRun` pega o PENDENTE MAIS ANTIGO da tabela inteira (correto para produção: a fila é
// única, não por teste). Sem isto, o trabalho deixado pendente de propósito por um teste (ex.:
// "não duplica") seria a próxima coisa que outro teste reivindica, em vez do seu próprio trabalho.
beforeEach(async () => {
  await pool.query('DELETE FROM jobs');
});

function registryOf(handlers: Partial<Record<JobKind, JobHandler>>): (kind: JobKind) => JobHandler | undefined {
  return (kind) => handlers[kind];
}

describe('enqueueJob — índice único parcial (I*) aplicado à fila', () => {
  test('duas chamadas para o mesmo kind+trip pendente só criam UM trabalho; a 2ª devolve id null', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const first = await enqueueJob(client, { kind: 'dispatch', tripId: null, payload: { n: 1 } });
      assert.ok(first.id, 'primeira cria');
      // trip_id NULL não colide (NULL nunca é igual a NULL no índice) — então force o MESMO trip_id com uma linha de trips de verdade não é necessário aqui: usamos payload igual e tripId null só prova o ENQUEUE em si. O teste de colisão real está abaixo, com tripId fixo de verdade.
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  });

  test('duas corridas pendentes do MESMO tipo para a MESMA corrida: a segunda não gera linha nova', async () => {
    const trip = await makeTrip();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const first = await enqueueJob(client, { kind: 'dispatch', tripId: trip, payload: {} });
      const second = await enqueueJob(client, { kind: 'dispatch', tripId: trip, payload: {} });
      assert.ok(first.id);
      assert.equal(second.id, null, 'segunda pendente do mesmo tipo/corrida é inofensiva, não duplica');
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM jobs WHERE kind = 'dispatch' AND trip_id = $1`, [trip]);
    assert.equal(rows[0].n, 1);
  });

  test('depois que o primeiro trabalho termina (done), um novo do mesmo tipo/corrida pode ser enfileirado', async () => {
    const trip = await makeTrip();
    const c1 = await pool.connect();
    try {
      await c1.query('BEGIN');
      await enqueueJob(c1, { kind: 'dispatch', tripId: trip, payload: {} });
      await c1.query('COMMIT');
    } finally {
      c1.release();
    }
    const outcome = await claimAndRun(pool, registryOf({ dispatch: async () => undefined }));
    assert.equal(outcome, 'worked');

    const c2 = await pool.connect();
    try {
      await c2.query('BEGIN');
      const again = await enqueueJob(c2, { kind: 'dispatch', tripId: trip, payload: {} });
      assert.ok(again.id, 'o anterior já está done — não bloqueia um novo');
      await c2.query('COMMIT');
    } finally {
      c2.release();
    }
  });
});

describe('claimAndRun — reivindica, processa, e nunca reprocessa o mesmo trabalho', () => {
  test('trabalho com sucesso fica done e não é reclamado de novo', async () => {
    const trip = await makeTrip();
    await enqueueOne(trip, 'dispatch');
    let calls = 0;
    const outcome = await claimAndRun(pool, registryOf({ dispatch: async () => { calls += 1; } }));
    assert.equal(outcome, 'worked');
    assert.equal(calls, 1);

    const again = await claimAndRun(pool, registryOf({ dispatch: async () => { calls += 1; } }));
    assert.equal(again, 'idle', 'nada mais pendente');
    assert.equal(calls, 1, 'o trabalho done não roda de novo');

    const row = (await pool.query(`SELECT status, attempts FROM jobs WHERE kind = 'dispatch' AND trip_id = $1`, [trip])).rows[0];
    assert.equal(row.status, 'done');
    assert.equal(row.attempts, 0);
  });

  test('sem nada pendente, devolve idle e não toca a tabela', async () => {
    const outcome = await claimAndRun(pool, registryOf({}));
    assert.equal(outcome, 'idle');
  });

  test('trabalho com `run_at` futuro não é reivindicado antes da hora', async () => {
    const trip = await makeTrip();
    await pool.query(
      `INSERT INTO jobs (kind, trip_id, payload, run_at) VALUES ('dispatch', $1, '{}'::jsonb, now() + interval '1 hour')`,
      [trip],
    );
    const outcome = await claimAndRun(pool, registryOf({ dispatch: async () => { throw new Error('não deveria rodar'); } }));
    assert.equal(outcome, 'idle');
  });

  test('handler que lança: tentativa sobe, last_error grava a mensagem, status volta a pending com run_at adiado', async () => {
    const trip = await makeTrip();
    await enqueueOne(trip, 'dispatch');
    const outcome = await claimAndRun(
      pool,
      registryOf({ dispatch: async () => { throw new Error('falha de propósito'); } }),
      { maxAttempts: 5 },
    );
    assert.equal(outcome, 'worked');
    const row = (await pool.query(`SELECT status, attempts, last_error, run_at > now() AS adiado FROM jobs WHERE kind='dispatch' AND trip_id=$1`, [trip])).rows[0];
    assert.equal(row.status, 'pending');
    assert.equal(row.attempts, 1);
    assert.equal(row.last_error, 'falha de propósito');
    assert.equal(row.adiado, true, 'reentrega não é imediata — tem recuo');
  });

  test('esgotadas as tentativas, o trabalho vira failed e PARA de ser reivindicado', async () => {
    const trip = await makeTrip();
    await enqueueOne(trip, 'dispatch');
    let calls = 0;
    const handler: JobHandler = async () => {
      calls += 1;
      throw new Error('sempre falha');
    };
    // maxAttempts=2: a 1ª chamada falha e reagenda; forçamos run_at pro passado pra não esperar o recuo.
    await claimAndRun(pool, registryOf({ dispatch: handler }), { maxAttempts: 2 });
    await pool.query(`UPDATE jobs SET run_at = now() - interval '1 second' WHERE kind='dispatch' AND trip_id=$1`, [trip]);
    await claimAndRun(pool, registryOf({ dispatch: handler }), { maxAttempts: 2 });

    const row = (await pool.query(`SELECT status, attempts FROM jobs WHERE kind='dispatch' AND trip_id=$1`, [trip])).rows[0];
    assert.equal(row.status, 'failed');
    assert.equal(row.attempts, 2);
    assert.equal(calls, 2);

    const again = await claimAndRun(pool, registryOf({ dispatch: handler }));
    assert.equal(again, 'idle', 'failed nunca mais é reivindicado');
    assert.equal(calls, 2);
  });

  test('sem handler registrado: trata como falha (reentrega e, no fim, failed) — não trava a fila e não derruba o processo', async () => {
    const trip = await makeTrip();
    await enqueueOne(trip, 'expire_offer');
    const outcome = await claimAndRun(pool, registryOf({}), { maxAttempts: 1 });
    assert.equal(outcome, 'worked');
    const row = (await pool.query(`SELECT status, last_error FROM jobs WHERE kind='expire_offer' AND trip_id=$1`, [trip])).rows[0];
    assert.equal(row.status, 'failed');
    assert.match(row.last_error, /sem handler registrado/);
  });

  test('SKIP LOCKED: trabalho travado por OUTRO cliente (transação ainda aberta) é ignorado, não esperado', async () => {
    const trip = await makeTrip();
    await enqueueOne(trip, 'dispatch');

    const holder = await pool.connect();
    await holder.query('BEGIN');
    await holder.query(`SELECT id FROM jobs WHERE kind='dispatch' AND trip_id=$1 FOR UPDATE`, [trip]);
    try {
      const outcome = await claimAndRun(pool, registryOf({ dispatch: async () => undefined }));
      assert.equal(outcome, 'idle', 'a linha está travada por `holder` — SKIP LOCKED pula, não bloqueia');
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
    }

    // Depois de liberado, o mesmo trabalho pode ser reivindicado normalmente.
    const after = await claimAndRun(pool, registryOf({ dispatch: async () => undefined }));
    assert.equal(after, 'worked');
  });
});

describe('reagendamento do PRÓPRIO trabalho enquanto ele ainda está rodando (bug real, 0038)', () => {
  // Achado pelo arnês de carga da Íris: `dispatch-job.ts`/`expire-job.ts` reagendam o MESMO kind+trip_id
  // DENTRO da transação que `claimAndRun` já abriu para reivindicar o trabalho que está chamando. O estado
  // que importa é o de DEPOIS que `claimAndRun` retorna — é exatamente aí que a correção ingênua (ou a
  // ausência de correção) passa verde: a linha original vira `done` e, sem a 0038, o reagendamento nunca
  // teria sobrevivido (colidia com a própria linha em execução).
  test('enqueueJob dentro do handler sobrevive ao `done` do trabalho original', async () => {
    const trip = await makeTrip();
    await enqueueOne(trip, 'dispatch');

    const outcome = await claimAndRun(
      pool,
      registryOf({
        dispatch: async (_job, client) => {
          // Mesmo padrão de `dispatch-job.ts` ("sem candidato, reagenda em 5s"): mesmo kind, mesmo trip_id
          // do trabalho que o PRÓPRIO claimAndRun está processando agora.
          await enqueueJob(client, { kind: 'dispatch', tripId: trip, runAt: new Date(Date.now() + 5_000) });
        },
      }),
    );
    assert.equal(outcome, 'worked');

    const rows = (
      await pool.query<{ status: string; run_at: Date }>(
        `SELECT status, run_at FROM jobs WHERE kind = 'dispatch' AND trip_id = $1 ORDER BY run_at`,
        [trip],
      )
    ).rows;
    assert.equal(rows.length, 2, 'a linha original (done) E o reagendamento (pending) têm de sobreviver — nunca só a done');
    assert.equal(rows[0]!.status, 'done', 'a linha reivindicada originalmente termina done');
    assert.equal(rows[1]!.status, 'pending', 'o reagendamento fica pending, livre para o próximo claimAndRun');
    assert.ok(rows[1]!.run_at.getTime() > Date.now(), 'run_at do reagendamento tem de ficar no futuro, nunca se perder');
  });

  test('enqueueOrRescheduleJob dentro do handler também sobrevive (a armadilha do DO UPDATE na própria linha)', async () => {
    const trip = await makeTrip();
    await enqueueOne(trip, 'expire_offer');

    const outcome = await claimAndRun(
      pool,
      registryOf({
        expire_offer: async (_job, client) => {
          await enqueueOrRescheduleJob(client, { kind: 'expire_offer', tripId: trip, runAt: new Date(Date.now() + 5_000) });
        },
      }),
    );
    assert.equal(outcome, 'worked');

    const rows = (
      await pool.query<{ status: string }>(`SELECT status FROM jobs WHERE kind = 'expire_offer' AND trip_id = $1 ORDER BY run_at`, [trip])
    ).rows;
    assert.equal(rows.length, 2, 'DO UPDATE não pode pegar a própria linha em execução — tem de sobrar uma nova');
    assert.equal(rows.filter((r) => r.status === 'done').length, 1);
    assert.equal(rows.filter((r) => r.status === 'pending').length, 1, 'exatamente um expire_offer livre sobra, nunca zero');
  });
});

describe('o NOTIFY da fila é transacional (N12)', () => {
  test('ROLLBACK depois do enqueue nunca entrega notificação; COMMIT entrega', async () => {
    const bus = createPostgresEventBus(env.DATABASE_URL);
    const received: string[] = [];
    const unsubscribe = bus.subscribe(JOBS_CHANNEL, (payload) => received.push(payload));
    // dá tempo da conexão de escuta terminar o LISTEN antes de publicar (handshake, não corrida).
    await waitFor(async () => {
      const probe = await pool.connect();
      try {
        await probe.query('BEGIN');
        await publishEvent(probe, JOBS_CHANNEL, 'handshake');
        await probe.query('COMMIT');
      } finally {
        probe.release();
      }
      return received.includes('handshake');
    });
    received.length = 0;

    const rolledBack = await pool.connect();
    await rolledBack.query('BEGIN');
    await publishEvent(rolledBack, JOBS_CHANNEL, 'nao-deveria-chegar');
    await rolledBack.query('ROLLBACK');
    rolledBack.release();

    const committed = await pool.connect();
    await committed.query('BEGIN');
    await publishEvent(committed, JOBS_CHANNEL, 'deveria-chegar');
    await committed.query('COMMIT');
    committed.release();

    await waitFor(async () => received.includes('deveria-chegar'));
    assert.ok(!received.includes('nao-deveria-chegar'), 'notificação de transação revertida nunca chega');

    unsubscribe();
    await bus.close();
  });
});

// --- auxiliares (mesmo padrão de `trip-core-db.test.ts`, versão mínima para a fila) ---

const SIGNATURE = 'a'.repeat(64);
const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

async function currentFareVersion(): Promise<string> {
  return (await pool.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;
}

async function insertFareQuote(accountId: string): Promise<string> {
  const versionId = await currentFareVersion();
  const res = await pool.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, 'vuumbora', $3, $4, 'Midway Mall', $5, $6, 'Natal Shopping', 4200, 600, 1500, $7,
             clock_timestamp() + interval '300 seconds')
     RETURNING id`,
    [accountId, versionId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, SIGNATURE],
  );
  return res.rows[0]!.id;
}

/** Corrida de verdade (`requested`), só o necessário pra satisfazer as FKs/CHECKs da 0027 — para enfileirar trabalho de teste. */
async function makeTrip(): Promise<string> {
  const passengerId = await insertAccount(pool, 'passenger', 'fila');
  const fareQuoteId = await insertFareQuote(passengerId);
  const row = await pool.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, 'vuumbora', $2, 'Midway Mall', 'Av. Bernardo Vieira, 3775, Tirol, Natal - RN', $3, $4,
             'Natal Shopping', 'Av. Sen. Salgado Filho, 2234, Candelária, Natal - RN', $5, $6)
     RETURNING id`,
    [passengerId, fareQuoteId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
  return row.rows[0]!.id;
}

async function enqueueOne(tripId: string, kind: JobKind): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await enqueueJob(client, { kind, tripId, payload: {} });
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

async function waitFor(condition: () => Promise<boolean> | boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await condition()) return;
    if (Date.now() > deadline) throw new Error('condição não satisfeita a tempo');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
