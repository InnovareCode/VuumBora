/**
 * `POST /v1/admin/privacy/requests/:id/fulfil/correction` — fase L3 (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §B2/§B7, LG6) contra o Postgres REAL, com o app conectando como o papel restrito `vuumbora_api` (mesmo
 * padrão de `admin-privacy-request-route.test.ts`, L0/L1). Foco: só `dono` corrige; LG1 (sem identidade
 * verificada, nada executa); escopo desta fatia (só `account`, nunca `driver_application`/`waitlist`);
 * `admin_audit_log` SEM o valor antigo/novo (LG6) e a trilha (`privacy_request_events`) COM os dois, em
 * português; idempotência por estado (reenvio sem mudança não grava de novo).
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
import type { MailMessage, MailPort } from '../src/lib/mail-port.js';
import { prepararBanco } from '../src/migrate.js';
import { ADMIN_PRIVACY_ROUTE_ERRORS } from '../src/routes/admin-privacy-route.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

class NullMailbox implements MailPort {
  async send(_message: MailMessage): Promise<void> {
    // Esta fatia não envia e-mail (correção é síncrona) — só precisa satisfazer `buildApp`.
  }
}

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
let app: FastifyInstance;

interface Session { readonly id: string; readonly email: string; readonly cookie: string; readonly csrf: string }

async function session(role: AdminRole, email = `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<Session> {
  const created = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, email, `$2b$04$${'x'.repeat(53)}`, role],
  );
  const id = created.rows[0]!.id;
  const grant = await startAdminSession(pool, { id, name: `Admin ${role}`, email, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'teste' });
  return { id, email, cookie: grant.rawToken, csrf: grant.csrfToken };
}

const get = (s: Session, url: string) => send(app, 'GET', url, { cookie: s.cookie });
function post(s: Session, url: string, body: unknown = {}, headers: Record<string, string> = {}) {
  return send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body, headers });
}

function assertRefused(reply: { status: number; body: any }, code: keyof typeof ADMIN_PRIVACY_ROUTE_ERRORS | 'forbidden' | 'csrf_token_invalid'): void {
  const status = code === 'forbidden' || code === 'csrf_token_invalid' ? 403 : ADMIN_PRIVACY_ROUTE_ERRORS[code].status;
  assert.equal(reply.status, status, `esperado ${status} ${code}, veio ${reply.status} ${JSON.stringify(reply.body)}`);
  assert.equal(reply.body?.error?.code, code, JSON.stringify(reply.body));
}

const auditRow = async (action: string, targetId: string | null) =>
  (await owner.query<{ admin_id: string; target_type: string; before: Record<string, unknown> | null; after: Record<string, unknown> }>(
    targetId === null
      ? `SELECT admin_id, target_type, before, after FROM admin_audit_log WHERE action = $1 AND target_id IS NULL ORDER BY created_at DESC LIMIT 1`
      : `SELECT admin_id, target_type, before, after FROM admin_audit_log WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC LIMIT 1`,
    targetId === null ? [action] : [action, targetId],
  )).rows[0];

const countAuditRows = async (action: string, targetId: string) =>
  Number((await owner.query<{ count: string }>(`SELECT count(*) AS count FROM admin_audit_log WHERE action = $1 AND target_id = $2`, [action, targetId])).rows[0]!.count);

const eventsOf = async (requestId: string) =>
  (await owner.query<{ kind: string; admin_id: string | null; actor: string; note: string | null }>(
    `SELECT kind, admin_id, actor, note FROM privacy_request_events WHERE request_id = $1 ORDER BY created_at ASC`,
    [requestId],
  )).rows;

const accountContact = async (id: string) =>
  (await owner.query<{ full_name: string; phone: string | null }>(`SELECT full_name, phone FROM accounts WHERE id = $1`, [id])).rows[0]!;

let dono: Session;
let suporte: Session;

const today = () => new Date().toISOString().slice(0, 10);

async function createTestAccount(email = `sujeito-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<{ id: string; email: string }> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO accounts (account_type, email, full_name, phone, birth_date) VALUES ('passenger', $1, 'Nome Antigo', '+5584900000000', DATE '1990-01-01') RETURNING id`,
    [email],
  );
  return { id: result.rows[0]!.id, email };
}

async function createTestDriverApplication(email = `candidato-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<{ id: string }> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO driver_applications (name, email, phone, city, state) VALUES ('Candidato de Teste', $1, '84900000000', 'Natal', 'RN') RETURNING id`,
    [email],
  );
  return { id: result.rows[0]!.id };
}

/** Registra um pedido `correction` (como `dono`) e devolve `{ id, version }`. */
async function createRequest(receivedAt = today()): Promise<{ id: string; version: number }> {
  const res = await post(dono, `/privacy/requests`, { type: 'correction', requesterEmail: `pedido-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { id: res.body.data.id, version: res.body.data.version };
}

async function closeRequest(id: string): Promise<void> {
  await owner.query(`UPDATE privacy_requests SET status = 'withdrawn' WHERE id = $1`, [id]);
}

/** Vincula o pedido a UMA conta e verifica a identidade (manual, único jeito de verificar sem mandar e-mail
 * nesta fatia) — devolve a conta e o `version` já atualizado pelas duas chamadas. */
async function createVerifiedAccountRequest(): Promise<{ requestId: string; accountId: string; accountEmail: string }> {
  const { id, version } = await createRequest();
  const account = await createTestAccount();
  const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  const verified = await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Documento conferido.', expectedVersion: linked.body.data.version });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return { requestId: id, accountId: account.id, accountEmail: account.email };
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  app = await buildApp({ mail: new NullMailbox() });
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

describe('papel e CSRF', () => {
  test('suporte: 403 forbidden (LG-D2, só dono corrige)', async () => {
    const { requestId } = await createVerifiedAccountRequest();
    const res = await send(app, 'POST', `/privacy/requests/${requestId}/fulfil/correction`, {
      cookie: suporte.cookie, csrf: suporte.csrf, headers: { 'idempotency-key': randomUUID() }, body: { fullName: 'Nome Novo' },
    });
    assertRefused(res, 'forbidden');
  });

  test('sem CSRF: 403 csrf_token_invalid', async () => {
    const { requestId } = await createVerifiedAccountRequest();
    const res = await send(app, 'POST', `/privacy/requests/${requestId}/fulfil/correction`, {
      cookie: dono.cookie, headers: { 'idempotency-key': randomUUID() }, body: { fullName: 'Nome Novo' },
    });
    assertRefused(res, 'csrf_token_invalid');
  });
});

describe('Idempotency-Key e corpo', () => {
  test('sem o cabeçalho: 400 idempotency_key_required', async () => {
    const { requestId } = await createVerifiedAccountRequest();
    assertRefused(await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { fullName: 'Nome Novo' }), 'idempotency_key_required');
  });

  test('corpo vazio, nome vazio/longo demais ou telefone com formato inválido: 400 invalid_body', async () => {
    const { requestId } = await createVerifiedAccountRequest();
    const headers = { 'idempotency-key': randomUUID() };
    assertRefused(await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, {}, headers), 'invalid_body');
    assertRefused(await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { fullName: '   ' }, headers), 'invalid_body');
    assertRefused(await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { fullName: 'x'.repeat(121) }, headers), 'invalid_body');
    assertRefused(await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { phone: '123' }, headers), 'invalid_body');
  });
});

describe('pré-condições (404/409)', () => {
  test('404 not_found', async () => {
    assertRefused(await post(dono, `/privacy/requests/${randomUUID()}/fulfil/correction`, { fullName: 'Nome Novo' }, { 'idempotency-key': randomUUID() }), 'not_found');
  });

  test('409 request_closed', async () => {
    const { requestId } = await createVerifiedAccountRequest();
    await closeRequest(requestId);
    assertRefused(await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { fullName: 'Nome Novo' }, { 'idempotency-key': randomUUID() }), 'request_closed');
  });

  test('pedido unidentified: 409 subject_not_linked', async () => {
    const { id } = await createRequest();
    assertRefused(await post(dono, `/privacy/requests/${id}/fulfil/correction`, { fullName: 'Nome Novo' }, { 'idempotency-key': randomUUID() }), 'subject_not_linked');
  });

  test('vinculado a account, mas identidade ainda pending: 409 identity_not_verified (LG1)', async () => {
    const { id, version } = await createRequest();
    const account = await createTestAccount();
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assertRefused(await post(dono, `/privacy/requests/${id}/fulfil/correction`, { fullName: 'Nome Novo' }, { 'idempotency-key': randomUUID() }), 'identity_not_verified');
    // Nada executado: a conta continua com o nome original.
    const account2 = await accountContact(account.id);
    assert.equal(account2.full_name, 'Nome Antigo');
  });

  test('vinculado a candidatura (driver_application), identidade verificada: 409 type_not_applicable (escopo desta fatia é só account)', async () => {
    const { id, version } = await createRequest();
    const application = await createTestDriverApplication();
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'driver_application', subjectId: application.id, expectedVersion: version });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    const verified = await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Documento conferido.', expectedVersion: linked.body.data.version });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    assertRefused(await post(dono, `/privacy/requests/${id}/fulfil/correction`, { fullName: 'Nome Novo' }, { 'idempotency-key': randomUUID() }), 'type_not_applicable');
  });
});

describe('200: corrige de verdade', () => {
  test('nome e telefone: grava na conta, audita só os NOMES dos campos, a trilha fica em português com o valor antigo e o novo', async () => {
    const { requestId, accountId } = await createVerifiedAccountRequest();

    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { fullName: 'Maria da Silva Ação', phone: '84 99999-8888' }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([...res.body.data.fields].sort(), ['fullName', 'phone']);

    const account = await accountContact(accountId);
    assert.equal(account.full_name, 'Maria da Silva Ação');
    assert.equal(account.phone, '+5584999998888');

    const audit = await auditRow('privacy_request.corrected', requestId);
    assert.ok(audit);
    assert.deepEqual([...(audit!.after['fields'] as string[])].sort(), ['fullName', 'phone']);
    const auditText = JSON.stringify(audit!.after);
    assert.ok(!auditText.includes('Maria'), 'o admin_audit_log nunca leva o valor NOVO (LG6)');
    assert.ok(!auditText.includes('Nome Antigo'), 'o admin_audit_log nunca leva o valor ANTIGO (LG6)');
    assert.ok(!auditText.includes('8888'), 'o admin_audit_log nunca leva o telefone');

    const corrected = (await eventsOf(requestId)).find((event) => event.kind === 'corrected');
    assert.ok(corrected);
    assert.equal(corrected!.actor, 'admin');
    assert.equal(corrected!.admin_id, dono.id);
    assert.match(corrected!.note ?? '', /Nome alterado de "Nome Antigo" para "Maria da Silva Ação"\./);
    assert.match(corrected!.note ?? '', /Telefone alterado de "\+5584900000000" para "\+5584999998888"\./);
    // Acento de verdade (não ASCII simplificado) e nada em inglês.
    assert.ok(corrected!.note!.includes('ç') || corrected!.note!.includes('ã'), 'nota em português com acento');
    assert.ok(!/\b(name|phone|changed|from|to)\b/i.test(corrected!.note ?? ''), 'nunca um token em inglês no note');
  });

  test('só telefone, limpando para vazio (phone: null): grava NULL, nota cita "(sem telefone)"', async () => {
    const { requestId, accountId } = await createVerifiedAccountRequest();
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { phone: null }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.fields, ['phone']);
    const account = await accountContact(accountId);
    assert.equal(account.phone, null);
    const corrected = (await eventsOf(requestId)).find((event) => event.kind === 'corrected');
    assert.match(corrected!.note ?? '', /Telefone alterado de "\+5584900000000" para "\(sem telefone\)"\./);
  });

  test('só nome: telefone da conta não muda', async () => {
    const { requestId, accountId } = await createVerifiedAccountRequest();
    const res = await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { fullName: 'Só o Nome Mudou' }, { 'idempotency-key': randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.fields, ['fullName']);
    const account = await accountContact(accountId);
    assert.equal(account.full_name, 'Só o Nome Mudou');
    assert.equal(account.phone, '+5584900000000');
  });

  test('idempotência por estado: reenviar os MESMOS valores já aplicados não grava evento nem auditoria de novo', async () => {
    const { requestId, accountId } = await createVerifiedAccountRequest();
    const first = await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { fullName: 'Nome Estável' }, { 'idempotency-key': randomUUID() });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(first.body.data.fields, ['fullName']);

    const auditCountAfterFirst = await countAuditRows('privacy_request.corrected', requestId);
    const eventCountAfterFirst = (await eventsOf(requestId)).filter((event) => event.kind === 'corrected').length;

    // Mesmo valor, chave de idempotência DIFERENTE (simula um retry de rede que gerou outra chave, ou um
    // segundo admin reenviando o mesmo formulário sem saber que já foi aplicado): o estado é que decide.
    const second = await post(dono, `/privacy/requests/${requestId}/fulfil/correction`, { fullName: 'Nome Estável' }, { 'idempotency-key': randomUUID() });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.deepEqual(second.body.data.fields, [], 'nada mudou de verdade: fields vazio');

    assert.equal(await countAuditRows('privacy_request.corrected', requestId), auditCountAfterFirst, 'nenhuma auditoria nova');
    assert.equal((await eventsOf(requestId)).filter((event) => event.kind === 'corrected').length, eventCountAfterFirst, 'nenhum evento novo');

    const account = await accountContact(accountId);
    assert.equal(account.full_name, 'Nome Estável');
  });
});
