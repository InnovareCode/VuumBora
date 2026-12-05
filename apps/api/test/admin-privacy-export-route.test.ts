/**
 * `POST /v1/admin/privacy/requests/:id/fulfil/export` — fase L2 (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §B5/§B7, LG1/LG4). Mesmo padrão de `admin-privacy-correction-route.test.ts` (L3), com STEP-UP (senha+TOTP,
 * exclusivo desta rota entre as `fulfil/*`) e uma caixa de e-mail falsa que GUARDA o destinatário — nunca o
 * token, que não existe fora do corpo do e-mail (a rota HTTP nunca o devolve).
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
import type { MailMessage, MailPort } from '../src/lib/mail-port.js';
import { prepararBanco } from '../src/migrate.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { insertAccount } from './helpers/legal-kit.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

interface SentMail { readonly to: string; readonly message: MailMessage }
class CapturingMailbox implements MailPort {
  readonly sent: SentMail[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push({ to: message.to, message });
  }
}

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
let app: FastifyInstance;
let mailbox: CapturingMailbox;

const TOTP_SECRET = Buffer.alloc(20, 5);
const encryptionKeyForTests = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));
const PASSWORD = 'Senha-de-teste-123';

interface Session { readonly id: string; readonly email: string; readonly cookie: string; readonly csrf: string }

async function session(role: AdminRole, email = `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<Session> {
  const created = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, email, '$2b$04$' + 'x'.repeat(53).replace(/x/g, () => '0'), role],
  );
  const id = created.rows[0]!.id;
  // Senha e TOTP de verdade (step-up compara contra o hash e o código) — diferente de admin-privacy-correction-route.test.ts,
  // que nunca precisa de step-up.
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

const auditRow = async (action: string, targetId: string) =>
  (await owner.query<{ admin_id: string; after: Record<string, unknown> }>(
    `SELECT admin_id, after FROM admin_audit_log WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC LIMIT 1`,
    [action, targetId],
  )).rows[0];

const countAuditRows = async (action: string, targetId: string) =>
  Number((await owner.query<{ count: string }>(`SELECT count(*) AS count FROM admin_audit_log WHERE action = $1 AND target_id = $2`, [action, targetId])).rows[0]!.count);

const eventsOf = async (requestId: string) =>
  (await owner.query<{ kind: string }>(`SELECT kind FROM privacy_request_events WHERE request_id = $1 ORDER BY created_at ASC`, [requestId])).rows;

const tokenCount = async (requestId: string) =>
  Number((await owner.query<{ count: string }>(`SELECT count(*) AS count FROM privacy_export_tokens WHERE request_id = $1`, [requestId])).rows[0]!.count);

let dono: Session;
let suporte: Session;

/** Admin `dono` NOVO por chamada — nunca o `dono` compartilhado. O contador de tentativa errada de senha
 * (`account_locked`) é por CONTA, não por teste: reusar o mesmo `dono` depois do teste "senha errada"
 * trava todos os testes seguintes com 429, mascarando o que cada um queria provar. */
async function freshDono(): Promise<Session> {
  return session('dono');
}

const today = () => new Date().toISOString().slice(0, 10);

async function createTestAccount(email = `sujeito-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<{ id: string; email: string }> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO accounts (account_type, email, full_name, birth_date) VALUES ('passenger', $1, 'Titular de Teste', DATE '1990-01-01') RETURNING id`,
    [email],
  );
  return { id: result.rows[0]!.id, email };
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
  const res = await post(dono, `/privacy/requests`, { type: 'access', requesterEmail: `pedido-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt });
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

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  mailbox = new CapturingMailbox();
  app = await buildApp({ mail: mailbox });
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
  test('suporte: 403 forbidden (LG-D2, só dono exporta)', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const res = await send(app, 'POST', `/privacy/requests/${requestId}/fulfil/export`, {
      cookie: suporte.cookie, csrf: suporte.csrf, headers: { 'idempotency-key': randomUUID() }, body: { stepUp: await stepUp(dono) },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'forbidden');
  });

  test('sem CSRF: 403 csrf_token_invalid', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const res = await send(app, 'POST', `/privacy/requests/${requestId}/fulfil/export`, {
      cookie: dono.cookie, headers: { 'idempotency-key': randomUUID() }, body: { stepUp: await stepUp(dono) },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'csrf_token_invalid');
  });

  test('sem o cabeçalho Idempotency-Key: 400 idempotency_key_required', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(dono) });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'idempotency_key_required');
  });

  test('corpo sem stepUp, ou com password/code vazios: 400 invalid_body', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const headers = { 'idempotency-key': randomUUID() };
    assert.equal((await post(dono, `/privacy/requests/${requestId}/fulfil/export`, {}, headers)).status, 400);
    assert.equal((await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: { password: '', code: '' } }, headers)).status, 400);
  });
});

describe('pré-condições (404/409)', () => {
  test('404 not_found', async () => {
    const res = await post(dono, `/privacy/requests/${randomUUID()}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  });

  test('409 request_closed', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    await closeRequest(requestId);
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'request_closed');
  });

  test('pedido unidentified: 409 subject_not_linked', async () => {
    const { id } = await createRequest();
    const res = await post(dono, `/privacy/requests/${id}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'subject_not_linked');
  });

  test('vinculado, identidade ainda pending: 409 identity_not_verified (LG1); nenhum token nasce', async () => {
    const { id, version } = await createRequest();
    const account = await createTestAccount();
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    const res = await post(dono, `/privacy/requests/${id}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'identity_not_verified');
    assert.equal(await tokenCount(id), 0);
  });
});

describe('step-up', () => {
  test('senha errada: 403 password_invalid; nenhum token nasce', async () => {
    const admin = await freshDono();
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const { code } = await stepUp(admin);
    const res = await post(admin, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: { password: 'senha-errada', code } }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'password_invalid');
    assert.equal(await tokenCount(requestId), 0);
  });

  test('código TOTP errado: 401 invalid_second_factor', async () => {
    const admin = await freshDono();
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    await stepUp(admin);
    const res = await post(admin, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: { password: PASSWORD, code: '000000' } }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 401, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'invalid_second_factor');
  });
});

describe('200: gera o link e manda por e-mail — nunca devolve o token', () => {
  test('sujeito account (passageiro): e-mail vai para a conta, não para requesterEmail; auditoria e trilha sem o token', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const before = mailbox.sent.length;

    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.emailSent, true);
    assert.ok(typeof res.body.data.expiresAt === 'string');
    assert.ok(!('token' in res.body.data), 'o token NUNCA aparece na resposta HTTP');

    assert.equal(mailbox.sent.length, before + 1);
    assert.equal(mailbox.sent[before]!.to, account.email, 'vai para o e-mail da CONTA, não para requesterEmail');
    const mailText = JSON.stringify(mailbox.sent[before]!.message);
    assert.ok(/\/v1\/privacy\/exports\//.test(mailText), 'o e-mail leva o link do token');

    assert.equal(await tokenCount(requestId), 1);
    const tokenRow = (await owner.query<{ token_hash: string }>(`SELECT token_hash FROM privacy_export_tokens WHERE request_id = $1`, [requestId])).rows[0]!;
    assert.equal(tokenRow.token_hash.length, 64, 'só o hash SHA-256 é persistido, nunca o token em claro');

    const audit = await auditRow('privacy_request.export_sent', requestId);
    assert.ok(audit);
    const auditText = JSON.stringify(audit!.after);
    assert.ok(!auditText.includes(account.email), 'admin_audit_log não leva dado pessoal (LG6)');
    assert.ok(!/[A-Za-z0-9_-]{43}/.test(auditText), 'admin_audit_log não leva o token em claro');

    assert.ok((await eventsOf(requestId)).some((e) => e.kind === 'export_sent'));
  });

  test('sujeito driver_application: e-mail vai para o e-mail da candidatura', async () => {
    const application = await createTestDriverApplication();
    const requestId = await createVerifiedRequest('driver_application', application.id);
    const before = mailbox.sent.length;
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(mailbox.sent[before]!.to, application.email);
  });

  test('sujeito waitlist: e-mail vai para o e-mail da inscrição', async () => {
    const signup = await createTestWaitlistSignup();
    const requestId = await createVerifiedRequest('waitlist', signup.id);
    const before = mailbox.sent.length;
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(mailbox.sent[before]!.to, signup.email);
  });

  test('idempotência por chave: mesma chave devolve o MESMO expiresAt e não manda outro e-mail; chave diferente gera token/e-mail novos', async () => {
    const account = await createTestAccount();
    const requestId = await createVerifiedRequest('account', account.id);
    const key = randomUUID();

    const first = await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': key });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const mailAfterFirst = mailbox.sent.length;
    const auditAfterFirst = await countAuditRows('privacy_request.export_sent', requestId);
    const tokensAfterFirst = await tokenCount(requestId);

    const replay = await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': key });
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(replay.body.data.expiresAt, first.body.data.expiresAt, 'replay devolve o MESMO prazo, não gera outro token');
    assert.equal(mailbox.sent.length, mailAfterFirst, 'replay não manda outro e-mail');
    assert.equal(await countAuditRows('privacy_request.export_sent', requestId), auditAfterFirst, 'replay não audita de novo');
    assert.equal(await tokenCount(requestId), tokensAfterFirst, 'replay não cria outro token');

    const second = await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.notEqual(second.body.data.expiresAt, first.body.data.expiresAt, 'chave diferente = execução nova, prazo novo');
    assert.equal(mailbox.sent.length, mailAfterFirst + 1, 'chave diferente manda outro e-mail');
    assert.equal(await tokenCount(requestId), tokensAfterFirst + 1, 'chave diferente cria outro token');
  });
});

/**
 * Mesma janela do `fulfil/deletion` (achado do Órion na L4), e aqui ela pesa mais: o step-up roda fora de
 * transação, e se outro admin re-vincular o pedido a OUTRO titular nesse meio-tempo, mandar o pacote assim
 * mesmo entrega dado pessoal de alguém à pessoa errada. O gatilho é a conexão pedida DEPOIS da que conferiu
 * o TOTP (`admin_totp`) — contar conexões não serve, porque a chamada de re-vínculo abre as suas.
 */
describe('troca de titular no meio da execução (TOCTOU)', () => {
  test('o pedido re-vinculado a outro titular durante o step-up: recusa, nenhum token e nenhum e-mail', async () => {
    const antigo = await createTestAccount();
    const novo = await createTestAccount();
    const requestId = await createVerifiedRequest('account', antigo.id);
    const versao = (await owner.query<{ version: number }>(`SELECT version FROM privacy_requests WHERE id = $1`, [requestId])).rows[0]!.version;
    const enviadosAntes = mailbox.sent.length;

    const original = pool.connect.bind(pool);
    let viuTotp = false;
    let trocou = false;
    (pool as unknown as { connect: typeof pool.connect }).connect = (async (...args: unknown[]) => {
      if (args.length > 0) return (original as (...a: unknown[]) => unknown)(...args);
      if (viuTotp && !trocou) {
        trocou = true;
        const relink = await post(dono, `/privacy/requests/${requestId}/subject`, { subjectKind: 'account', subjectId: novo.id, expectedVersion: versao });
        assert.equal(relink.status, 200, JSON.stringify(relink.body));
      }
      const client = await (original as (...a: unknown[]) => Promise<{ query: (...q: unknown[]) => unknown }>)(...args);
      const queryOriginal = client.query.bind(client);
      client.query = ((...q: unknown[]) => {
        const texto = typeof q[0] === 'string' ? q[0] : (q[0] as { text?: string } | undefined)?.text ?? '';
        if (texto.includes('admin_totp')) viuTotp = true;
        return queryOriginal(...q);
      }) as typeof client.query;
      return client;
    }) as typeof pool.connect;

    try {
      const res = await post(dono, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(dono) }, { 'idempotency-key': randomUUID() });
      assert.ok(trocou, 'a troca de titular tem de ter acontecido no meio da chamada');
      assert.equal(res.status, 409, JSON.stringify(res.body));
    } finally {
      (pool as unknown as { connect: typeof pool.connect }).connect = original;
    }

    assert.equal(mailbox.sent.length, enviadosAntes, 'nenhum pacote pode ter saído por e-mail');
    const tokens = (await owner.query(`SELECT 1 FROM privacy_export_tokens WHERE request_id = $1`, [requestId])).rowCount;
    assert.equal(tokens, 0, 'nenhum link de uso único pode ter nascido');
  });
});
