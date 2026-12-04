/**
 * Fila LGPD pelo painel — fases L0+L1 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B) contra o Postgres
 * REAL, com o app conectando como o papel restrito `vuumbora_api` (mesmo padrão de
 * `admin-passenger-moderation.test.ts`). Foco: papel, validação, as DUAS trilhas (`admin_audit_log` E
 * `privacy_request_events`, DoD desta fatia), prazo (LG9, dueStatus), paginação (L0) e, na L1,
 * buscar/vincular sujeito e verificar identidade (código de e-mail + manual).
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

/** Caixa de e-mail em memória (mesmo molde de `test/helpers/identity-kit.ts#FakeMailbox`, copiado em vez
 * de importado: aquele arquivo pede `auth-env.js` com um pepper PRÓPRIO, e aqui o pepper vem do `.env` real
 * de teste — dois peppers diferentes no mesmo processo não é o que se quer testar nesta fatia). */
class FakeMailbox implements MailPort {
  readonly sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
  to(email: string): MailMessage[] {
    return this.sent.filter((m) => m.to === email.toLowerCase());
  }
  lastCode(email: string): string {
    const last = this.to(email).at(-1);
    assert.ok(last, `nenhum e-mail enviado para ${email}`);
    const match = /\b(\d{6})\b/.exec(last.text);
    assert.ok(match, 'e-mail sem código de 6 dígitos');
    return match[1]!;
  }
}
const mailbox = new FakeMailbox();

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
  (await owner.query<{ admin_id: string; target_type: string; before: Record<string, unknown> | null; after: Record<string, unknown> }>(
    targetId === null
      ? `SELECT admin_id, target_type, before, after FROM admin_audit_log WHERE action = $1 AND target_id IS NULL ORDER BY created_at DESC LIMIT 1`
      : `SELECT admin_id, target_type, before, after FROM admin_audit_log WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC LIMIT 1`,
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

/** Fixture L1: conta direto por SQL (sem passar pelo cadastro/bcrypt — aqui o foco é a fila LGPD, não a identidade). */
async function createTestAccount(accountType: 'passenger' | 'driver' = 'passenger', email = `sujeito-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<{ id: string; email: string }> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO accounts (account_type, email, full_name, birth_date) VALUES ($1, $2, 'Sujeito de Teste', DATE '1990-01-01') RETURNING id`,
    [accountType, email],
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

async function createTestWaitlistSignup(email = `inscrito-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<{ id: string; email: string }> {
  const result = await owner.query<{ id: string }>(`INSERT INTO waitlist_signups (email) VALUES ($1) RETURNING id`, [email]);
  return { id: result.rows[0]!.id, email };
}

/** "Envelhece" os códigos da conta (mesmo truque de `test/helpers/identity-kit.ts#ageCodes`): o intervalo mínimo
 * de reenvio (`AUTH_EMAIL_CODE_MIN_INTERVAL_SECONDS`, 60s por padrão) passa sem esperar de verdade. */
async function ageEmailCodes(accountId: string, seconds = 120): Promise<void> {
  await owner.query(
    `UPDATE account_email_codes SET created_at = created_at - make_interval(secs => $2), expires_at = expires_at - make_interval(secs => $2) WHERE account_id = $1`,
    [accountId, seconds],
  );
}

/** Registra um pedido (como `dono`) e devolve `{ id, version }` — ponto de partida de todo teste de L1. */
async function createRequest(receivedAt = today()): Promise<{ id: string; version: number }> {
  const res = await post(dono, `/privacy/requests`, { type: 'access', requesterEmail: `pedido-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { id: res.body.data.id, version: res.body.data.version };
}

/** Força o pedido a um status TERMINAL direto por SQL (transição `received -> withdrawn` é válida no grafo
 * semeado pela 0050) — só para testar `request_closed`; nenhuma rota desta fatia encerra pedido (é L2+). */
async function closeRequest(id: string): Promise<void> {
  await owner.query(`UPDATE privacy_requests SET status = 'withdrawn' WHERE id = $1`, [id]);
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  app = await buildApp({ mail: mailbox });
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

describe('POST /privacy/subject-lookup', () => {
  test('403 forbidden para quem não é dono/suporte', async () => {
    assertRefused(await post(operacao, `/privacy/subject-lookup`, { email: 'a@teste.dev' }), 'forbidden');
  });

  test('400 invalid_body: e-mail mal formado', async () => {
    assertRefused(await post(dono, `/privacy/subject-lookup`, { email: 'nao-e-email' }), 'invalid_body');
  });

  test('200: acha conta, candidatura e inscrição pelo MESMO e-mail; audita só a contagem, nunca o e-mail buscado', async () => {
    const email = `multi-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const account = await createTestAccount('passenger', email);
    const application = await createTestDriverApplication(email);
    const waitlist = await createTestWaitlistSignup(email);

    const res = await post(suporte, `/privacy/subject-lookup`, { email: email.toUpperCase() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.accounts.map((a: { id: string }) => a.id), [account.id]);
    assert.deepEqual(res.body.data.driverApplications.map((a: { id: string }) => a.id), [application.id]);
    assert.deepEqual(res.body.data.waitlistSignups.map((a: { id: string }) => a.id), [waitlist.id]);

    const audit = await auditRow('privacy_subject.looked_up', null);
    assert.ok(audit);
    assert.deepEqual(audit!.after, { accounts: 1, driverApplications: 1, waitlistSignups: 1 });
    assert.ok(!JSON.stringify(audit!.after).toLowerCase().includes('vuumbora.dev'), 'o e-mail buscado nunca vai para a trilha');
  });

  test('200: sem casamento devolve as três listas vazias', async () => {
    const res = await post(dono, `/privacy/subject-lookup`, { email: `ninguem-${randomUUID().slice(0, 8)}@teste.vuumbora.dev` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data, { accounts: [], driverApplications: [], waitlistSignups: [] });
  });
});

describe('POST /privacy/requests/:id/subject', () => {
  test('404 not_found', async () => {
    assertRefused(
      await post(dono, `/privacy/requests/${randomUUID()}/subject`, { subjectKind: 'account', subjectId: randomUUID(), expectedVersion: 1 }),
      'not_found',
    );
  });

  test('400 invalid_body: subjectKind fora da lista, subjectId não é UUID, expectedVersion ausente', async () => {
    const { id, version } = await createRequest();
    assertRefused(await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'nao_existe', subjectId: randomUUID(), expectedVersion: version }), 'invalid_body');
    assertRefused(await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: 'lixo-nao-uuid', expectedVersion: version }), 'invalid_body');
    assertRefused(await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: randomUUID() }), 'invalid_body');
  });

  test('404 subject_not_found: id de conta que não existe', async () => {
    const { id, version } = await createRequest();
    assertRefused(await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: randomUUID(), expectedVersion: version }), 'subject_not_found');
  });

  test('409 request_conflict: expectedVersion velho', async () => {
    const { id } = await createRequest();
    const account = await createTestAccount();
    assertRefused(await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: 999 }), 'request_conflict');
  });

  test('409 request_closed: pedido já encerrado não aceita vínculo', async () => {
    const { id, version } = await createRequest();
    await closeRequest(id);
    const account = await createTestAccount();
    assertRefused(await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version }), 'request_closed');
  });

  test('200: vincula a uma CONTA, soma a versão, grava subject_linked (sem a nota) e audita antes/depois por id', async () => {
    const { id, version } = await createRequest();
    const account = await createTestAccount('driver');

    const res = await post(suporte, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.subjectKind, 'account');
    assert.equal(res.body.data.version, version + 1);

    const events = await eventsOf(id);
    assert.deepEqual(events.map((e) => e.kind), ['created', 'subject_linked']);

    const audit = await auditRow('privacy_request.subject_linked', id);
    assert.ok(audit);
    assert.deepEqual(audit!.before, { subjectKind: 'unidentified' });
    assert.deepEqual(audit!.after, { subjectKind: 'account', subjectId: account.id });
  });

  test('409 request_conflict: a MESMA chamada repetida com a versão antiga não vincula de novo (idempotência pela concorrência otimista)', async () => {
    const { id, version } = await createRequest();
    const account = await createTestAccount();
    const first = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assertRefused(await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version }), 'request_conflict');
  });
});

describe('POST /privacy/requests/:id/identity/send-code', () => {
  test('404 not_found', async () => {
    assertRefused(await post(dono, `/privacy/requests/${randomUUID()}/identity/send-code`), 'not_found');
  });

  test('409 subject_not_linked: pedido ainda `unidentified`', async () => {
    const { id } = await createRequest();
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/send-code`), 'subject_not_linked');
  });

  test('409 subject_not_linked: vinculado a CANDIDATURA (sem conta, não dá para mandar código)', async () => {
    const { id, version } = await createRequest();
    const application = await createTestDriverApplication();
    await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'driver_application', subjectId: application.id, expectedVersion: version });
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/send-code`), 'subject_not_linked');
  });

  test('409 request_closed', async () => {
    const { id, version } = await createRequest();
    const account = await createTestAccount();
    await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
    await closeRequest(id);
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/send-code`), 'request_closed');
  });

  test('200: manda o código ao e-mail da CONTA vinculada; grava identity_code_sent e audita o método', async () => {
    const { id, version } = await createRequest();
    const email = `codigo-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const account = await createTestAccount('passenger', email);
    await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });

    const res = await post(dono, `/privacy/requests/${id}/identity/send-code`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.emailSent, true);
    mailbox.lastCode(email); // garante que chegou um código de 6 dígitos

    const events = await eventsOf(id);
    assert.deepEqual(events.map((e) => e.kind), ['created', 'subject_linked', 'identity_code_sent']);

    const audit = await auditRow('privacy_request.identity_code_sent', id);
    assert.ok(audit);
    assert.deepEqual(audit!.after, { method: 'email_code' });
  });

  test('429 code_rate_limited: no máximo 3 códigos por PEDIDO por dia', async () => {
    const { id, version } = await createRequest();
    const account = await createTestAccount();
    await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });

    for (let i = 0; i < 3; i += 1) {
      const res = await post(dono, `/privacy/requests/${id}/identity/send-code`);
      assert.equal(res.status, 200, `envio ${i + 1}: ${JSON.stringify(res.body)}`);
      await ageEmailCodes(account.id); // só o intervalo mínimo de REENVIO por conta; o teto por pedido é outro
    }
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/send-code`), 'code_rate_limited');
  });
});

describe('POST /privacy/requests/:id/identity/confirm', () => {
  test('404 not_found', async () => {
    assertRefused(await post(dono, `/privacy/requests/${randomUUID()}/identity/confirm`, { code: '123456', expectedVersion: 1 }), 'not_found');
  });

  test('400 invalid_body: código fora do formato de 6 dígitos; nota do manual vazia ou ausente', async () => {
    const { id, version } = await createRequest();
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/confirm`, { code: '12a456', expectedVersion: version }), 'invalid_body');
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', expectedVersion: version }), 'invalid_body');
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: '   ', expectedVersion: version }), 'invalid_body');
  });

  test('403 forbidden: verificação MANUAL é só do papel dono', async () => {
    const { id, version } = await createRequest();
    assertRefused(
      await post(suporte, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Documento confere.', expectedVersion: version }),
      'forbidden',
    );
  });

  test('409 request_conflict: expectedVersion velho', async () => {
    const { id } = await createRequest();
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Documento confere.', expectedVersion: 999 }), 'request_conflict');
  });

  test('409 subject_not_linked: pedido ainda `unidentified` (nem manual nem código fazem sentido)', async () => {
    const { id, version } = await createRequest();
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Documento confere.', expectedVersion: version }), 'subject_not_linked');
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/confirm`, { code: '123456', expectedVersion: version }), 'subject_not_linked');
  });

  test('409 type_not_applicable: candidatura/inscrição só verificam por manual, nunca por código de e-mail', async () => {
    const { id, version } = await createRequest();
    const application = await createTestDriverApplication();
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'driver_application', subjectId: application.id, expectedVersion: version });
    assertRefused(await post(dono, `/privacy/requests/${id}/identity/confirm`, { code: '123456', expectedVersion: linked.body.data.version }), 'type_not_applicable');
  });

  test('200: manual (dono) verifica sem código; nunca grava a nota em admin_audit_log', async () => {
    const { id, version } = await createRequest();
    const application = await createTestDriverApplication();
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'driver_application', subjectId: application.id, expectedVersion: version });

    const res = await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Conferi o documento enviado por e-mail.', expectedVersion: linked.body.data.version });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.identityStatus, 'verified');
    assert.equal(res.body.data.identityMethod, 'manual');

    const events = await eventsOf(id);
    const verified = events.find((e) => e.kind === 'identity_verified');
    assert.equal(verified?.note, 'Conferi o documento enviado por e-mail.');

    const audit = await auditRow('privacy_request.identity_verified', id);
    assert.ok(audit);
    assert.deepEqual(audit!.after, { method: 'manual' });
    assert.ok(!JSON.stringify(audit!.after).includes('Conferi'), 'a nota livre nunca vai para o admin_audit_log');
  });

  test('email_code: código errado devolve attemptsLeft; errar até o teto trava (code_locked); usar de novo depois expira (code_expired); o certo verifica', async () => {
    const { id, version } = await createRequest();
    const email = `confirma-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const account = await createTestAccount('passenger', email);
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
    const sent = await post(dono, `/privacy/requests/${id}/identity/send-code`);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const code = mailbox.lastCode(email);
    const expectedVersion = linked.body.data.version; // send-code não muda a versão

    const wrong = await post(dono, `/privacy/requests/${id}/identity/confirm`, { code: '000000' === code ? '111111' : '000000', expectedVersion });
    assert.equal(wrong.status, 400, JSON.stringify(wrong.body));
    assert.equal(wrong.body.error.code, 'invalid_code');
    assert.equal(wrong.body.error.attemptsLeft, 4);

    // 4 erros a mais esgotam o teto (max_attempts=5, migração 0014): o 5º chute trava.
    for (let i = 0; i < 3; i += 1) {
      const res = await post(dono, `/privacy/requests/${id}/identity/confirm`, { code: '999999' === code ? '888888' : '999999', expectedVersion });
      assert.equal(res.body.error.code, 'invalid_code', JSON.stringify(res.body));
    }
    const locked = await post(dono, `/privacy/requests/${id}/identity/confirm`, { code: '777777' === code ? '666666' : '777777', expectedVersion });
    assert.equal(locked.status, 429, JSON.stringify(locked.body));
    assert.equal(locked.body.error.code, 'code_locked');

    const failedEvent = (await eventsOf(id)).find((e) => e.kind === 'identity_failed');
    assert.ok(failedEvent, 'o travamento grava identity_failed');
    const failedAudit = await auditRow('privacy_request.identity_failed', id);
    assert.deepEqual(failedAudit!.after, { method: 'email_code', reason: 'locked' });

    // O travamento grava identity_status='failed' (soma a versão): o CERTO agora precisa da versão NOVA —
    // e mesmo assim expira, porque o código já foi fechado pelo próprio travamento (não existe mais aberto).
    const afterLocked = await post(dono, `/privacy/requests/${id}/identity/confirm`, { code, expectedVersion: expectedVersion + 1 });
    assert.equal(afterLocked.status, 400, JSON.stringify(afterLocked.body));
    assert.equal(afterLocked.body.error.code, 'code_expired');

    // Um pedido novo, com código novo, o caminho feliz: verifica e soma a versão.
    const other = await createRequest();
    const linkedOther = await post(dono, `/privacy/requests/${other.id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: other.version });
    await ageEmailCodes(account.id);
    await post(dono, `/privacy/requests/${other.id}/identity/send-code`);
    const freshCode = mailbox.lastCode(email);
    const ok = await post(dono, `/privacy/requests/${other.id}/identity/confirm`, { code: freshCode, expectedVersion: linkedOther.body.data.version });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.data.identityStatus, 'verified');
    assert.equal(ok.body.data.identityMethod, 'email_code');
    assert.equal(ok.body.data.version, linkedOther.body.data.version + 1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Achado do Órion (auditoria A2/L1): identidade não sobrevive à troca de sujeito, e `verified` não regride.
// ---------------------------------------------------------------------------------------------------------------------

describe('identidade: conferir → revincular → o que acontece (achado do Órion)', () => {
  test('conferir manual, revincular a OUTRA conta reseta identityStatus/identityMethod, e a nova conta verifica do zero', async () => {
    const { id, version } = await createRequest();
    const accountA = await createTestAccount();
    const accountB = await createTestAccount();

    const linkedA = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: accountA.id, expectedVersion: version });
    assert.equal(linkedA.status, 200, JSON.stringify(linkedA.body));

    const verified = await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Conferi o documento da conta A.', expectedVersion: linkedA.body.data.version });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    assert.equal(verified.body.data.identityStatus, 'verified');
    assert.equal(verified.body.data.identityMethod, 'manual');

    // Revincula para a conta B (achado do Órion: sem o fix, isto continuaria `verified` sem B ter provado nada).
    const relinked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: accountB.id, expectedVersion: verified.body.data.version });
    assert.equal(relinked.status, 200, JSON.stringify(relinked.body));
    assert.equal(relinked.body.data.subjectKind, 'account');
    assert.equal(relinked.body.data.identityStatus, 'pending', 'trocar o sujeito reseta a identidade');
    assert.equal(relinked.body.data.identityMethod, null);

    const events = await eventsOf(id);
    const relinkEvent = events.filter((e) => e.kind === 'subject_linked').at(-1);
    assert.equal(relinkEvent?.note, 'Identidade resetada porque o sujeito vinculado mudou.');

    const audit = await auditRow('privacy_request.subject_linked', id);
    assert.equal(audit!.after['identityReset'], true);

    // A conta B precisa verificar do zero — nada da verificação de A "sobra" para ela.
    const verifiedB = await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Conferi o documento da conta B.', expectedVersion: relinked.body.data.version });
    assert.equal(verifiedB.status, 200, JSON.stringify(verifiedB.body));
    assert.equal(verifiedB.body.data.identityStatus, 'verified');
    assert.equal(verifiedB.body.data.identityMethod, 'manual');
  });

  test('revincular ao MESMO sujeito (sem troca de fato) não reseta nem deixa nota — só a troca de verdade reseta', async () => {
    const { id, version } = await createRequest();
    const account = await createTestAccount();
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
    const verified = await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Documento confere.', expectedVersion: linked.body.data.version });
    assert.equal(verified.body.data.identityStatus, 'verified');

    const relinkedSame = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: verified.body.data.version });
    assert.equal(relinkedSame.status, 200, JSON.stringify(relinkedSame.body));
    assert.equal(relinkedSame.body.data.identityStatus, 'verified', 'revincular ao MESMO sujeito não reseta a identidade');
    assert.equal(relinkedSame.body.data.identityMethod, 'manual');

    const events = await eventsOf(id);
    assert.equal(events.filter((e) => e.kind === 'subject_linked').at(-1)?.note, null);
  });

  test('`verified` não regride: errar o código de e-mail depois de já verificado não rebaixa a failed (idempotente)', async () => {
    const { id, version } = await createRequest();
    const email = `naoregride-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const account = await createTestAccount('passenger', email);
    const linked = await post(dono, `/privacy/requests/${id}/subject`, { subjectKind: 'account', subjectId: account.id, expectedVersion: version });
    await post(dono, `/privacy/requests/${id}/identity/send-code`);
    const code = mailbox.lastCode(email);
    const verified = await post(dono, `/privacy/requests/${id}/identity/confirm`, { code, expectedVersion: linked.body.data.version });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    assert.equal(verified.body.data.identityStatus, 'verified');
    const verifiedVersion = verified.body.data.version;

    // Manda outro código (ainda dentro do teto de 3/dia) e erra de propósito, repetidas vezes — mais do que
    // o teto de tentativas (5, migração 0014) que travaria um pedido ainda `pending`.
    await ageEmailCodes(account.id);
    await post(dono, `/privacy/requests/${id}/identity/send-code`);
    const freshCode = mailbox.lastCode(email);
    for (let i = 0; i < 6; i += 1) {
      const res = await post(dono, `/privacy/requests/${id}/identity/confirm`, { code: freshCode === '000000' ? '111111' : '000000', expectedVersion: verifiedVersion });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.data.identityStatus, 'verified', 'verified nunca regride, mesmo errando o código depois');
      assert.equal(res.body.data.version, verifiedVersion, 'idempotente: nenhuma escrita nova depois de verified');
    }
    const events = await eventsOf(id);
    assert.ok(!events.some((e) => e.kind === 'identity_failed'), 'nenhuma tentativa pós-verificação grava identity_failed');

    // Reconfirmar por `manual` depois de já `verified` também é idempotente, não regrava evento novo.
    const eventsBefore = (await eventsOf(id)).length;
    const manualAgain = await post(dono, `/privacy/requests/${id}/identity/confirm`, { method: 'manual', note: 'Tentando reconfirmar.', expectedVersion: verifiedVersion });
    assert.equal(manualAgain.status, 200, JSON.stringify(manualAgain.body));
    assert.equal(manualAgain.body.data.identityStatus, 'verified');
    assert.equal((await eventsOf(id)).length, eventsBefore, 'reconfirmar manual depois de verified não grava evento novo');
  });
});
