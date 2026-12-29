/**
 * `POST /v1/admin/privacy/requests/:id/risk-case` — fase L7 (`docs/arquitetura-antifraude-e-fila-lgpd.md`
 * §B2 linha 275, §A3, decisão AF-D1 linha 522) contra o Postgres REAL, com o app conectando como o papel
 * restrito `vuumbora_api` (mesmo padrão de `admin-privacy-correction-route.test.ts`). Foco: só
 * `automated_review` liga a caso (art. 20); caso/titular precisam ser o MESMO sujeito; ligar sobe
 * `risk_cases.priority` para `high` NA MESMA TRANSAÇÃO, com as duas trilhas; o vínculo é de mão única
 * (replinkar ao MESMO caso é idempotente; a um caso DIFERENTE é recusado) e a prioridade nunca desce
 * sozinha por este caminho.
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
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

class NullMailbox implements MailPort {
  async send(_message: MailMessage): Promise<void> {
    // Esta fatia não envia e-mail — só precisa satisfazer `buildApp`.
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

function post(s: Session, url: string, body: unknown = {}, headers: Record<string, string> = {}) {
  return send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body, headers });
}

function assertRefused(reply: { status: number; body: any }, code: keyof typeof ADMIN_PRIVACY_ROUTE_ERRORS | 'forbidden' | 'csrf_token_invalid'): void {
  const status = code === 'forbidden' || code === 'csrf_token_invalid' ? 403 : ADMIN_PRIVACY_ROUTE_ERRORS[code].status;
  assert.equal(reply.status, status, `esperado ${status} ${code}, veio ${reply.status} ${JSON.stringify(reply.body)}`);
  assert.equal(reply.body?.error?.code, code, JSON.stringify(reply.body));
}

const auditRow = async (action: string, targetId: string) =>
  (await owner.query<{ admin_id: string; after: Record<string, unknown> }>(
    `SELECT admin_id, after FROM admin_audit_log WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC LIMIT 1`,
    [action, targetId],
  )).rows[0];

const countAuditRows = async (action: string, targetId: string) =>
  Number((await owner.query<{ count: string }>(`SELECT count(*) AS count FROM admin_audit_log WHERE action = $1 AND target_id = $2`, [action, targetId])).rows[0]!.count);

const eventsOf = async (requestId: string) =>
  (await owner.query<{ kind: string; admin_id: string | null; actor: string; note: string | null }>(
    `SELECT kind, admin_id, actor, note FROM privacy_request_events WHERE request_id = $1 ORDER BY created_at ASC`,
    [requestId],
  )).rows;

const riskCasePriority = async (id: string) =>
  (await owner.query<{ priority: string }>(`SELECT priority FROM risk_cases WHERE id = $1`, [id])).rows[0]!.priority;

const riskCaseVersion = async (id: string) =>
  (await owner.query<{ version: number }>(`SELECT version FROM risk_cases WHERE id = $1`, [id])).rows[0]!.version;

let dono: Session;
let suporte: Session;

const today = () => new Date().toISOString().slice(0, 10);

/** Registra um pedido do `type` dado (como `dono`) e devolve `{ id, version }`. */
async function createRequest(type: string, receivedAt = today()): Promise<{ id: string; version: number }> {
  const res = await post(dono, `/privacy/requests`, { type, requesterEmail: `pedido-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { id: res.body.data.id, version: res.body.data.version };
}

async function createRiskCase(accountId: string, priority: 'normal' | 'high' = 'normal'): Promise<string> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO risk_cases (subject_account_id, subject_kind, priority) VALUES ($1, 'passenger', $2) RETURNING id`,
    [accountId, priority],
  );
  return result.rows[0]!.id;
}

/** Encerra o caso por SQL (`risk_cases` exige os quatro campos da decisão juntos). */
async function resolveRiskCase(id: string): Promise<void> {
  await owner.query(
    `UPDATE risk_cases SET status = 'resolved', resolution = 'dismissed', resolution_note = 'encerrado pelo teste',
            resolved_at = now(), resolved_by = (SELECT id FROM admin_users LIMIT 1) WHERE id = $1`,
    [id],
  );
}

async function closeRequest(id: string): Promise<void> {
  await owner.query(`UPDATE privacy_requests SET status = 'withdrawn' WHERE id = $1`, [id]);
}

/** Pedido `automated_review` já vinculado (L1) à CONTA dada. Devolve `{ id, version }` pós-vínculo. */
async function createAutomatedReviewRequestFor(accountId: string): Promise<{ id: string; version: number }> {
  const { id, version } = await createRequest('automated_review');
  const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: accountId, expectedVersion: version });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  return { id, version: linked.body.data.version };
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

describe('CSRF (papel dono/suporte, igual às outras rotas de L0/L1)', () => {
  test('sem CSRF: 403 csrf_token_invalid', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId);
    const { id } = await createAutomatedReviewRequestFor(accountId);
    const res = await send(app, 'POST', `/privacy/requests/${id}/risk-case`, {
      cookie: dono.cookie, body: { riskCaseId: caseId, expectedVersion: 1 },
    });
    assertRefused(res, 'csrf_token_invalid');
  });

  test('suporte também pode ligar (mesma matriz de /subject, L1 — não é fulfil/*)', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId);
    const { id, version } = await createAutomatedReviewRequestFor(accountId);
    const res = await post(suporte, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: version });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });
});

describe('corpo', () => {
  test('sem riskCaseId, riskCaseId não-UUID ou sem expectedVersion: 400 invalid_body', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const { id, version } = await createAutomatedReviewRequestFor(accountId);
    assertRefused(await post(dono, `/privacy/requests/${id}/risk-case`, {}), 'invalid_body');
    assertRefused(await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: 'nao-uuid', expectedVersion: version }), 'invalid_body');
    assertRefused(await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: randomUUID() }), 'invalid_body');
  });
});

describe('pré-condições (404/409)', () => {
  test('404 not_found (pedido inexistente)', async () => {
    assertRefused(await post(dono, `/privacy/requests/${randomUUID()}/risk-case`, { riskCaseId: randomUUID(), expectedVersion: 1 }), 'not_found');
  });

  test('409 request_closed', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId);
    const { id, version } = await createAutomatedReviewRequestFor(accountId);
    await closeRequest(id);
    assertRefused(await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: version }), 'request_closed');
  });

  test('409 request_conflict (expectedVersion desatualizado)', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId);
    const { id, version } = await createAutomatedReviewRequestFor(accountId);
    assertRefused(await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: version + 1 }), 'request_conflict');
  });

  test('409 request_type_not_applicable (type correction, não automated_review)', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId);
    const { id, version } = await createRequest('correction');
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: accountId, expectedVersion: version });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assertRefused(await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: linked.body.data.version }), 'request_type_not_applicable');
  });

  test('404 risk_case_not_found (caso inexistente)', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const { id, version } = await createAutomatedReviewRequestFor(accountId);
    assertRefused(await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: randomUUID(), expectedVersion: version }), 'risk_case_not_found');
  });

  test('409 subject_mismatch: pedido ainda unidentified (não vinculado a nenhum sujeito)', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId);
    const { id, version } = await createRequest('automated_review');
    assertRefused(await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: version }), 'subject_mismatch');
  });

  test('409 subject_mismatch: pedido vinculado à conta A, caso é da conta B', async () => {
    const accountA = await insertAccount(owner, 'passenger');
    const accountB = await insertAccount(owner, 'passenger');
    const caseOfB = await createRiskCase(accountB);
    const { id, version } = await createAutomatedReviewRequestFor(accountA);
    assertRefused(await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseOfB, expectedVersion: version }), 'subject_mismatch');
  });
});

describe('200: liga de verdade e sobe a prioridade', () => {
  test('caso priority=normal: liga, sobe para high, grava as DUAS trilhas, version incrementa', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId, 'normal');
    const { id, version } = await createAutomatedReviewRequestFor(accountId);

    const res = await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: version });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.riskCaseId, caseId);
    assert.equal(res.body.data.version, version + 1);

    assert.equal(await riskCasePriority(caseId), 'high');

    const linkedEvent = (await eventsOf(id)).find((event) => event.kind === 'risk_case_linked');
    assert.ok(linkedEvent, 'evento risk_case_linked gravado');
    assert.equal(linkedEvent!.actor, 'admin');
    assert.equal(linkedEvent!.admin_id, dono.id);
    assert.match(linkedEvent!.note ?? '', /elevada/);

    const audit = await auditRow('privacy_request.risk_case_linked', id);
    assert.ok(audit);
    assert.equal(audit!.after['riskCaseId'], caseId);
    assert.equal(audit!.after['priorityRaised'], true);
  });

  test('caso já priority=high: liga, nota não fala de elevar (nada a elevar)', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId, 'high');
    const { id, version } = await createAutomatedReviewRequestFor(accountId);

    const res = await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: version });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(await riskCasePriority(caseId), 'high');

    const linkedEvent = (await eventsOf(id)).find((event) => event.kind === 'risk_case_linked');
    assert.ok(linkedEvent);
    assert.doesNotMatch(linkedEvent!.note ?? '', /elevada/);

    const audit = await auditRow('privacy_request.risk_case_linked', id);
    assert.equal(audit!.after['priorityRaised'], false);
  });

  test('replinkar ao MESMO caso: idempotente, não duplica evento/auditoria nem versão do caso', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId, 'normal');
    const { id, version } = await createAutomatedReviewRequestFor(accountId);

    const first = await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: version });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const versionAfterFirst = first.body.data.version as number;
    const caseVersionAfterFirst = await riskCaseVersion(caseId);
    const eventCountAfterFirst = (await eventsOf(id)).filter((event) => event.kind === 'risk_case_linked').length;
    const auditCountAfterFirst = await countAuditRows('privacy_request.risk_case_linked', id);

    const second = await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: versionAfterFirst });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.data.riskCaseId, caseId);
    assert.equal(second.body.data.version, versionAfterFirst, 'pedido não ganha outra versão num replay sem mudança real');

    assert.equal(await riskCasePriority(caseId), 'high');
    assert.equal(await riskCaseVersion(caseId), caseVersionAfterFirst, 'caso não ganha outra versão: já estava high');
    assert.equal((await eventsOf(id)).filter((event) => event.kind === 'risk_case_linked').length, eventCountAfterFirst, 'nenhum evento novo no replay');
    assert.equal(await countAuditRows('privacy_request.risk_case_linked', id), auditCountAfterFirst, 'nenhuma auditoria nova no replay');
  });

  test('409 risk_case_already_linked: já ligado a um caso, tenta ligar a OUTRO', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const firstCase = await createRiskCase(accountId);
    const { id, version } = await createAutomatedReviewRequestFor(accountId);

    const first = await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: firstCase, expectedVersion: version });
    assert.equal(first.status, 200, JSON.stringify(first.body));

    // Só cabe UM caso não resolvido por conta (`risk_cases_one_open_per_subject`, 0051): o segundo nasce depois do primeiro encerrar.
    await resolveRiskCase(firstCase);
    const secondCase = await createRiskCase(accountId);

    assertRefused(
      await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: secondCase, expectedVersion: first.body.data.version }),
      'risk_case_already_linked',
    );
    // O segundo caso nunca teve a prioridade tocada por este pedido.
    assert.equal(await riskCasePriority(secondCase), 'normal');
  });

  test('caso já RESOLVIDO também liga: o art. 20 revisa decisão que já foi tomada', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId);
    await resolveRiskCase(caseId);
    const { id, version } = await createAutomatedReviewRequestFor(accountId);
    const res = await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: version });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.riskCaseId, caseId);
  });
});

describe('trocar o sujeito derruba o vínculo com o caso', () => {
  test('conta A → conta B: riskCaseId volta a null, com nota e auditoria, e o caso da conta B pode ser ligado', async () => {
    const accountA = await insertAccount(owner, 'passenger');
    const accountB = await insertAccount(owner, 'passenger');
    const caseA = await createRiskCase(accountA);
    const caseB = await createRiskCase(accountB);
    const { id, version } = await createAutomatedReviewRequestFor(accountA);
    const linked = await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseA, expectedVersion: version });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));

    const moved = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: accountB, expectedVersion: linked.body.data.version });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.data.riskCaseId, null, 'o caso da conta A não pode sobreviver no pedido da conta B');
    const lastLink = (await eventsOf(id)).filter((event) => event.kind === 'subject_linked').at(-1);
    assert.match(lastLink?.note ?? '', /caso do antifraude removido/);
    const audit = await auditRow('privacy_request.subject_linked', id);
    assert.equal(audit!.after['riskCaseUnlinked'], true);

    const relinked = await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseB, expectedVersion: moved.body.data.version });
    assert.equal(relinked.status, 200, JSON.stringify(relinked.body));
    assert.equal(relinked.body.data.riskCaseId, caseB);
  });

  test('revincular a MESMA conta preserva o caso', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId);
    const { id, version } = await createAutomatedReviewRequestFor(accountId);
    const linked = await post(dono, `/privacy/requests/${id}/risk-case`, { riskCaseId: caseId, expectedVersion: version });
    const same = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: accountId, expectedVersion: linked.body.data.version });
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.equal(same.body.data.riskCaseId, caseId);
  });
});
