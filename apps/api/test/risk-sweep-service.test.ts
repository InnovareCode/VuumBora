/**
 * Varredura de antifraude (fatia A1, `services/risk-sweep-service.ts`) contra o Postgres REAL, rodando com
 * o papel restrito da API (o mesmo que o trabalhador usa em produção) — prova que os GRANTs da migração
 * 0051 bastam para a varredura de ponta a ponta: ler `risk_rules`, escrever `risk_signals`/`risk_cases` e
 * tomar a trava consultiva.
 *
 * Banco GLOBAL (persiste entre execuções): cada teste usa contas/ids próprios e filtra as asserções por
 * eles — nunca por contagem agregada da tabela inteira.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { prepararBanco } from '../src/migrate.js';
import { assertSafeEvidence, runRiskSweep, type RiskSweepLog } from '../src/services/risk-sweep-service.js';
import { pool, shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const randomPlate = () => `${letters(3)}${digits(1)}${letters(1)}${digits(2)}`;
/** Único POR CHAMADA: o banco é global e persiste entre execuções — um hash fixo acumularia contas de execuções antigas no mesmo cluster. */
const freshIpHash = () => randomUUID().replace(/-/g, '').padEnd(64, '0');
const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

/** Mesma conta de janela fixa ("tumbling window") do serviço — usada aqui só para prever o `window_start` esperado. */
function bucketStart(now: Date, windowHours: number): Date {
  const windowMs = windowHours * 60 * 60 * 1000;
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}

function recorder() {
  const lines: Record<string, unknown>[] = [];
  const log: RiskSweepLog = { info: (obj) => lines.push(obj), warn: (obj) => lines.push(obj) };
  return { lines, log };
}

async function setRule(code: string, fields: { enabled: boolean; action?: string; threshold?: number; windowHours?: number; holdHours?: number }): Promise<void> {
  await owner.query(
    `UPDATE risk_rules SET enabled = $2, action = COALESCE($3, action), threshold = $4, window_hours = $5, hold_hours = $6 WHERE code = $1`,
    [code, fields.enabled, fields.action ?? null, fields.threshold ?? null, fields.windowHours ?? null, fields.holdHours ?? null],
  );
}

async function holdsFor(subjectAccountId: string): Promise<{ kind: string; rule_code: string; expires_at: Date; released_at: Date | null }[]> {
  const result = await owner.query<{ kind: string; rule_code: string; expires_at: Date; released_at: Date | null }>(
    `SELECT kind, rule_code, expires_at, released_at FROM risk_holds WHERE subject_account_id = $1`,
    [subjectAccountId],
  );
  return result.rows;
}

/**
 * Devolve ao estado "desligada" da SEMENTE (0051) — `action` incluso, não só os três campos de
 * configuração: um teste (A3) que deixa `action = 'hold'` faria este UPDATE violar
 * `risk_rules_hold_requires_duration` (action='hold' exige hold_hours NOT NULL) ao zerar `hold_hours`. E
 * devolver ao `action` original (não um valor fixo qualquer) importa: outro teste neste MESMO arquivo
 * conta com a semente (`ACC_SHARED_INSTALLATION`/`DRV_SAFETY_ALERTS` = `case`) sem precisar declarar
 * `action` no próprio `setRule` — achado ao reintroduzir esta função (histórico: ela ficou um tempo
 * fixando `action = 'signal'` para toda regra, e quebrou silenciosamente os dois testes que dependiam do
 * `case` da semente, porque o banco de teste é GLOBAL e persiste o estado errado entre execuções).
 */
const SEEDED_ACTION: Readonly<Record<string, string>> = { ACC_MULTI_REGISTER_IP: 'signal', ACC_SHARED_INSTALLATION: 'case', DRV_SAFETY_ALERTS: 'case' };
async function resetRule(code: string): Promise<void> {
  await owner.query(`UPDATE risk_rules SET enabled = false, action = $2, threshold = NULL, window_hours = NULL, hold_hours = NULL WHERE code = $1`, [code, SEEDED_ACTION[code] ?? 'signal']);
}

async function signalsFor(ruleCode: string, subjectAccountId: string, windowStart: Date): Promise<{ id: string; case_id: string | null; observed_value: number; evidence: unknown }[]> {
  const result = await owner.query<{ id: string; case_id: string | null; observed_value: number; evidence: unknown }>(
    `SELECT id, case_id, observed_value, evidence FROM risk_signals WHERE rule_code = $1 AND subject_account_id = $2 AND window_start = $3`,
    [ruleCode, subjectAccountId, windowStart],
  );
  return result.rows;
}

async function openCaseFor(subjectAccountId: string): Promise<{ id: string; priority: string; signal_count: number } | null> {
  const result = await owner.query<{ id: string; priority: string; signal_count: number }>(
    `SELECT id, priority, signal_count FROM risk_cases WHERE subject_account_id = $1 AND status <> 'resolved'`,
    [subjectAccountId],
  );
  return result.rows[0] ?? null;
}

const currentFareVersion = async (): Promise<string> =>
  (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;

async function insertFareQuote(accountId: string): Promise<string> {
  const versionId = await currentFareVersion();
  const res = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, 'vuumbora', $3, $4, 'Midway Mall', $5, $6, 'Natal Shopping', 4200, 600, 1500, $7,
             clock_timestamp() + interval '300 seconds')
     RETURNING id`,
    [accountId, versionId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, 'a'.repeat(64)],
  );
  return res.rows[0]!.id;
}

/** Corrida mínima (sem avançar status) com motorista/veículo já atribuídos — só para dar FK a trip_safety_alerts. */
async function tripWithDriver(passengerId: string, driverId: string, vehicleId: string): Promise<string> {
  const fareQuoteId = await insertFareQuote(passengerId);
  const res = await owner.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, driver_id, vehicle_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, $2, $3, 'vuumbora', $4, 'Midway Mall', 'Av. Bernardo Vieira, 3775', $5, $6,
             'Natal Shopping', 'Av. Sen. Salgado Filho, 2234', $7, $8)
     RETURNING id`,
    [passengerId, driverId, vehicleId, fareQuoteId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
  return res.rows[0]!.id;
}

/** Motorista com conta e UM veículo — sem candidatura aprovada nem documentos (não é preciso para estas regras). */
async function driverWithVehicle(label: string): Promise<{ driverId: string; vehicleId: string }> {
  const driverId = await insertAccount(owner, 'driver', label);
  const email = (await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [driverId])).rows[0]!.email;
  await owner.query(
    `INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, $2, 'Natal', 'RN', 'approved')`,
    [email, `8499${digits(7)}`],
  );
  await owner.query(`SELECT * FROM link_driver_application($1, 'natal')`, [driverId]);
  const vehicle = await owner.query<{ id: string }>(
    `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`,
    [driverId, randomPlate()],
  );
  return { driverId, vehicleId: vehicle.rows[0]!.id };
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
});

after(async () => {
  // Devolve as regras ao estado semeado pela 0051 (desligadas): outros arquivos de teste — e a varredura
  // real do trabalhador — não devem herdar `enabled=true` só porque este arquivo rodou antes.
  for (const code of ['ACC_MULTI_REGISTER_IP', 'ACC_SHARED_INSTALLATION', 'DRV_SAFETY_ALERTS']) {
    await resetRule(code);
  }
  await owner.end();
  await shutdown();
});

describe('assertSafeEvidence (AF9): o montador de evidência', () => {
  test('aceita números finitos, UUID e lista de UUID', () => {
    assert.doesNotThrow(() => assertSafeEvidence({ count: 3, relatedId: randomUUID(), relatedIds: [randomUUID(), randomUUID()] }));
  });

  test('recusa texto livre', () => {
    assert.throws(() => assertSafeEvidence({ note: 'o motorista pareceu suspeito' }));
  });

  test('recusa algo no formato de ip_hash (64 hex, não é UUID)', () => {
    assert.throws(() => assertSafeEvidence({ ip: 'a'.repeat(64) }));
  });

  test('recusa número não finito e objeto aninhado', () => {
    assert.throws(() => assertSafeEvidence({ count: Number.NaN }));
    assert.throws(() => assertSafeEvidence({ nested: { a: 1 } }));
  });

  test('recusa lista com item que não é UUID', () => {
    assert.throws(() => assertSafeEvidence({ relatedIds: [randomUUID(), 'não-é-uuid'] }));
  });
});

describe('regra desligada (AF8): zero sinal, mesmo com dado que bateria o limiar', () => {
  test('ACC_MULTI_REGISTER_IP desligada não grava nada', async () => {
    await resetRule('ACC_MULTI_REGISTER_IP');
    const a = await insertAccount(owner, 'passenger', 'af8-a');
    const b = await insertAccount(owner, 'passenger', 'af8-b');
    const now = new Date('2026-12-01T09:00:00Z');
    await owner.query(
      `INSERT INTO access_log (event, account_id, ip_hash, occurred_at) VALUES ('register', $1, $3, $4), ('register', $2, $3, $4)`,
      [a, b, freshIpHash(), now],
    );
    const { log } = recorder();
    const report = await runRiskSweep({ pool, log }, { now });
    assert.equal(report.ran, true);
    assert.deepEqual(await signalsFor('ACC_MULTI_REGISTER_IP', a, new Date('2026-12-01T09:00:00Z')), []);
  });
});

describe('ACC_MULTI_REGISTER_IP (action=signal): idempotência da janela (AF1)', () => {
  test('3 contas do mesmo ip na janela geram 1 sinal cada; rodar de novo na MESMA janela não duplica, e não abre caso', async () => {
    await setRule('ACC_MULTI_REGISTER_IP', { enabled: true, threshold: 3, windowHours: 1 });
    const now = new Date('2026-12-02T08:00:00Z'); // hora cheia: alinha exatamente ao início do bucket de 1h
    const [a, b, c] = await Promise.all([
      insertAccount(owner, 'passenger', 'ip-a'),
      insertAccount(owner, 'passenger', 'ip-b'),
      insertAccount(owner, 'driver', 'ip-c'),
    ]);
    await owner.query(
      `INSERT INTO access_log (event, account_id, ip_hash, occurred_at) VALUES
         ('register', $1, $4, $5), ('register', $2, $4, $5), ('register', $3, $4, $5)`,
      [a, b, c, freshIpHash(), now],
    );

    const { log } = recorder();
    const first = await runRiskSweep({ pool, log }, { now });
    assert.equal(first.ran, true);

    for (const subject of [a, b, c]) {
      const rows = await signalsFor('ACC_MULTI_REGISTER_IP', subject, now);
      assert.equal(rows.length, 1, `esperava 1 sinal para ${subject}`);
      assert.equal(rows[0]!.observed_value, 3);
      assert.equal(rows[0]!.case_id, null, 'action=signal nunca abre caso');
    }
    assert.equal(await openCaseFor(a), null);

    // Mesma janela de novo: nenhum sinal novo (UNIQUE absorve via ON CONFLICT DO NOTHING).
    const second = await runRiskSweep({ pool, log }, { now });
    assert.equal(second.ran, true);
    for (const subject of [a, b, c]) {
      assert.equal((await signalsFor('ACC_MULTI_REGISTER_IP', subject, now)).length, 1);
    }
  });
});

describe('ACC_SHARED_INSTALLATION (action=case): abre caso, e o alimenta numa janela seguinte', () => {
  test('2 contas com o mesmo installation_id abrem 1 caso cada (signal_count=1); na janela seguinte, o caso é ALIMENTADO (signal_count=2), nunca duplicado', async () => {
    await setRule('ACC_SHARED_INSTALLATION', { enabled: true, threshold: 2, windowHours: 1 });
    const installationId = `shared-${randomUUID()}`;
    const a = await insertAccount(owner, 'passenger', 'dev-a');
    const b = await insertAccount(owner, 'driver', 'dev-b');

    const windowOne = new Date('2026-12-03T06:00:00Z');
    await owner.query(
      `INSERT INTO devices (account_id, installation_id, platform, last_seen_at) VALUES ($1, $3, 'android', $4), ($2, $3, 'ios', $4)`,
      [a, b, installationId, windowOne],
    );
    const { log } = recorder();
    await runRiskSweep({ pool, log }, { now: windowOne });

    for (const subject of [a, b]) {
      assert.equal((await signalsFor('ACC_SHARED_INSTALLATION', subject, windowOne)).length, 1);
      const openCase = await openCaseFor(subject);
      assert.ok(openCase, `esperava caso aberto para ${subject}`);
      assert.equal(openCase!.signal_count, 1);
      assert.equal(openCase!.priority, 'normal');
    }
    const caseAId = (await openCaseFor(a))!.id;

    // Janela seguinte (2h depois, bucket de 1h diferente): os mesmos dois aparelhos continuam compartilhando o installation_id.
    const windowTwo = new Date('2026-12-03T08:00:00Z');
    await owner.query(`UPDATE devices SET last_seen_at = $2 WHERE account_id = ANY($1::uuid[])`, [[a, b], windowTwo]);
    await runRiskSweep({ pool, log }, { now: windowTwo });

    for (const subject of [a, b]) {
      assert.equal((await signalsFor('ACC_SHARED_INSTALLATION', subject, windowTwo)).length, 1, 'sinal NOVO na janela 2');
    }
    const caseAAfter = await openCaseFor(a);
    assert.equal(caseAAfter!.id, caseAId, 'é o MESMO caso (um caso aberto por sujeito), não um segundo');
    assert.equal(caseAAfter!.signal_count, 2, 'o sinal da janela 2 ALIMENTOU o caso (não abriu outro)');
  });
});

describe('trava consultiva (AF2): duas rodadas ao mesmo tempo, só uma varre', () => {
  test('rodada concorrente desiste sem gravar nada', async () => {
    const holder = await pool.connect();
    try {
      await holder.query(`SELECT pg_advisory_lock(hashtextextended('vuumbora:risk-sweep', 0))`);
      const { log, lines } = recorder();
      const report = await runRiskSweep({ pool, log }, { now: new Date('2026-12-01T00:00:00Z') });
      assert.equal(report.ran, false);
      assert.ok(lines.some((l) => l['event'] === 'risk_sweep_already_running'));
    } finally {
      await holder.query(`SELECT pg_advisory_unlock(hashtextextended('vuumbora:risk-sweep', 0))`);
      holder.release();
    }
  });
});

describe('DRV_SAFETY_ALERTS: é segurança, não fraude — abre caso de prioridade ALTA', () => {
  test('2 alertas de passageiros distintos contra o mesmo motorista abrem caso priority=high', async () => {
    await setRule('DRV_SAFETY_ALERTS', { enabled: true, threshold: 2, windowHours: 1 });
    const { driverId, vehicleId } = await driverWithVehicle('sos');
    const passenger1 = await insertAccount(owner, 'passenger', 'sos-p1');
    const passenger2 = await insertAccount(owner, 'passenger', 'sos-p2');
    const trip1 = await tripWithDriver(passenger1, driverId, vehicleId);
    const trip2 = await tripWithDriver(passenger2, driverId, vehicleId);

    // trip_safety_alerts_guard (0029) SEMPRE grava `NEW.created_at := now()` — nenhum valor explícito de
    // created_at sobrevive ao INSERT (mesmo como dono). Por isso o teste usa o relógio REAL, não um
    // instante fixado, e prevê a janela a partir dele.
    await owner.query(
      `INSERT INTO trip_safety_alerts (trip_id, raised_by_role, raised_by_id) VALUES ($1, 'passenger', $2), ($3, 'passenger', $4)`,
      [trip1, passenger1, trip2, passenger2],
    );
    const now = new Date();
    const windowStart = bucketStart(now, 1);

    const { log } = recorder();
    await runRiskSweep({ pool, log }, { now });

    const signals = await signalsFor('DRV_SAFETY_ALERTS', driverId, windowStart);
    assert.equal(signals.length, 1);
    assert.equal(signals[0]!.observed_value, 2);
    const openCase = await openCaseFor(driverId);
    assert.ok(openCase);
    assert.equal(openCase!.priority, 'high', 'DRV_SAFETY_ALERTS sempre abre caso de prioridade alta (§A1)');
  });
});

describe('A3 (§A3, "Criar a contenção de verdade"): action=hold grava risk_holds, sem acumular', () => {
  test('passageiro ganha no_new_trips, motorista ganha no_new_offers; rodar de novo na MESMA janela não duplica a contenção', async () => {
    await setRule('ACC_SHARED_INSTALLATION', { enabled: true, action: 'hold', threshold: 2, windowHours: 1, holdHours: 24 });
    const installationId = `hold-${randomUUID()}`;
    const passenger = await insertAccount(owner, 'passenger', 'hold-pax');
    const driver = await insertAccount(owner, 'driver', 'hold-drv');
    const windowOne = new Date('2026-12-04T05:00:00Z');
    await owner.query(
      `INSERT INTO devices (account_id, installation_id, platform, last_seen_at) VALUES ($1, $3, 'android', $4), ($2, $3, 'ios', $4)`,
      [passenger, driver, installationId, windowOne],
    );

    const { log } = recorder();
    const first = await runRiskSweep({ pool, log }, { now: windowOne });
    assert.equal(first.holdsCreated, 2, 'uma contenção por sujeito nesta primeira rodada');

    const paxHolds = await holdsFor(passenger);
    assert.equal(paxHolds.length, 1);
    assert.equal(paxHolds[0]!.kind, 'no_new_trips');
    assert.equal(paxHolds[0]!.rule_code, 'ACC_SHARED_INSTALLATION');
    assert.equal(paxHolds[0]!.released_at, null);
    assert.ok(paxHolds[0]!.expires_at.getTime() > windowOne.getTime(), 'expira no futuro (now + hold_hours)');

    const drvHolds = await holdsFor(driver);
    assert.equal(drvHolds.length, 1);
    assert.equal(drvHolds[0]!.kind, 'no_new_offers');
    // Forçar offline quem já estava online (e driver_online_state_guard recusando ficar online de novo)
    // é provado contra o gatilho real em driver-presence-db.test.ts — aqui só a CRIAÇÃO da contenção.

    // Janela seguinte: o dispositivo continua compartilhado, o caso é ALIMENTADO de novo — mas a contenção
    // já vigente não deve ganhar uma segunda linha.
    const windowTwo = new Date('2026-12-04T07:00:00Z');
    await owner.query(`UPDATE devices SET last_seen_at = $2 WHERE account_id = ANY($1::uuid[])`, [[passenger, driver], windowTwo]);
    const second = await runRiskSweep({ pool, log }, { now: windowTwo });
    assert.equal(second.holdsCreated, 0, 'contenção já vigente: a segunda rodada não acumula outra');
    assert.equal((await holdsFor(passenger)).length, 1);
    assert.equal((await holdsFor(driver)).length, 1);
  });

  test('contenção VENCIDA (não liberada) permite nova contenção na próxima rodada', async () => {
    await setRule('ACC_SHARED_INSTALLATION', { enabled: true, action: 'hold', threshold: 2, windowHours: 1, holdHours: 1 });
    const installationId = `hold-expired-${randomUUID()}`;
    const passenger = await insertAccount(owner, 'passenger', 'hold-pax-exp');
    const driver = await insertAccount(owner, 'driver', 'hold-drv-exp');
    const windowOne = new Date('2026-12-04T09:00:00Z');
    await owner.query(
      `INSERT INTO devices (account_id, installation_id, platform, last_seen_at) VALUES ($1, $3, 'android', $4), ($2, $3, 'ios', $4)`,
      [passenger, driver, installationId, windowOne],
    );
    const { log } = recorder();
    await runRiskSweep({ pool, log }, { now: windowOne });
    assert.equal((await holdsFor(passenger)).length, 1);
    // `hold_hours=1` a partir de `windowOne` (09:00) expira em 10:00 — ANTES da rodada seguinte (11:00),
    // sem precisar envelhecer nada à mão. "Vencida, ninguém liberou" é um estado válido por conta própria
    // (§A3.4: expirar não exige ninguém) — é exatamente esta passagem do tempo que prova isso.

    const windowTwo = new Date('2026-12-04T11:00:00Z');
    await owner.query(`UPDATE devices SET last_seen_at = $2 WHERE account_id = ANY($1::uuid[])`, [[passenger, driver], windowTwo]);
    const second = await runRiskSweep({ pool, log }, { now: windowTwo });
    // As DUAS contenções da primeira rodada venceram às 10:00 (windowOne + hold_hours=1) — nenhuma delas
    // impede uma contenção NOVA às 11:00 (AF6: vencida, ninguém liberou, mesmo assim volta sozinha).
    assert.equal(second.holdsCreated, 2, 'nenhuma contenção vencida impede uma contenção NOVA');
    assert.equal((await holdsFor(passenger)).length, 2);
    assert.equal((await holdsFor(driver)).length, 2);
  });
});
