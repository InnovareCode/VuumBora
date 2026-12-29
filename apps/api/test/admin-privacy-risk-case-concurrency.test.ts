/**
 * Concorrência REAL de `POST /v1/admin/privacy/requests/:id/risk-case` (fase L7, art. 20) contra o
 * Postgres de verdade — o que `admin-privacy-risk-case-route.test.ts` NÃO cobre (ele prova as regras,
 * mas sempre com chamadas sequenciais).
 *
 * Mesma receita DETERMINÍSTICA de `sql-concurrency.test.ts`: uma conexão crua (`pg.Client`, fora do pool
 * da aplicação) SEGURA a linha com `FOR UPDATE` dentro de uma transação aberta; a chamada HTTP real (que
 * passa pelo `service.linkRiskCase`/`service.resolveCase`, usando o POOL da aplicação) tem de FICAR
 * ESPERANDO o lock (confirmado em `pg_stat_activity`, nunca por `sleep` cego); só então a conexão crua
 * libera, e o que a chamada HTTP viu depois disso prova se o código trava a linha certa ou não.
 *
 * Três frentes pedidas pelo Atlas:
 *  (A) dois PEDIDOS diferentes ligando ao MESMO caso ao mesmo tempo — sem o `FOR UPDATE` de
 *      `lockCaseById`, o segundo computaria `priorityWasRaised` a partir de uma leitura ANTIGA da
 *      prioridade (lida antes do commit do primeiro), mesmo que a UPDATE final não duplique a versão.
 *  (B) ligar x RESOLVER o caso — as duas mexem no MESMO `risk_cases`; o lock garante que quem resolve
 *      com uma versão capturada antes da corrida é corretamente recusado se o vínculo correu primeiro.
 *  (C) ligar x TROCAR O TITULAR — as duas mexem no MESMO `privacy_requests`; nos dois sentidos, quem
 *      perde a corrida vê `request_conflict`, nunca aplica a mutação em cima de dado velho.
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
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

class NullMailbox implements MailPort {
  async send(_message: MailMessage): Promise<void> {}
}

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
let app: FastifyInstance;

interface Session { readonly id: string; readonly email: string; readonly cookie: string; readonly csrf: string }

async function session(role: AdminRole): Promise<Session> {
  const email = `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
  const created = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, email, `$2b$04$${'x'.repeat(53)}`, role],
  );
  const id = created.rows[0]!.id;
  const grant = await startAdminSession(pool, { id, name: `Admin ${role}`, email, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'teste' });
  return { id, email, cookie: grant.rawToken, csrf: grant.csrfToken };
}

const postPrivacy = (s: Session, url: string, body: unknown = {}) => send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body });
const postRisk = (s: Session, url: string, body: unknown = {}, idempotencyKey: string = randomUUID()) =>
  send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body, headers: { 'idempotency-key': idempotencyKey } });

async function createRiskCase(accountId: string, priority: 'normal' | 'high' = 'normal'): Promise<string> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO risk_cases (subject_account_id, subject_kind, priority) VALUES ($1, 'passenger', $2) RETURNING id`,
    [accountId, priority],
  );
  return result.rows[0]!.id;
}

async function createAutomatedReviewRequestFor(dono: Session, accountId: string): Promise<{ id: string; version: number }> {
  const created = await postPrivacy(dono, `/privacy/requests`, {
    type: 'automated_review', requesterEmail: `pedido-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt: new Date().toISOString().slice(0, 10),
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const linked = await postPrivacy(dono, `/privacy/requests/${created.body.data.id}/subject`, {
    subjectKind: 'account', subjectId: accountId, expectedVersion: created.body.data.version,
  });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  return { id: created.body.data.id, version: linked.body.data.version };
}

const caseRow = async (id: string) =>
  (await owner.query<{ priority: string; status: string; version: number }>(`SELECT priority, status, version FROM risk_cases WHERE id = $1`, [id])).rows[0]!;

const auditRow = async (action: string, targetId: string) =>
  (await owner.query<{ after: Record<string, unknown> }>(
    `SELECT after FROM admin_audit_log WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC LIMIT 1`,
    [action, targetId],
  )).rows[0];

const eventsOf = async (requestId: string) =>
  (await owner.query<{ kind: string; note: string | null }>(
    `SELECT kind, note FROM privacy_request_events WHERE request_id = $1 ORDER BY created_at ASC`,
    [requestId],
  )).rows;

let dono: Session;

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  app = await buildApp({ mail: new NullMailbox() });
  await app.ready();
  dono = await session('dono');
});

after(async () => {
  await app.close();
  await owner.end();
  await shutdown();
});

// ---------------------------------------------------------------------------------------------------------------------
// Infra da espera determinística (mesmo padrão de sql-concurrency.test.ts, adaptado para uma conexão crua ÚNICA
// que segura o lock e a chamada HTTP real, cujo pid não controlamos — por isso espera por QUALQUER backend
// preso num lock da tabela certa, não por um pid específico).
// ---------------------------------------------------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function openRawConn(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: OWNER_DATABASE_URL });
  await client.connect();
  return client;
}

/** Espera (sem tempo fixo) ALGUM backend aparecer esperando um lock cuja query cita `table`. Falha em 5s. */
async function waitUntilSomeoneBlockedOn(table: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const r = await owner.query<{ pid: number }>(
      `SELECT pid FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE $1`,
      [`%${table}%`],
    );
    if (r.rows.length > 0) return;
    await sleep(15);
  }
  assert.fail(`nenhum backend ficou esperando lock em "${table}": a rota não está serializando por aqui`);
}

// =========================================================================================================
// (A) dois PEDIDOS diferentes ligando ao MESMO caso ao mesmo tempo
// =========================================================================================================

describe('concorrência: dois pedidos ligando ao mesmo caso', () => {
  test('o segundo a chegar vê a prioridade JÁ alta (não computa "elevada" com dado velho) e a versão do caso sobe só uma vez', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId, 'normal');
    const before = await caseRow(caseId);
    assert.equal(before.priority, 'normal');

    const request1 = await createAutomatedReviewRequestFor(dono, accountId);
    const request2 = await createAutomatedReviewRequestFor(dono, accountId);

    // Segura a linha do CASO como se o vínculo do pedido 1 já tivesse lido a prioridade e feito a subida,
    // mas ainda não tivesse comitado — exatamente o estado em que o `lockCaseById` do pedido 2 tem de
    // ESPERAR em vez de ler 'normal' por fora da transação.
    const holder = await openRawConn();
    await holder.query('BEGIN');
    await holder.query('SELECT * FROM risk_cases WHERE id = $1 FOR UPDATE', [caseId]);
    await holder.query(`UPDATE risk_cases SET priority = 'high', version = version + 1 WHERE id = $1 AND priority <> 'high'`, [caseId]);

    const pending = postPrivacy(dono, `/privacy/requests/${request2.id}/risk-case`, { riskCaseId: caseId, expectedVersion: request2.version });
    await waitUntilSomeoneBlockedOn('risk_cases');
    await holder.query('COMMIT');
    await holder.end();

    const result = await pending;
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.riskCaseId, caseId);

    const after = await caseRow(caseId);
    assert.equal(after.priority, 'high');
    assert.equal(after.version, before.version + 1, 'a versão do caso sobe UMA vez só (a UPDATE do pedido 2 não encontra priority<>high)');

    // A prova que importa: o pedido 2 NÃO pode se gabar de ter "elevado" uma prioridade que já estava alta
    // quando a transação dele de fato rodou (provaria que leu a linha sem travar, por fora da corrida real).
    const audit = await auditRow('privacy_request.risk_case_linked', request2.id);
    assert.ok(audit, 'auditoria do vínculo do pedido 2 gravada');
    assert.equal(audit!.after['priorityRaised'], false, 'a leitura da prioridade dentro da transação travada tem de ver o valor JÁ atualizado');
    const linkedEvent = (await eventsOf(request2.id)).find((e) => e.kind === 'risk_case_linked');
    assert.doesNotMatch(linkedEvent?.note ?? '', /elevada/, 'nota não pode dizer "elevada" para uma prioridade que já estava alta');
  });
});

// =========================================================================================================
// (B) ligar x RESOLVER o caso
// =========================================================================================================

describe('concorrência: ligar ao caso x resolver o caso', () => {
  test('o vínculo ganha a corrida pelo lock do caso; resolver com a versão de antes vê case_conflict (409), não aplica a decisão calado', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId, 'normal');
    const v0 = (await caseRow(caseId)).version;
    const request = await createAutomatedReviewRequestFor(dono, accountId);

    const holder = await openRawConn();
    await holder.query('BEGIN');
    await holder.query('SELECT * FROM risk_cases WHERE id = $1 FOR UPDATE', [caseId]);

    // Só o vínculo entra na fila do lock enquanto `holder` segura a linha.
    const pendingLink = postPrivacy(dono, `/privacy/requests/${request.id}/risk-case`, { riskCaseId: caseId, expectedVersion: request.version });
    await waitUntilSomeoneBlockedOn('risk_cases');
    await holder.query('COMMIT');
    await holder.end();

    const linkResult = await pendingLink;
    assert.equal(linkResult.status, 200, JSON.stringify(linkResult.body));

    // O admin que ia resolver tinha carregado o caso ANTES do vínculo acontecer (versão v0) — a mesma
    // corrida real em que duas pessoas trabalham o mesmo caso ao mesmo tempo, uma sem saber da outra.
    const resolveResult = await postRisk(dono, `/risk/cases/${caseId}/resolve`, { resolution: 'dismissed', note: 'Revisado depois do vínculo com o pedido LGPD.', expectedVersion: v0 });
    assert.equal(resolveResult.status, 409, JSON.stringify(resolveResult.body));
    assert.equal(resolveResult.body?.error?.code, 'case_conflict', 'recusar com a versão velha, não resolver calado em cima do vínculo que acabou de subir a prioridade');

    const after = await caseRow(caseId);
    assert.equal(after.priority, 'high', 'o vínculo valeu');
    assert.equal(after.status, 'open', 'a resolução recusada não pode ter mudado o status');
  });

  test('(sentido oposto) resolver ganha a corrida; o vínculo que vem depois ainda liga e sobe a prioridade do caso já resolvido', async () => {
    const accountId = await insertAccount(owner, 'passenger');
    const caseId = await createRiskCase(accountId, 'normal');
    const v0 = (await caseRow(caseId)).version;
    const request = await createAutomatedReviewRequestFor(dono, accountId);

    const holder = await openRawConn();
    await holder.query('BEGIN');
    await holder.query('SELECT * FROM risk_cases WHERE id = $1 FOR UPDATE', [caseId]);

    const pendingResolve = postRisk(dono, `/risk/cases/${caseId}/resolve`, { resolution: 'dismissed', note: 'Resolvido antes de qualquer vínculo LGPD aparecer.', expectedVersion: v0 });
    await waitUntilSomeoneBlockedOn('risk_cases');
    await holder.query('COMMIT');
    await holder.end();

    const resolveResult = await pendingResolve;
    assert.equal(resolveResult.status, 200, JSON.stringify(resolveResult.body));

    const linkResult = await postPrivacy(dono, `/privacy/requests/${request.id}/risk-case`, { riskCaseId: caseId, expectedVersion: request.version });
    assert.equal(linkResult.status, 200, `art. 20 revisa decisão que acabou de ser tomada: ${JSON.stringify(linkResult.body)}`);

    const after = await caseRow(caseId);
    assert.equal(after.status, 'resolved');
    assert.equal(after.priority, 'high');
  });
});

// =========================================================================================================
// (C) ligar x TROCAR O TITULAR
// =========================================================================================================

describe('concorrência: ligar ao caso x trocar o titular do mesmo pedido', () => {
  test('o vínculo ganha a corrida pelo lock do PEDIDO; trocar o titular com a versão de antes vê request_conflict (409)', async () => {
    const accountA = await insertAccount(owner, 'passenger');
    const accountB = await insertAccount(owner, 'passenger');
    const caseA = await createRiskCase(accountA);
    const request = await createAutomatedReviewRequestFor(dono, accountA);
    const v0 = request.version;

    const holder = await openRawConn();
    await holder.query('BEGIN');
    await holder.query('SELECT * FROM privacy_requests WHERE id = $1 FOR UPDATE', [request.id]);

    const pendingLink = postPrivacy(dono, `/privacy/requests/${request.id}/risk-case`, { riskCaseId: caseA, expectedVersion: v0 });
    await waitUntilSomeoneBlockedOn('privacy_requests');
    await holder.query('COMMIT');
    await holder.end();

    const linkResult = await pendingLink;
    assert.equal(linkResult.status, 200, JSON.stringify(linkResult.body));

    // Outro admin tinha aberto o mesmo pedido ANTES do vínculo e tenta trocar o titular com a versão velha.
    const subjectResult = await postPrivacy(dono, `/privacy/requests/${request.id}/subject`, { subjectKind: 'account', subjectId: accountB, expectedVersion: v0 });
    assert.equal(subjectResult.status, 409, JSON.stringify(subjectResult.body));
    assert.equal(subjectResult.body?.error?.code, 'request_conflict');

    const detail = await send(app, 'GET', `/privacy/requests/${request.id}`, { cookie: dono.cookie });
    assert.equal(detail.body.data.riskCaseId, caseA, 'a troca recusada não pode ter mexido no vínculo que acabou de valer');
  });

  test('(sentido oposto) trocar o titular ganha a corrida; o vínculo que vem depois, com a versão de antes, vê request_conflict (409)', async () => {
    const accountA = await insertAccount(owner, 'passenger');
    const accountB = await insertAccount(owner, 'passenger');
    const caseA = await createRiskCase(accountA);
    const request = await createAutomatedReviewRequestFor(dono, accountA);
    const v0 = request.version;

    const holder = await openRawConn();
    await holder.query('BEGIN');
    await holder.query('SELECT * FROM privacy_requests WHERE id = $1 FOR UPDATE', [request.id]);

    const pendingSubject = postPrivacy(dono, `/privacy/requests/${request.id}/subject`, { subjectKind: 'account', subjectId: accountB, expectedVersion: v0 });
    await waitUntilSomeoneBlockedOn('privacy_requests');
    await holder.query('COMMIT');
    await holder.end();

    const subjectResult = await pendingSubject;
    assert.equal(subjectResult.status, 200, JSON.stringify(subjectResult.body));

    // O vínculo foi preparado contra a conta A, com a versão de ANTES da troca — a conta mudou debaixo dele.
    const linkResult = await postPrivacy(dono, `/privacy/requests/${request.id}/risk-case`, { riskCaseId: caseA, expectedVersion: v0 });
    assert.equal(linkResult.status, 409, JSON.stringify(linkResult.body));
    assert.equal(linkResult.body?.error?.code, 'request_conflict');

    const detail = await send(app, 'GET', `/privacy/requests/${request.id}`, { cookie: dono.cookie });
    assert.equal(detail.body.data.riskCaseId, null, 'nenhum vínculo pode ter colado depois que o titular trocou para B');
  });
});
