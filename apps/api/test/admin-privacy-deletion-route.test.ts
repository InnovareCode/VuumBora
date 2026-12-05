/**
 * `POST /v1/admin/privacy/requests/:id/fulfil/deletion` — fase L4 (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §B2/§B6/§B7, LG1-LG3). Mesmo padrão de `admin-privacy-export-route.test.ts` (step-up, `Idempotency-Key`
 * obrigatória, só `dono`), com os três tipos de sujeito concreto e os dois erros próprios desta rota
 * (`active_trip`, LG2; `driver_already_linked`).
 */
import './helpers/privacy-export-env.js';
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
import { encryptSecret, parseEncryptionKey } from '../src/lib/secret-box.js';
import { base32Encode, hotp, totpStep } from '../src/lib/totp.js';
import { prepararBanco } from '../src/migrate.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { insertAccount } from './helpers/legal-kit.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
let app: FastifyInstance;

const TOTP_SECRET = Buffer.alloc(20, 5);
const encryptionKeyForTests = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));
const PASSWORD = 'Senha-de-teste-123';

interface Session { readonly id: string; readonly email: string; readonly cookie: string; readonly csrf: string }

async function session(role: AdminRole, email = `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<Session> {
  const created = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, email, '$2b$04$' + '0'.repeat(53), role],
  );
  const id = created.rows[0]!.id;
  const bcrypt = await import('bcryptjs');
  await owner.query(`UPDATE admin_users SET password_hash = $2 WHERE id = $1`, [id, await bcrypt.hash(PASSWORD, 4)]);
  await owner.query(`INSERT INTO admin_totp (admin_id, secret_encrypted, confirmed_at) VALUES ($1, $2, now())`, [
    id, encryptSecret(base32Encode(TOTP_SECRET), encryptionKeyForTests, id),
  ]);
  const grant = await startAdminSession(pool, { id, name: `Admin ${role}`, email, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'teste' });
  return { id, email, cookie: grant.rawToken, csrf: grant.csrfToken };
}

async function stepUp(s: Session): Promise<{ password: string; code: string }> {
  await owner.query('UPDATE admin_totp SET last_used_step = NULL WHERE admin_id = $1', [s.id]);
  return { password: PASSWORD, code: hotp(TOTP_SECRET, totpStep(Date.now())) };
}

function post(s: Session, url: string, body: unknown = {}, headers: Record<string, string> = {}) {
  return send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body, headers });
}

const today = () => new Date().toISOString().slice(0, 10);

let dono: Session;
let suporte: Session;

async function freshDono(): Promise<Session> {
  return session('dono');
}

async function createTestAccount(email = `sujeito-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<{ id: string; email: string }> {
  const id = await insertAccount(owner, 'passenger', 'l4-sujeito');
  await owner.query(`UPDATE accounts SET email = $2 WHERE id = $1`, [id, email]);
  return { id, email };
}

async function createTestDriverApplication(email = `candidato-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<{ id: string; email: string }> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO driver_applications (name, email, phone, city, state) VALUES ('Candidato de Teste', $1, '84900000000', 'Natal', 'RN') RETURNING id`,
    [email],
  );
  return { id: result.rows[0]!.id, email };
}

async function createTestWaitlistSignup(email = `espera-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<{ id: string; email: string }> {
  const result = await owner.query<{ id: string }>(`INSERT INTO waitlist_signups (email, profile) VALUES ($1, 'passenger') RETURNING id`, [email]);
  return { id: result.rows[0]!.id, email };
}

async function createRequest(receivedAt = today()): Promise<{ id: string; version: number }> {
  const res = await post(dono, `/privacy/requests`, { type: 'deletion', requesterEmail: `pedido-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { id: res.body.data.id, version: res.body.data.version };
}

async function closeRequest(id: string): Promise<void> {
  await owner.query(`UPDATE privacy_requests SET status = 'withdrawn' WHERE id = $1`, [id]);
}

async function createVerifiedRequest(subjectKind: 'account' | 'driver_application' | 'waitlist', subjectId: string): Promise<string> {
  const { id, version } = await createRequest();
  const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind, subjectId, expectedVersion: version });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  const verified = await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Documento conferido.', expectedVersion: linked.body.data.version });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return id;
}

const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };

async function insertActiveTrip(passengerId: string): Promise<void> {
  const versionId = (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;
  const quote = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, 'vuumbora', $3, $4, 'Midway Mall', $5, $6, 'Natal Shopping', 4200, 600, 1500, $7,
             clock_timestamp() + interval '300 seconds') RETURNING id`,
    [passengerId, versionId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, 'a'.repeat(64)],
  );
  await owner.query(
    `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, 'vuumbora', $2, 'Midway Mall', 'Av. Bernardo Vieira, 3775, Tirol, Natal - RN', $3, $4,
             'Natal Shopping', 'Av. Sen. Salgado Filho, 2234, Candelária, Natal - RN', $5, $6)`,
    [passengerId, quote.rows[0]!.id, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  app = await buildApp({});
  await app.ready();
  dono = await session('dono');
  suporte = await session('suporte');
});

after(async () => {
  await app.close();
  await owner.end();
  await shutdown();
});

// ---------------------------------------------------------------------------------------------------------------------

describe('papel, CSRF e Idempotency-Key', () => {
  test('suporte: 403 forbidden (LG-D2, só dono exclui)', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const res = await send(app, 'POST', `/privacy/requests/${requestId}/fulfil/deletion`, {
      cookie: suporte.cookie, csrf: suporte.csrf, headers: { 'idempotency-key': randomUUID() }, body: { stepUp: await stepUp(dono) },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'forbidden');
  });

  test('sem CSRF: 403 csrf_token_invalid', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const res = await send(app, 'POST', `/privacy/requests/${requestId}/fulfil/deletion`, {
      cookie: dono.cookie, headers: { 'idempotency-key': randomUUID() }, body: { stepUp: await stepUp(dono) },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'csrf_token_invalid');
  });

  test('sem o cabeçalho Idempotency-Key: 400 idempotency_key_required', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'idempotency_key_required');
  });

  test('corpo sem stepUp: 400 invalid_body', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, {}, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'invalid_body');
  });
});

describe('pré-condições (404/409)', () => {
  test('404 not_found', async () => {
    const res = await post(dono, `/privacy/requests/${randomUUID()}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  });

  test('409 request_closed', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    await closeRequest(requestId);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'request_closed');
  });

  test('pedido unidentified: 409 subject_not_linked', async () => {
    const { id } = await createRequest();
    const res = await post(dono, `/privacy/requests/${id}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'subject_not_linked');
  });

  test('vinculado, identidade ainda pending: 409 identity_not_verified (LG1); nada é apagado', async () => {
    const { id, version } = await createRequest();
    const account = await createTestAccount();
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    const res = await post(dono, `/privacy/requests/${id}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'identity_not_verified');
    assert.equal((await owner.query(`SELECT status FROM accounts WHERE id = $1`, [account.id])).rows[0]!.status, 'active');
  });
});

describe('step-up', () => {
  test('senha errada: 403 password_invalid; nada é apagado', async () => {
    const admin = await freshDono();
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const { code } = await stepUp(admin);
    const res = await post(admin, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: { password: 'senha-errada', code } }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'password_invalid');
    assert.equal((await owner.query(`SELECT status FROM accounts WHERE id = $1`, [account.id])).rows[0]!.status, 'active');
  });
});

describe('200: elimina o sujeito vinculado, por tipo', () => {
  test('sujeito account: delete_account() de verdade (anonimiza, não apaga a linha)', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.outcome, 'account_deleted');
    const row = (await owner.query<{ status: string }>(`SELECT status FROM accounts WHERE id = $1`, [account.id])).rows[0]!;
    assert.equal(row.status, 'deleted');

    const audit = (await owner.query<{ after: Record<string, unknown> }>(
      `SELECT after FROM admin_audit_log WHERE action = 'privacy_request.deletion_executed' AND target_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [requestId],
    )).rows[0];
    assert.ok(audit);
    assert.equal(audit!.after['outcome'], 'account_deleted');
    const events = (await owner.query<{ kind: string }>(`SELECT kind FROM privacy_request_events WHERE request_id = $1`, [requestId])).rows;
    assert.ok(events.some((e) => e.kind === 'deletion_executed'));
  });

  test('sujeito account com corrida em voo: 409 active_trip (LG2) — mesma trava da rota do app', async () => {
    const account = await createTestAccount();
    await insertActiveTrip(account.id);
    const requestId = await createVerifiedRequest('account', account.id);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'active_trip');
    assert.equal((await owner.query(`SELECT status FROM accounts WHERE id = $1`, [account.id])).rows[0]!.status, 'active');
  });

  test('sujeito driver_application: apaga a linha de verdade (DELETE, não anonimização)', async () => {
    const application = await createTestDriverApplication();
    const requestId = await createVerifiedRequest('driver_application', application.id);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.outcome, 'application_deleted');
    assert.equal((await owner.query(`SELECT 1 FROM driver_applications WHERE id = $1`, [application.id])).rowCount, 0);
  });

  test('sujeito driver_application já vinculada a um motorista: 409 driver_already_linked — a candidatura não é apagada', async () => {
    const application = await createTestDriverApplication();
    await owner.query(`UPDATE driver_applications SET status = 'approved' WHERE id = $1`, [application.id]);
    const driverId = await insertAccount(owner, 'driver', 'l4-motorista-vinculado');
    await owner.query(`UPDATE accounts SET email = $2, email_verified_at = now(), status = 'active' WHERE id = $1`, [driverId, application.email]);
    await owner.query(`SELECT * FROM link_driver_application($1, $2)`, [driverId, 'natal']);

    const requestId = await createVerifiedRequest('driver_application', application.id);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'driver_already_linked');
    assert.equal((await owner.query(`SELECT 1 FROM driver_applications WHERE id = $1`, [application.id])).rowCount, 1);
  });

  test('sujeito waitlist: apaga a linha', async () => {
    const signup = await createTestWaitlistSignup();
    const requestId = await createVerifiedRequest('waitlist', signup.id);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.outcome, 'waitlist_deleted');
    assert.equal((await owner.query(`SELECT 1 FROM waitlist_signups WHERE id = $1`, [signup.id])).rowCount, 0);
  });

  test('idempotência (LG3, mesmo padrão de resolveCase): mesma chave replay o MESMO resultado sem reauditar; chave diferente = 409 idempotency_key_reused', async () => {
    const signup = await createTestWaitlistSignup();
    const requestId = await createVerifiedRequest('waitlist', signup.id);
    const key = randomUUID();

    const first = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': key });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const auditCountAfterFirst = Number((await owner.query(
      `SELECT count(*) AS n FROM admin_audit_log WHERE action = 'privacy_request.deletion_executed' AND target_id = $1`, [requestId],
    )).rows[0]!.n);

    const replay = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': key });
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(replay.body.data.outcome, 'waitlist_deleted');
    assert.equal(
      Number((await owner.query(`SELECT count(*) AS n FROM admin_audit_log WHERE action = 'privacy_request.deletion_executed' AND target_id = $1`, [requestId])).rows[0]!.n),
      auditCountAfterFirst,
      'replay não audita de novo',
    );

    const reused = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(reused.status, 409, JSON.stringify(reused.body));
    assert.equal(reused.body.error.code, 'idempotency_key_reused');
  });
});

/**
 * Achado do Órion na revisão da L4: o step-up roda FORA de transação, entre a fase que confere as
 * pré-condições e a que executa — e a primeira solta a trava da linha. Sem reconferir, a execução usava o
 * sujeito capturado ANTES, e apagaria o titular antigo mesmo depois de outro admin re-vincular o pedido
 * (`linkSubject` devolve a identidade a `pending`). A janela é real, mas curta demais para provar por
 * corrida de verdade: aqui ela é aberta de propósito, no ponto EXATO — a troca acontece na conexão que o
 * serviço pede DEPOIS da que conferiu o TOTP (`admin_totp`), ou seja, já com as pré-condições capturadas e
 * a trava solta, pouco antes da transação que executa. Contar conexões não serve: a própria chamada de
 * re-vínculo abre as suas, e o gatilho caía antes da hora (o teste passava sem a correção).
 */
describe('troca de titular no meio da execução (TOCTOU)', () => {
  test('o pedido re-vinculado a outro titular durante o step-up: 409 request_conflict e NINGUÉM é apagado', async () => {
    const antigo = await createTestAccount();
    const novo = await createTestAccount();
    const requestId = await createVerifiedRequest('account', antigo.id);
    const versao = (await owner.query<{ version: number }>(`SELECT version FROM privacy_requests WHERE id = $1`, [requestId])).rows[0]!.version;

    const original = pool.connect.bind(pool);
    let viuTotp = false;
    let trocou = false;
    (pool as unknown as { connect: typeof pool.connect }).connect = (async (...args: unknown[]) => {
      // `connect(cb)` (estilo callback) não devolve cliente: deixa passar sem embrulhar.
      if (args.length > 0) return (original as (...a: unknown[]) => unknown)(...args);
      if (viuTotp && !trocou) {
        trocou = true;
        const relink = await post(dono, `/privacy/requests/${requestId}/subject`, { subjectKind: 'account', subjectId: novo.id, expectedVersion: versao });
        assert.equal(relink.status, 200, JSON.stringify(relink.body));
      }
      const client = (await (original as (...a: unknown[]) => Promise<{ query: (...q: unknown[]) => unknown }>)(...args));
      const queryOriginal = client.query.bind(client);
      client.query = ((...q: unknown[]) => {
        const texto = typeof q[0] === 'string' ? q[0] : (q[0] as { text?: string } | undefined)?.text ?? '';
        if (texto.includes('admin_totp')) viuTotp = true;
        return queryOriginal(...q);
      }) as typeof client.query;
      return client;
    }) as typeof pool.connect;

    try {
      const res = await post(dono, `/privacy/requests/${requestId}/fulfil/deletion`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
      assert.ok(trocou, 'a troca de titular tem de ter acontecido no meio da chamada');
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.ok(
        ['request_conflict', 'identity_not_verified'].includes(res.body.error.code),
        `recusa esperada por conflito de vínculo, veio: ${res.body.error.code}`,
      );
    } finally {
      (pool as unknown as { connect: typeof pool.connect }).connect = original;
    }

    for (const conta of [antigo, novo]) {
      const row = (await owner.query<{ status: string }>(`SELECT status FROM accounts WHERE id = $1`, [conta.id])).rows[0]!;
      assert.equal(row.status, 'active', 'nenhuma das duas contas pode ter sido apagada');
    }
    const audit = (await owner.query(`SELECT 1 FROM admin_audit_log WHERE action = 'privacy_request.deletion_executed' AND target_id = $1`, [requestId])).rowCount;
    assert.equal(audit, 0, 'nada de execução na auditoria');
  });
});
