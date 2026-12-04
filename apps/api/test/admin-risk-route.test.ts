/**
 * Casos do antifraude pelo painel — fases A2+A3 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §A2/§A3/§A6)
 * contra o Postgres REAL, com o app conectando como o papel restrito `vuumbora_api` (mesmo padrão de
 * `admin-privacy-request-route.test.ts`). Foco: papel, validação, filtro/paginação da fila, o detalhe
 * (sujeito + sinais + contenções), a concorrência otimista, a integração do `resolve` com
 * `blockPassenger`/`suspend` (efeito, `own_registration`, liberação de contenção vigente e as DUAS trilhas
 * em `admin_audit_log`: `risk_case.resolved` + `passenger.blocked`/`driver.suspended`), abrir caso à mão
 * (`POST /risk/cases`), assumir (`POST /risk/cases/:id/assign`) e liberar contenção isolada
 * (`POST /risk/holds/:id/release` — inclusive a prova de que soltar NÃO devolve o motorista ao ar sozinho).
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { AdminRole } from '../src/domain/admin.js';
import { prepararBanco } from '../src/migrate.js';
import { ADMIN_RISK_ROUTE_ERRORS } from '../src/routes/admin-risk-route.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
const SCRUB_HASH = `$2b$04$${'x'.repeat(53)}`;
let app: FastifyInstance;

interface Session { readonly id: string; readonly email: string; readonly cookie: string; readonly csrf: string }

async function session(role: AdminRole, email = `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<Session> {
  const created = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, email, SCRUB_HASH, role],
  );
  const id = created.rows[0]!.id;
  const grant = await startAdminSession(pool, { id, name: `Admin ${role}`, email, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'teste' });
  return { id, email, cookie: grant.rawToken, csrf: grant.csrfToken };
}

const key = () => randomUUID();
const get = (s: Session, url: string) => send(app, 'GET', url, { cookie: s.cookie });
const post = (s: Session, url: string, body: unknown = {}, idempotencyKey: string | null = key()) =>
  send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body, headers: idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey } });

function assertRefused(reply: { status: number; body: any }, code: keyof typeof ADMIN_RISK_ROUTE_ERRORS | 'forbidden' | 'csrf_token_invalid'): void {
  const status = code === 'forbidden' || code === 'csrf_token_invalid' ? 403 : ADMIN_RISK_ROUTE_ERRORS[code].status;
  assert.equal(reply.status, status, `esperado ${status} ${code}, veio ${reply.status} ${JSON.stringify(reply.body)}`);
  assert.equal(reply.body?.error?.code, code, JSON.stringify(reply.body));
}

const auditRow = async (action: string, targetId: string) =>
  (await owner.query<{ admin_id: string; target_type: string; after: Record<string, unknown> }>(
    `SELECT admin_id, target_type, after FROM admin_audit_log WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC LIMIT 1`,
    [action, targetId],
  )).rows[0];
const auditCount = async (action: string, targetId: string) =>
  Number((await owner.query<{ n: string }>(`SELECT count(*)::text AS n FROM admin_audit_log WHERE action = $1 AND target_id = $2`, [action, targetId])).rows[0]!.n);

const newPassenger = () => insertAccount(owner, 'passenger', 'passageiro-risco');

/** Motorista com `drivers` vinculado (sem documentos — não é necessário para suspender). */
async function newDriver(): Promise<string> {
  const id = await insertAccount(owner, 'driver', 'motorista-risco');
  const email = (await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [id])).rows[0]!.email;
  await owner.query(
    `INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`,
    [email],
  );
  assert.equal((await pool.query<{ result: string }>(`SELECT result FROM link_driver_application($1, 'natal')`, [id])).rows[0]!.result, 'linked');
  return id;
}

interface CaseFixture { readonly id: string; readonly subjectAccountId: string }

async function openCase(subjectAccountId: string, subjectKind: 'passenger' | 'driver', priority: 'normal' | 'high' = 'normal'): Promise<CaseFixture> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO risk_cases (subject_account_id, subject_kind, priority, last_signal_at, signal_count) VALUES ($1, $2, $3, now(), 1) RETURNING id`,
    [subjectAccountId, subjectKind, priority],
  );
  return { id: result.rows[0]!.id, subjectAccountId };
}

async function addSignal(caseFixture: CaseFixture, ruleCode: string, evidence: Record<string, unknown> = { count: 3 }): Promise<string> {
  const windowStart = new Date(Date.now() - 3_600_000 - Math.floor(Math.random() * 1_000_000));
  const windowEnd = new Date(windowStart.getTime() + 3_600_000);
  const result = await pool.query<{ id: string }>(
    `INSERT INTO risk_signals (rule_code, subject_account_id, window_start, window_end, observed_value, threshold_applied, evidence, case_id)
     VALUES ($1, $2, $3, $4, 5, 3, $5::jsonb, $6) RETURNING id`,
    [ruleCode, caseFixture.subjectAccountId, windowStart, windowEnd, JSON.stringify(evidence), caseFixture.id],
  );
  return result.rows[0]!.id;
}

async function addHold(caseFixture: CaseFixture, kind: 'no_new_trips' | 'no_new_offers' = 'no_new_trips'): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO risk_holds (case_id, subject_account_id, kind, rule_code, starts_at, expires_at)
     VALUES ($1, $2, $3, 'ACC_SHARED_INSTALLATION', now(), now() + interval '2 hours') RETURNING id`,
    [caseFixture.id, caseFixture.subjectAccountId, kind],
  );
  return result.rows[0]!.id;
}

let operacao: Session;
let dono: Session;
let suporte: Session;
let revisor: Session;

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  app = await buildApp({});
  await app.ready();
  operacao = await session('operacao');
  dono = await session('dono');
  suporte = await session('suporte');
  revisor = await session('revisor_documentos');
});

after(async () => {
  await app.close();
  await owner.end();
  await shutdown();
});

// ---------------------------------------------------------------------------------------------------------------------

describe('papéis', () => {
  test('suporte e revisor_documentos: 403 forbidden na fila, no detalhe, ao abrir/assumir/resolver caso e ao liberar contenção (§A6: só dono/operacao têm a rota)', async () => {
    const someId = randomUUID();
    for (const s of [suporte, revisor]) {
      assertRefused(await get(s, `/risk/cases`), 'forbidden');
      assertRefused(await get(s, `/risk/cases/${someId}`), 'forbidden');
      assertRefused(await post(s, `/risk/cases`, { subjectAccountId: someId, note: 'Denúncia recebida por e-mail hoje.' }), 'forbidden');
      assertRefused(await post(s, `/risk/cases/${someId}/assign`), 'forbidden');
      assertRefused(await post(s, `/risk/cases/${someId}/resolve`, { resolution: 'dismissed', note: 'Falso positivo confirmado.', expectedVersion: 1 }), 'forbidden');
      assertRefused(await post(s, `/risk/holds/${someId}/release`, { note: 'Contenção liberada em teste.' }), 'forbidden');
    }
  });

  test('sem CSRF: 403 csrf_token_invalid em toda mutação', async () => {
    const someId = randomUUID();
    for (const [url, body] of [
      [`/risk/cases`, { subjectAccountId: someId, note: 'Denúncia recebida por e-mail hoje.' }],
      [`/risk/cases/${someId}/assign`, {}],
      [`/risk/cases/${someId}/resolve`, { resolution: 'dismissed', note: 'Falso positivo confirmado.', expectedVersion: 1 }],
      [`/risk/holds/${someId}/release`, { note: 'Contenção liberada em teste.' }],
    ] as const) {
      const res = await send(app, 'POST', url, { cookie: operacao.cookie, body, headers: { 'idempotency-key': key() } });
      assertRefused(res, 'csrf_token_invalid');
    }
  });
});

describe('GET /risk/cases', () => {
  test('filtra por subjectKind/priority/status e audita risk_case.listed', async () => {
    const passenger = await newPassenger();
    const highCase = await openCase(passenger, 'passenger', 'high');
    await addSignal(highCase, 'PAX_QUOTE_FLOOD');

    const reply = await get(operacao, `/risk/cases?subjectKind=passenger&priority=high&status=open&limit=50`);
    assert.equal(reply.status, 200);
    const item = reply.body.data.items.find((i: { id: string }) => i.id === highCase.id);
    assert.ok(item, 'o caso recém-aberto aparece no filtro');
    assert.equal(item.subjectKind, 'passenger');
    assert.equal(item.priority, 'high');
    assert.equal(item.signalCount, 1);
    assert.equal(item.subjectAccountId, passenger);
    // Lista NUNCA traz e-mail/nome (só o detalhe) — mesmo padrão da fila LGPD.
    assert.equal(item.email, undefined);

    const auditAny = (await owner.query<{ after: Record<string, unknown> }>(
      `SELECT after FROM admin_audit_log WHERE action = 'risk_case.listed' ORDER BY created_at DESC LIMIT 1`,
    )).rows[0];
    assert.ok(auditAny, 'a listagem grava admin_audit_log (CR-09)');
  });

  test('400 invalid_query com status desconhecido; 400 invalid_cursor com cursor adulterado', async () => {
    assertRefused(await get(operacao, `/risk/cases?status=forjado`), 'invalid_query');
    assertRefused(await get(operacao, `/risk/cases?cursor=${'x'.repeat(10)}`), 'invalid_cursor');
  });
});

describe('GET /risk/cases/:id', () => {
  test('404 not_found; 200 com sujeito, sinais e contenções, sem cache, auditado', async () => {
    assertRefused(await get(operacao, `/risk/cases/${randomUUID()}`), 'not_found');

    const driver = await newDriver();
    const caseFixture = await openCase(driver, 'driver', 'high');
    await addSignal(caseFixture, 'DRV_SAFETY_ALERTS', { distinctAlertRaiserCount: 2 });
    const holdId = await addHold(caseFixture);

    const reply = await get(operacao, `/risk/cases/${caseFixture.id}`);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers['cache-control'], 'no-store');
    assert.equal(reply.body.data.subjectKind, 'driver');
    assert.equal(reply.body.data.subject.accountType, 'driver');
    assert.equal(reply.body.data.subject.driverStatus, 'pending');
    assert.equal(reply.body.data.signals.length, 1);
    assert.equal(reply.body.data.signals[0].ruleCode, 'DRV_SAFETY_ALERTS');
    assert.deepEqual(reply.body.data.signals[0].evidence, { distinctAlertRaiserCount: 2 });
    assert.equal(reply.body.data.holds.length, 1);
    assert.equal(reply.body.data.holds[0].id, holdId);
    assert.equal(reply.body.data.holds[0].releasedAt, null);

    assert.equal(await auditCount('risk_case.viewed', caseFixture.id), 1);
  });
});

describe('POST /risk/cases (abrir à mão)', () => {
  test('400 idempotency_key_required; 400 validation_failed; 404 not_found', async () => {
    const passenger = await newPassenger();
    assertRefused(await post(operacao, `/risk/cases`, { subjectAccountId: passenger, note: 'Denúncia recebida por e-mail hoje.' }, null), 'idempotency_key_required');
    for (const body of [
      { subjectAccountId: 'não é uuid', note: 'Denúncia recebida por e-mail hoje.' },
      { subjectAccountId: passenger, note: 'curta' },
      { subjectAccountId: passenger, note: 'x'.repeat(501) },
      { subjectAccountId: passenger, note: 'Nota com\u0007sino no meio disso aqui.' },
    ]) {
      assertRefused(await post(operacao, `/risk/cases`, body), 'validation_failed');
    }
    assertRefused(await post(operacao, `/risk/cases`, { subjectAccountId: randomUUID(), note: 'Denúncia recebida por e-mail hoje.' }), 'not_found');
  });

  test('200: abre caso com opened_by do admin, status open, prioridade normal e grava risk_case.opened_manually com a nota', async () => {
    const passenger = await newPassenger();
    const reply = await post(operacao, `/risk/cases`, { subjectAccountId: passenger, note: 'Denúncia recebida por e-mail hoje.' });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.subjectAccountId, passenger);
    assert.equal(reply.body.data.subjectKind, 'passenger');
    assert.equal(reply.body.data.status, 'open');
    assert.equal(reply.body.data.priority, 'normal');
    assert.equal(reply.body.data.openedBy, operacao.id);
    assert.equal(reply.body.data.version, 1);

    const row = await owner.query(`SELECT opened_by, status FROM risk_cases WHERE id = $1`, [reply.body.data.id]);
    assert.equal(row.rows[0]!.opened_by, operacao.id, 'nunca NULL — diferente da varredura');
    const audit = await auditRow('risk_case.opened_manually', reply.body.data.id);
    assert.ok(audit);
    assert.equal(audit.after['note'], 'Denúncia recebida por e-mail hoje.');
  });

  test('409 case_already_open com o id do caso existente (um sujeito só tem um caso não resolvido)', async () => {
    const driver = await newDriver();
    const existing = await openCase(driver, 'driver');
    const reply = await post(operacao, `/risk/cases`, { subjectAccountId: driver, note: 'Segunda denúncia, mesmo motorista hoje.' });
    assertRefused(reply, 'case_already_open');
    assert.equal(reply.body.error.caseId, existing.id);
  });

  test('idempotência: mesma chave + mesmo pedido devolve o MESMO caso (sem duplicar); mesma chave com outro conteúdo dá idempotency_key_reused', async () => {
    const passenger = await newPassenger();
    const idemKey = key();
    const body = { subjectAccountId: passenger, note: 'Denúncia de teste de replay aqui.' };

    const first = await post(operacao, `/risk/cases`, body, idemKey);
    assert.equal(first.status, 200, JSON.stringify(first.body));

    const replay = await post(operacao, `/risk/cases`, body, idemKey);
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.deepEqual(replay.body.data, first.body.data);
    assert.equal(
      Number((await owner.query<{ n: string }>(`SELECT count(*)::text AS n FROM risk_cases WHERE subject_account_id = $1`, [passenger])).rows[0]!.n),
      1,
      'replay não abre um segundo caso',
    );

    const reused = await post(operacao, `/risk/cases`, { ...body, note: 'Conteúdo diferente desta vez.' }, idemKey);
    assertRefused(reused, 'idempotency_key_reused');
  });
});

describe('POST /risk/cases/:id/assign', () => {
  test('404 not_found; 409 case_already_resolved', async () => {
    assertRefused(await post(operacao, `/risk/cases/${randomUUID()}/assign`), 'not_found');

    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    await post(dono, `/risk/cases/${caseFixture.id}/resolve`, { resolution: 'dismissed', note: 'Encerrado antes do assign.', expectedVersion: 1 });
    assertRefused(await post(operacao, `/risk/cases/${caseFixture.id}/assign`), 'case_already_resolved');
  });

  test('200: assume para si, move open → in_review e audita risk_case.assigned (before/after)', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    const reply = await post(operacao, `/risk/cases/${caseFixture.id}/assign`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.assignedTo, operacao.id);
    assert.equal(reply.body.data.version, 2);

    const row = await owner.query(`SELECT status, assigned_to FROM risk_cases WHERE id = $1`, [caseFixture.id]);
    assert.equal(row.rows[0]!.status, 'in_review');
    assert.equal(row.rows[0]!.assigned_to, operacao.id);
    const audit = await auditRow('risk_case.assigned', caseFixture.id);
    assert.ok(audit);
    assert.equal(audit.after['assignedTo'], operacao.id);
    assert.equal(audit.after['status'], 'in_review');
  });

  test('reivindicar de outro admin sobrescreve o responsável (claim, não exclusividade)', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    await post(operacao, `/risk/cases/${caseFixture.id}/assign`);
    const second = await post(dono, `/risk/cases/${caseFixture.id}/assign`);
    assert.equal(second.body.data.assignedTo, dono.id);
    assert.equal((await owner.query(`SELECT assigned_to FROM risk_cases WHERE id = $1`, [caseFixture.id])).rows[0]!.assigned_to, dono.id);
  });

  test('idempotência: mesma chave + mesmo admin não reassume de novo (replay); mesma chave usada por OUTRO admin dá idempotency_key_reused', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    const idemKey = key();

    const first = await post(operacao, `/risk/cases/${caseFixture.id}/assign`, {}, idemKey);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.version, 2);

    const replay = await post(operacao, `/risk/cases/${caseFixture.id}/assign`, {}, idemKey);
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.deepEqual(replay.body.data, first.body.data, 'replay não bate a versão de novo');

    const reused = await post(dono, `/risk/cases/${caseFixture.id}/assign`, {}, idemKey);
    assertRefused(reused, 'idempotency_key_reused');
  });
});

describe('POST /risk/holds/:id/release', () => {
  test('404 not_found; 400 validation_failed', async () => {
    assertRefused(await post(operacao, `/risk/holds/${randomUUID()}/release`, { note: 'Contenção liberada em teste.' }), 'not_found');

    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    const holdId = await addHold(caseFixture);
    assertRefused(await post(operacao, `/risk/holds/${holdId}/release`, { note: 'curta' }), 'validation_failed');
  });

  test('200: libera com release_reason cleared, released_by do admin, audita risk_hold.released — e NÃO devolve o motorista ao ar sozinho', async () => {
    const driver = await newDriver();
    const caseFixture = await openCase(driver, 'driver');
    const holdId = await addHold(caseFixture, 'no_new_offers');
    // Simula o estado que a 0053 (`risk_holds_force_driver_offline`) deixaria: motorista já fora do ar.
    await owner.query(`INSERT INTO driver_online_state (driver_id, online, offline_reason) VALUES ($1, FALSE, 'under_review')`, [driver]);

    const reply = await post(operacao, `/risk/holds/${holdId}/release`, { note: 'Contenção liberada em teste.' });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.caseId, caseFixture.id);
    assert.equal(reply.body.data.releaseReason, 'cleared');
    assert.equal(reply.body.data.releasedBy, operacao.id);

    const hold = await owner.query(`SELECT released_at, released_by, release_reason FROM risk_holds WHERE id = $1`, [holdId]);
    assert.ok(hold.rows[0]!.released_at);
    assert.equal(hold.rows[0]!.release_reason, 'cleared');
    assert.equal(hold.rows[0]!.released_by, operacao.id);

    const state = await owner.query(`SELECT online, offline_reason FROM driver_online_state WHERE driver_id = $1`, [driver]);
    assert.equal(state.rows[0]!.online, false, 'liberar a contenção não liga o motorista de volta sozinho');
    assert.equal(state.rows[0]!.offline_reason, 'under_review', 'o motivo só muda quando o motorista pedir para ficar online de novo, pelo app');

    const audit = await auditRow('risk_hold.released', holdId);
    assert.ok(audit);
    assert.equal(audit.after['note'], 'Contenção liberada em teste.');
  });

  test('409 hold_already_released ao repetir com chave diferente', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    const holdId = await addHold(caseFixture);
    const first = await post(operacao, `/risk/holds/${holdId}/release`, { note: 'Primeira liberação de teste.' });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assertRefused(await post(operacao, `/risk/holds/${holdId}/release`, { note: 'Segunda tentativa, outra nota.' }), 'hold_already_released');
  });

  test('idempotência: mesma chave + mesma nota devolve a MESMA resposta (replay); mesma chave com nota diferente dá idempotency_key_reused', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    const holdId = await addHold(caseFixture);
    const idemKey = key();
    const body = { note: 'Nota de teste de replay da liberação.' };

    const first = await post(operacao, `/risk/holds/${holdId}/release`, body, idemKey);
    assert.equal(first.status, 200, JSON.stringify(first.body));

    const replay = await post(operacao, `/risk/holds/${holdId}/release`, body, idemKey);
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.deepEqual(replay.body.data, first.body.data);

    const reused = await post(operacao, `/risk/holds/${holdId}/release`, { note: 'Nota diferente desta vez aqui.' }, idemKey);
    assertRefused(reused, 'idempotency_key_reused');
  });
});

describe('POST /risk/cases/:id/resolve', () => {
  test('400 idempotency_key_required; 400 validation_failed; 404 not_found', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    assertRefused(await post(operacao, `/risk/cases/${caseFixture.id}/resolve`, { resolution: 'dismissed', note: 'Falso positivo confirmado.', expectedVersion: 1 }, null), 'idempotency_key_required');
    for (const body of [
      { resolution: 'forjado', note: 'Falso positivo confirmado.', expectedVersion: 1 },
      { resolution: 'dismissed', note: 'curto', expectedVersion: 1 },
      { resolution: 'dismissed', note: 'x'.repeat(501), expectedVersion: 1 },
      { resolution: 'dismissed', note: 'Motivo com\u0007sino no meio disso aqui.', expectedVersion: 1 },
      { resolution: 'dismissed', note: 'Falso positivo confirmado.', expectedVersion: 0 },
      { resolution: 'dismissed', note: 'Falso positivo confirmado.', expectedVersion: 1.5 },
    ]) {
      assertRefused(await post(operacao, `/risk/cases/${caseFixture.id}/resolve`, body), 'validation_failed');
    }
    assertRefused(await post(operacao, `/risk/cases/${randomUUID()}/resolve`, { resolution: 'dismissed', note: 'Falso positivo confirmado.', expectedVersion: 1 }), 'not_found');
  });

  test('409 case_conflict com expectedVersion desatualizada', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    assertRefused(await post(operacao, `/risk/cases/${caseFixture.id}/resolve`, { resolution: 'dismissed', note: 'Falso positivo confirmado.', expectedVersion: 2 }), 'case_conflict');
  });

  test('409 resolution_not_applicable: blocked em motorista e suspended em passageiro', async () => {
    const passenger = await newPassenger();
    const passengerCase = await openCase(passenger, 'passenger');
    assertRefused(await post(operacao, `/risk/cases/${passengerCase.id}/resolve`, { resolution: 'suspended', note: 'Motivo válido de teste aqui.', expectedVersion: 1 }), 'resolution_not_applicable');

    const driver = await newDriver();
    const driverCase = await openCase(driver, 'driver');
    assertRefused(await post(operacao, `/risk/cases/${driverCase.id}/resolve`, { resolution: 'blocked', note: 'Motivo válido de teste aqui.', expectedVersion: 1 }), 'resolution_not_applicable');
  });

  test('403 own_registration propagado do blockPassenger quando o admin é o próprio passageiro', async () => {
    const passenger = await newPassenger();
    const email = (await owner.query<{ email: string }>(`SELECT email FROM accounts WHERE id = $1`, [passenger])).rows[0]!.email;
    const self = await session('operacao', email);
    const caseFixture = await openCase(passenger, 'passenger');
    assertRefused(await post(self, `/risk/cases/${caseFixture.id}/resolve`, { resolution: 'blocked', note: 'Motivo válido de teste aqui.', expectedVersion: 1 }), 'own_registration');
  });

  test('200 dismissed: resolve sem efeito sobre a conta, grava risk_case.resolved e repetir devolve case_already_resolved (sem duplicar)', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    const reply = await post(operacao, `/risk/cases/${caseFixture.id}/resolve`, { resolution: 'dismissed', note: 'Falso positivo confirmado em teste.', expectedVersion: 1 });
    assert.equal(reply.status, 200);
    assert.equal(reply.body.data.status, 'resolved');
    assert.equal(reply.body.data.resolution, 'dismissed');
    assert.equal(reply.body.data.version, 2);
    assert.equal((await owner.query(`SELECT status FROM accounts WHERE id = $1`, [passenger])).rows[0]!.status, 'active', 'dismissed não toca a conta');
    assert.equal(await auditCount('risk_case.resolved', caseFixture.id), 1);

    assertRefused(await post(operacao, `/risk/cases/${caseFixture.id}/resolve`, { resolution: 'dismissed', note: 'Falso positivo confirmado em teste.', expectedVersion: 2 }), 'case_already_resolved');
    assert.equal(await auditCount('risk_case.resolved', caseFixture.id), 1, 'resolver de novo NÃO duplica a trilha');
  });

  test('achado do Órion: repetir com a MESMA Idempotency-Key devolve a MESMA resposta (replay); mesma chave com outro conteúdo dá idempotency_key_reused', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger');
    const idemKey = key();
    const body = { resolution: 'dismissed', note: 'Falso positivo, teste de replay.', expectedVersion: 1 };

    const first = await post(operacao, `/risk/cases/${caseFixture.id}/resolve`, body, idemKey);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(await auditCount('risk_case.resolved', caseFixture.id), 1);

    const replay = await post(operacao, `/risk/cases/${caseFixture.id}/resolve`, body, idemKey);
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.deepEqual(replay.body.data, first.body.data, 'a MESMA chave com o MESMO pedido devolve a MESMA resposta, não case_already_resolved');
    assert.equal(await auditCount('risk_case.resolved', caseFixture.id), 1, 'replay não duplica a trilha');

    const reused = await post(operacao, `/risk/cases/${caseFixture.id}/resolve`, { ...body, note: 'Conteúdo diferente desta vez.' }, idemKey);
    assertRefused(reused, 'idempotency_key_reused');
  });

  test('200 blocked: bloqueia a conta do passageiro, libera a contenção vigente e grava as DUAS trilhas', async () => {
    const passenger = await newPassenger();
    const caseFixture = await openCase(passenger, 'passenger', 'high');
    const holdId = await addHold(caseFixture);

    const reply = await post(dono, `/risk/cases/${caseFixture.id}/resolve`, { resolution: 'blocked', note: 'Reclamações recorrentes — teste A2.', expectedVersion: 1 });
    assert.equal(reply.status, 200);
    assert.equal(reply.body.data.resolution, 'blocked');

    const account = await owner.query(`SELECT status, blocked_by, block_reason FROM accounts WHERE id = $1`, [passenger]);
    assert.equal(account.rows[0]!.status, 'blocked');
    assert.equal(account.rows[0]!.blocked_by, dono.id, 'o autor do bloqueio é o admin do CASO, nunca um usuário do sistema');
    assert.equal(account.rows[0]!.block_reason, 'Reclamações recorrentes — teste A2.');

    assert.equal(await auditCount('risk_case.resolved', caseFixture.id), 1);
    assert.equal(await auditCount('passenger.blocked', passenger), 1);

    const hold = await owner.query(`SELECT released_at, released_by, release_reason FROM risk_holds WHERE id = $1`, [holdId]);
    assert.ok(hold.rows[0]!.released_at, 'resolve libera a contenção vigente do caso');
    assert.equal(hold.rows[0]!.released_by, dono.id);
    assert.equal(hold.rows[0]!.release_reason, 'cleared');
  });

  test('403 driver_suspend_role_required: operacao tem acesso à rota, mas não ao gatilho drivers_suspender_role do banco', async () => {
    const driver = await newDriver();
    const caseFixture = await openCase(driver, 'driver', 'high');
    assertRefused(await post(operacao, `/risk/cases/${caseFixture.id}/resolve`, { resolution: 'suspended', note: 'Alertas de segurança — teste A2.', expectedVersion: 1 }), 'driver_suspend_role_required');
    assert.equal((await owner.query(`SELECT status FROM drivers WHERE account_id = $1`, [driver])).rows[0]!.status, 'pending', 'nada foi suspenso');
  });

  test('200 suspended (dono — único papel com acesso à rota E ao gatilho drivers_suspender_role): suspende o motorista com autor do CASO', async () => {
    const driver = await newDriver();
    const caseFixture = await openCase(driver, 'driver', 'high');

    const reply = await post(dono, `/risk/cases/${caseFixture.id}/resolve`, { resolution: 'suspended', note: 'Alertas de segurança — teste A2.', expectedVersion: 1 });
    assert.equal(reply.status, 200);

    const row = await owner.query(`SELECT status, suspended_by, suspension_reason FROM drivers WHERE account_id = $1`, [driver]);
    assert.equal(row.rows[0]!.status, 'suspended');
    assert.equal(row.rows[0]!.suspended_by, dono.id);
    assert.equal(await auditCount('driver.suspended', driver), 1);
  });
});
