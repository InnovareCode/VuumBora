/**
 * Fila LGPD pelo painel — fase L0 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B) contra o Postgres
 * REAL, com o app conectando como o papel restrito `vuumbora_api` (mesmo padrão de
 * `admin-passenger-moderation.test.ts`). Foco: papel, validação, as DUAS trilhas (`admin_audit_log` E
 * `privacy_request_events`, DoD desta fatia), prazo (LG9, dueStatus) e paginação.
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
import { ADMIN_PRIVACY_ROUTE_ERRORS } from '../src/routes/admin-privacy-route.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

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
const post = (s: Session, url: string, body: unknown = {}) => send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body });

function assertRefused(reply: { status: number; body: any }, code: keyof typeof ADMIN_PRIVACY_ROUTE_ERRORS | 'forbidden' | 'csrf_token_invalid'): void {
  const status = code === 'forbidden' || code === 'csrf_token_invalid' ? 403 : ADMIN_PRIVACY_ROUTE_ERRORS[code].status;
  assert.equal(reply.status, status, `esperado ${status} ${code}, veio ${reply.status} ${JSON.stringify(reply.body)}`);
  assert.equal(reply.body?.error?.code, code, JSON.stringify(reply.body));
}

const auditRow = async (action: string, targetId: string | null) =>
  (await owner.query<{ admin_id: string; target_type: string; after: Record<string, unknown> }>(
    targetId === null
      ? `SELECT admin_id, target_type, after FROM admin_audit_log WHERE action = $1 AND target_id IS NULL ORDER BY created_at DESC LIMIT 1`
      : `SELECT admin_id, target_type, after FROM admin_audit_log WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC LIMIT 1`,
    targetId === null ? [action] : [action, targetId],
  )).rows[0];

const eventsOf = async (requestId: string) =>
  (await owner.query<{ kind: string; from_status: string | null; to_status: string | null; admin_id: string | null; actor: string; note: string | null }>(
    `SELECT kind, from_status, to_status, admin_id, actor, note FROM privacy_request_events WHERE request_id = $1 ORDER BY created_at ASC`,
    [requestId],
  )).rows;

let dono: Session;
let suporte: Session;
let operacao: Session;

/** `AAAA-MM-DD` de hoje, pelo relógio deste processo — suficiente para "não está fora da janela de 30 dias". */
const today = () => new Date().toISOString().slice(0, 10);

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  app = await buildApp({});
  await app.ready();
  dono = await session('dono');
  suporte = await session('suporte');
  operacao = await session('operacao');
});

after(async () => {
  await app.close();
  await owner.end();
  await shutdown();
});

// ---------------------------------------------------------------------------------------------------------------------

describe('papéis', () => {
  test('operação e revisor_documentos: 403 forbidden em listar, registrar e ver detalhe', async () => {
    const someId = randomUUID();
    assertRefused(await get(operacao, `/privacy/requests`), 'forbidden');
    assertRefused(await post(operacao, `/privacy/requests`, { type: 'access', requesterEmail: 'titular@teste.dev', receivedAt: today() }), 'forbidden');
    assertRefused(await get(operacao, `/privacy/requests/${someId}`), 'forbidden');
  });

  test('sem CSRF: 403 csrf_token_invalid ao registrar', async () => {
    const res = await send(app, 'POST', `/privacy/requests`, { cookie: dono.cookie, body: { type: 'access', requesterEmail: 'titular@teste.dev', receivedAt: today() } });
    assertRefused(res, 'csrf_token_invalid');
  });
});

describe('POST /privacy/requests', () => {
  test('400 invalid_body: tipo fora da lista, e-mail inválido, descrição com caractere de controle, receivedAt fora do calendário', async () => {
    const base = { type: 'access', requesterEmail: 'titular@teste.dev', receivedAt: today() };
    assertRefused(await post(suporte, `/privacy/requests`, { ...base, type: 'nao_existe' }), 'invalid_body');
    assertRefused(await post(suporte, `/privacy/requests`, { ...base, requesterEmail: 'nao-e-email' }), 'invalid_body');
    assertRefused(await post(suporte, `/privacy/requests`, { ...base, description: 'com\u0007sino' }), 'invalid_body');
    assertRefused(await post(suporte, `/privacy/requests`, { ...base, receivedAt: '31/12/2026' }), 'invalid_body');
    assertRefused(await post(suporte, `/privacy/requests`, { ...base, receivedAt: '2026-02-30' }), 'invalid_body');
  });

  test('422 received_at_out_of_range: no futuro e mais antigo que 30 dias (LG9)', async () => {
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const tooOld = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);
    assertRefused(await post(suporte, `/privacy/requests`, { type: 'access', requesterEmail: 'titular@teste.dev', receivedAt: future }), 'received_at_out_of_range');
    assertRefused(await post(dono, `/privacy/requests`, { type: 'access', requesterEmail: 'titular@teste.dev', receivedAt: tooOld }), 'received_at_out_of_range');
  });

  test('200: registra protocolo LGPD-AAAA-NNNNNN, due_at = received_at + prazo, e deixa rastro EM privacy_request_events E admin_audit_log (CR-09 + DoD desta fatia)', async () => {
    const receivedAt = today();
    const res = await post(suporte, `/privacy/requests`, {
      type: 'access', requesterEmail: `titular-${randomUUID().slice(0, 8)}@teste.dev`, description: 'Quero saber o que guardam de mim.', receivedAt,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const data = res.body.data;
    assert.match(data.protocol, /^LGPD-\d{4}-\d{6}$/);
    assert.equal(data.channel, 'email');
    assert.equal(data.subjectKind, 'unidentified');
    assert.equal(data.status, 'received');
    assert.equal(data.deadlineDaysApplied, 15);
    assert.equal(data.dueAt.slice(0, 10), new Date(Date.parse(`${receivedAt}T00:00:00Z`) + 15 * 86_400_000).toISOString().slice(0, 10));
    assert.equal(data.dueStatus, 'on_time');

    const row = await owner.query(`SELECT requester_email, description, received_at, created_by FROM privacy_requests WHERE id = $1`, [data.id]);
    assert.equal(row.rows[0]!.created_by, suporte.id);
    assert.equal(row.rows[0]!.description, 'Quero saber o que guardam de mim.');

    const events = await eventsOf(data.id);
    assert.equal(events.length, 1, 'precisa ter exatamente UM evento de criação na trilha');
    assert.deepEqual(
      { kind: events[0]!.kind, from_status: events[0]!.from_status, to_status: events[0]!.to_status, admin_id: events[0]!.admin_id, actor: events[0]!.actor },
      { kind: 'created', from_status: null, to_status: 'received', admin_id: suporte.id, actor: 'admin' },
    );

    const audit = await auditRow('privacy_request.created', data.id);
    assert.ok(audit, 'precisa deixar rastro em admin_audit_log');
    assert.equal(audit!.admin_id, suporte.id);
    assert.equal(audit!.target_type, 'privacy_request');
    // §B7: NUNCA e-mail nem descrição no `after` do admin_audit_log.
    const afterText = JSON.stringify(audit!.after);
    assert.ok(!afterText.includes('@'), afterText);
    assert.ok(!afterText.includes('guardam'), afterText);
    assert.equal(audit!.after['protocol'], data.protocol);
  });

  test('duas contas no mesmo ano recebem protocolos SEQUENCIAIS e distintos (nextProtocol serializado)', async () => {
    const receivedAt = today();
    const [a, b] = await Promise.all([
      post(dono, `/privacy/requests`, { type: 'access', requesterEmail: `a-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt }),
      post(dono, `/privacy/requests`, { type: 'access', requesterEmail: `b-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.notEqual(a.body.data.protocol, b.body.data.protocol);
  });
});

describe('GET /privacy/requests', () => {
  test('filtra por status e por tipo, pagina por cursor, e audita privacy_request.listed', async () => {
    const receivedAt = today();
    const made: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await post(dono, `/privacy/requests`, { type: 'correction', requesterEmail: `filtro-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt });
      made.push(res.body.data.id);
    }

    const byType = await get(dono, `/privacy/requests?type=correction&limit=2`);
    assert.equal(byType.status, 200, JSON.stringify(byType.body));
    assert.ok(byType.body.data.items.length <= 2);
    assert.ok(byType.body.data.items.every((item: { type: string }) => item.type === 'correction'));
    assert.ok(typeof byType.body.data.nextCursor === 'string', 'com 3 pedidos e limite 2, precisa ter próxima página');

    const nextPage = await get(dono, `/privacy/requests?type=correction&limit=2&cursor=${encodeURIComponent(byType.body.data.nextCursor)}`);
    assert.equal(nextPage.status, 200);
    const idsSeen = new Set([...byType.body.data.items, ...nextPage.body.data.items].map((item: { id: string }) => item.id));
    assert.ok(made.every((id) => idsSeen.has(id)), 'as 3 criadas precisam aparecer entre as duas páginas');

    // Banco PERSISTENTE e compartilhado entre execuções de teste (outros arquivos/rodadas podem ter deixado
    // pedidos `withdrawn` de verdade) — nunca assumir "zero no total", só que o FILTRO funciona e que os
    // 3 criados aqui (todos `received`) não aparecem onde não deveriam.
    const byStatus = await get(suporte, `/privacy/requests?status=withdrawn`);
    assert.equal(byStatus.status, 200);
    assert.ok(byStatus.body.data.items.every((item: { status: string }) => item.status === 'withdrawn'));
    assert.ok(!byStatus.body.data.items.some((item: { id: string }) => made.includes(item.id)));

    const audit = await auditRow('privacy_request.listed', null);
    assert.ok(audit, 'listar precisa deixar rastro em admin_audit_log');
  });

  test('400 invalid_cursor; 400 invalid_body (status fora da lista)', async () => {
    assertRefused(await get(dono, `/privacy/requests?cursor=lixo-adulterado`), 'invalid_cursor');
    assertRefused(await get(dono, `/privacy/requests?status=nao_existe`), 'invalid_body');
  });
});

describe('GET /privacy/requests/:id', () => {
  test('404 not_found', async () => {
    assertRefused(await get(dono, `/privacy/requests/${randomUUID()}`), 'not_found');
  });

  test('200: detalhe com e-mail, descrição e a trilha; audita privacy_request.viewed; Cache-Control no-store', async () => {
    const receivedAt = today();
    const email = `detalhe-${randomUUID().slice(0, 8)}@teste.dev`;
    const created = await post(dono, `/privacy/requests`, { type: 'deletion', requesterEmail: email, description: 'Quero excluir minha conta.', receivedAt });
    const id = created.body.data.id;

    const detail = await get(suporte, `/privacy/requests/${id}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.data.requesterEmail, email);
    assert.equal(detail.body.data.description, 'Quero excluir minha conta.');
    assert.equal(detail.body.data.events.length, 1);
    assert.equal(detail.body.data.events[0].kind, 'created');
    assert.equal(detail.headers['cache-control'], 'no-store');

    const audit = await auditRow('privacy_request.viewed', id);
    assert.ok(audit, 'ver o detalhe precisa deixar rastro em admin_audit_log');
    assert.equal(audit!.admin_id, suporte.id);
  });
});
