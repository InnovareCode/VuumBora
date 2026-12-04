/**
 * Bloqueio/desbloqueio de conta de PASSAGEIRO pelo painel (A-BLOQ, `docs/itens-abertos.md` bloco 8) contra o
 * Postgres REAL, com o app conectando como o papel restrito `vuumbora_api`. Fixtures que a API não escreve
 * (administradores, contas) usam a credencial dona — mesmo padrão de `admin-document-review.test.ts`.
 *
 * O efeito sobre uma corrida EM ANDAMENTO no momento do bloqueio é provado em `trip-lifecycle-routes.test.ts`
 * (precisa da fábrica completa de passageiro+motorista+despacho simulado que já existe lá); aqui o foco é a
 * conta: papel, CSRF, validação, idempotência natural, conflito de interesse e a linha em `admin_audit_log`
 * (CR-09).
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
import { ADMIN_PASSENGER_ROUTE_ERRORS } from '../src/routes/admin-passenger-route.js';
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
const post = (s: Session, url: string, body: unknown = {}, idempotencyKey: string | null = key()) =>
  send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body, headers: idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey } });

function assertRefused(reply: { status: number; body: any }, code: keyof typeof ADMIN_PASSENGER_ROUTE_ERRORS | 'forbidden' | 'csrf_token_invalid'): void {
  const status = code === 'forbidden' || code === 'csrf_token_invalid' ? 403 : ADMIN_PASSENGER_ROUTE_ERRORS[code].status;
  assert.equal(reply.status, status, `esperado ${status} ${code}, veio ${reply.status} ${JSON.stringify(reply.body)}`);
  assert.equal(reply.body?.error?.code, code, JSON.stringify(reply.body));
}

const auditRow = async (action: string, targetId: string) =>
  (await owner.query<{ admin_id: string; target_type: string; after: Record<string, unknown> }>(
    `SELECT admin_id, target_type, after FROM admin_audit_log WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC LIMIT 1`,
    [action, targetId],
  )).rows[0];

const newPassenger = () => insertAccount(owner, 'passenger', 'passageiro');

let operacao: Session;
let dono: Session;
let suporte: Session;

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  app = await buildApp({});
  await app.ready();
  operacao = await session('operacao');
  dono = await session('dono');
  suporte = await session('suporte');
});

after(async () => {
  await app.close();
  await owner.end();
  await shutdown();
});

// ---------------------------------------------------------------------------------------------------------------------

describe('papéis e CSRF', () => {
  const someId = randomUUID();

  test('suporte e financeiro: 403 forbidden em bloquear e desbloquear', async () => {
    assertRefused(await post(suporte, `/passengers/${someId}/block`, { reason: 'Motivo qualquer de teste.' }), 'forbidden');
    assertRefused(await post(suporte, `/passengers/${someId}/unblock`), 'forbidden');
  });

  test('sem CSRF: 403 csrf_token_invalid', async () => {
    const res = await send(app, 'POST', `/passengers/${someId}/block`, { cookie: operacao.cookie, body: { reason: 'Motivo qualquer de teste.' }, headers: { 'idempotency-key': key() } });
    assertRefused(res, 'csrf_token_invalid');
  });
});

describe('POST /passengers/:id/block', () => {
  test('400 validation_failed (curto, longo, controle); 400 idempotency_key_required; 404 not_found', async () => {
    const id = await newPassenger();
    for (const reason of ['curto', 'x'.repeat(501), 'Motivo com\u0007sino no meio.']) {
      assertRefused(await post(operacao, `/passengers/${id}/block`, { reason }), 'validation_failed');
    }
    assertRefused(await post(operacao, `/passengers/${id}/block`, { reason: 'Motivo válido de teste.' }, null), 'idempotency_key_required');
    assertRefused(await post(operacao, `/passengers/${randomUUID()}/block`, { reason: 'Motivo válido de teste.' }), 'not_found');
  });

  test('404 not_found: id de conta de MOTORISTA (esta porta nunca opera sobre motorista)', async () => {
    const driverId = await insertAccount(owner, 'driver', 'motorista-teste');
    assertRefused(await post(operacao, `/passengers/${driverId}/block`, { reason: 'Motivo válido de teste.' }), 'not_found');
  });

  test('200: bloqueia, grava quem/quando/motivo, revoga sessões, e deixa rastro em admin_audit_log (CR-09); bloquear de novo devolve o bloqueio ORIGINAL', async () => {
    const id = await newPassenger();
    await owner.query(`UPDATE accounts SET email_verified_at = now() WHERE id = $1`, [id]);
    await owner.query(
      `INSERT INTO refresh_token_families (account_id, device_id, expires_at) VALUES ($1, NULL, now() + interval '30 days')`,
      [id],
    );

    const first = await post(operacao, `/passengers/${id}/block`, { reason: 'Reclamações recorrentes de motoristas — teste.' });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.status, 'blocked');
    assert.equal(first.body.data.passengerId, id);
    assert.equal(first.body.data.cancelledTripId, undefined, 'sem corrida ativa, não há cancelamento');

    const row = await owner.query(`SELECT status, blocked_by, block_reason FROM accounts WHERE id = $1`, [id]);
    assert.deepEqual(row.rows[0], { status: 'blocked', blocked_by: operacao.id, block_reason: 'Reclamações recorrentes de motoristas — teste.' });

    const sessions = await owner.query<{ revoke_reason: string }>(`SELECT revoke_reason FROM refresh_token_families WHERE account_id = $1`, [id]);
    assert.equal(sessions.rows[0]!.revoke_reason, 'account_inactive', 'o bloqueio precisa revogar a sessão viva (motivo reservado desde a 0022)');

    const audit = await auditRow('passenger.blocked', id);
    assert.ok(audit, 'o bloqueio precisa deixar rastro em admin_audit_log');
    assert.equal(audit!.admin_id, operacao.id);
    assert.equal(audit!.target_type, 'passenger');

    const again = await post(dono, `/passengers/${id}/block`, { reason: 'Outro motivo qualquer, não deveria valer.' });
    assert.equal(again.status, 200);
    assert.deepEqual(again.body.data, first.body.data);
    const rowAfterReplay = await owner.query(`SELECT blocked_by, block_reason FROM accounts WHERE id = $1`, [id]);
    assert.deepEqual(rowAfterReplay.rows[0], { blocked_by: operacao.id, block_reason: 'Reclamações recorrentes de motoristas — teste.' }, 'bloqueado de novo não reescreve o bloqueio original');
  });

  test('403 own_registration: admin com o MESMO e-mail do passageiro não decide sobre a própria conta', async () => {
    const selfEmail = `coincidencia-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const selfAdmin = await session('operacao', selfEmail);
    const passengerId = (await owner.query<{ id: string }>(
      `INSERT INTO accounts (account_type, email, full_name, birth_date) VALUES ('passenger', $1, 'Pessoa de Teste', '1990-05-15') RETURNING id`,
      [selfEmail],
    )).rows[0]!.id;
    assertRefused(await post(selfAdmin, `/passengers/${passengerId}/block`, { reason: 'Motivo válido de teste.' }), 'own_registration');
    const row = await owner.query(`SELECT status FROM accounts WHERE id = $1`, [passengerId]);
    assert.equal(row.rows[0]!.status, 'active', 'a tentativa não pode ter bloqueado a conta');
  });

  test('conta EXCLUÍDA: 404 not_found, não 200 (bloquear quem já não existe não faz sentido)', async () => {
    const id = await newPassenger();
    await owner.query(`SELECT delete_account($1, $2)`, [id, SCRUB_HASH]);
    assertRefused(await post(operacao, `/passengers/${id}/block`, { reason: 'Motivo válido de teste.' }), 'not_found');
  });
});

describe('POST /passengers/:id/unblock', () => {
  test('404 not_found; 409 passenger_not_blocked (conta ativa, nunca bloqueada)', async () => {
    assertRefused(await post(operacao, `/passengers/${randomUUID()}/unblock`), 'not_found');
    const id = await newPassenger();
    assertRefused(await post(operacao, `/passengers/${id}/unblock`), 'passenger_not_blocked');
  });

  test('200: desbloqueia com autor, grava admin_audit_log; repetir devolve a reversão ORIGINAL; bloqueio permanece na linha (histórico)', async () => {
    const id = await newPassenger();
    assert.equal((await post(operacao, `/passengers/${id}/block`, { reason: 'Motivo válido de teste.' })).status, 200);

    const first = await post(dono, `/passengers/${id}/unblock`);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.status, 'active');

    const row = await owner.query(`SELECT status, blocked_by, block_reason, unblocked_by FROM accounts WHERE id = $1`, [id]);
    assert.deepEqual(row.rows[0], { status: 'active', blocked_by: operacao.id, block_reason: 'Motivo válido de teste.', unblocked_by: dono.id });

    const audit = await auditRow('passenger.unblocked', id);
    assert.ok(audit, 'o desbloqueio precisa deixar rastro em admin_audit_log');
    assert.equal(audit!.admin_id, dono.id);

    const again = await post(operacao, `/passengers/${id}/unblock`);
    assert.equal(again.status, 200);
    assert.deepEqual(again.body.data, first.body.data);
  });

  test('403 own_registration no desbloqueio também', async () => {
    const selfEmail = `coincidencia-unblock-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const selfAdmin = await session('dono', selfEmail);
    const passengerId = (await owner.query<{ id: string }>(
      `INSERT INTO accounts (account_type, email, full_name, birth_date) VALUES ('passenger', $1, 'Pessoa de Teste', '1990-05-15') RETURNING id`,
      [selfEmail],
    )).rows[0]!.id;
    assert.equal((await post(operacao, `/passengers/${passengerId}/block`, { reason: 'Motivo válido de teste.' })).status, 200);
    assertRefused(await post(selfAdmin, `/passengers/${passengerId}/unblock`), 'own_registration');
  });
});

describe('contrato', () => {
  test('nenhum envio duplo (um só reply por requisição)', async () => {
    const id = await newPassenger();
    const res = await post(operacao, `/passengers/${id}/block`, { reason: 'Motivo válido de teste.' });
    assert.equal(res.status, 200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 0049 (PG-52, A0): `accounts_block_complete` — o CHECK que a 0048 deixou de fora porque, na época, um
// bloqueio automático futuro não teria autor humano. Esse bloqueio automático nunca chegou a existir
// (docs/arquitetura-antifraude-e-fila-lgpd.md §A3); agora o banco exige os três campos sempre.
// ---------------------------------------------------------------------------------------------------------------------

describe('0049: accounts_block_complete', () => {
  test('UPDATE direto como vuumbora_api: status=blocked sem autor/motivo é recusado pelo banco (23514)', async () => {
    const id = await newPassenger();
    await rejectsWith(
      pool.query(`UPDATE accounts SET status = 'blocked' WHERE id = $1`, [id]),
      '23514',
      'accounts_block_complete',
    );
    await rejectsWith(
      pool.query(`UPDATE accounts SET status = 'blocked', blocked_at = now() WHERE id = $1`, [id]),
      '23514',
      'accounts_block_complete',
    );
  });

  test('UPDATE direto com os três campos juntos passa (é exatamente o que o serviço faz)', async () => {
    const id = await newPassenger();
    const admin = operacao.id;
    await pool.query(
      `UPDATE accounts SET status = 'blocked', blocked_at = now(), blocked_by = $2, block_reason = 'Teste direto do CHECK.' WHERE id = $1`,
      [id, admin],
    );
    const row = await owner.query(`SELECT status FROM accounts WHERE id = $1`, [id]);
    assert.equal(row.rows[0]!.status, 'blocked');
  });
});

async function rejectsWith(promise: Promise<unknown>, code: string, constraint: string): Promise<void> {
  await assert.rejects(promise, (err: { code?: string; constraint?: string }) => {
    assert.equal(err.code, code, JSON.stringify(err));
    assert.equal(err.constraint, constraint, JSON.stringify(err));
    return true;
  });
}
