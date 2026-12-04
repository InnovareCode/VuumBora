/**
 * `GET /v1/privacy/exports/:token` — fase L2 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B5/§B6, LG4/LG5).
 * Rota PÚBLICA: sem sessão, sem cookie, sem CSRF — por isso `app.inject` chama a URL direto, sem o prefixo
 * `/v1/admin` do helper `send()` (que é só para o painel). Os tokens de teste nascem de verdade, pela rota
 * administrativa (`fulfil/export`), e são lidos do corpo do e-mail capturado — nunca fabricados à mão, para
 * provar o par inteiro (gerar → entregar → consumir).
 *
 * O caso de "mais de um resultado" (ver cabeçalho do pedido): uma conta com DOIS consentimentos
 * (`account_consents`) e um motorista com CINCO documentos (fixture padrão de
 * `favorite-rating-safety-db.test.ts`) — duas listas independentes, nenhuma das duas com `LIMIT`.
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
import { BASELINE_VERSION, ensureBaseline, insertAccount } from './helpers/legal-kit.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

interface SentMail { readonly to: string; readonly message: MailMessage }
class CapturingMailbox implements MailPort {
  readonly sent: SentMail[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push({ to: message.to, message });
  }
}

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
let app: FastifyInstance;
let mailbox: CapturingMailbox;

const TOTP_SECRET = Buffer.alloc(20, 9);
const encryptionKeyForTests = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));
const PASSWORD = 'Senha-de-teste-123';

interface Session { readonly id: string; readonly email: string; readonly cookie: string; readonly csrf: string }

async function session(role: AdminRole): Promise<Session> {
  const email = `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
  const bcrypt = await import('bcryptjs');
  const created = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, email, await bcrypt.hash(PASSWORD, 4), role],
  );
  const id = created.rows[0]!.id;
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

async function view(token: string) {
  const reply = await app.inject({ method: 'GET', url: `/v1/privacy/exports/${encodeURIComponent(token)}` });
  return { status: reply.statusCode, body: reply.body ? JSON.parse(reply.body) : null, headers: reply.headers };
}

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const randomPlate = () => `${letters(3)}${digits(1)}${letters(1)}${digits(2)}`;
function randomCpf(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (d.every((x) => x === d[0])) d[0] = (d[0]! + 1) % 10;
  for (const len of [9, 10]) d.push(((d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0) * 10) % 11) % 10);
  return d.join('');
}
const isoDaysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const VALID_UNTIL = isoDaysFromNow(300);

/** Motorista APROVADO com veículo e CINCO documentos (mesma fixture de favorite-rating-safety-db.test.ts) —
 * é a lista de "mais de um resultado" do lado do motorista (`findDriverDocumentsForExport`). */
async function approvedDriverWithVehicle(label: string, reviewerId: string): Promise<{ driverId: string; email: string }> {
  const driverId = await insertAccount(owner, 'driver', label);
  const email = (await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [driverId])).rows[0]!.email;
  await owner.query(
    `INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`,
    [email],
  );
  await owner.query(`SELECT * FROM link_driver_application($1, $2)`, [driverId, 'natal']);
  await owner.query(
    `UPDATE drivers SET cpf = $2, cnh_number = $3, cnh_category = 'B', cnh_expires_on = current_date + 365,
            address_postal_code = '59020000', address_street = 'Rua de Teste', address_number = '10',
            address_neighborhood = 'Tirol', address_city = 'Natal', address_state = 'RN'
      WHERE account_id = $1`,
    [driverId, randomCpf(), digits(11)],
  );
  const vehicle = await owner.query<{ id: string }>(
    `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`,
    [driverId, randomPlate()],
  );
  const vehicleId = vehicle.rows[0]!.id;
  for (const type of ['cnh', 'crlv', 'criminal_record', 'inss', 'profile_photo']) {
    const doc = await owner.query<{ id: string }>(
      `INSERT INTO driver_documents (driver_id, type_code, vehicle_id, storage_key, content_type, size_bytes, sha256)
       VALUES ($1, $2, $3, $4, 'image/jpeg', 204800, $5) RETURNING id`,
      [driverId, type, type === 'crlv' ? vehicleId : null, `driver-docs/${driverId}/${randomUUID()}.jpg`, 'a'.repeat(64)],
    );
    await owner.query(`UPDATE driver_documents SET status = 'submitted' WHERE id = $1`, [doc.rows[0]!.id]);
    await owner.query(`UPDATE driver_documents SET status = 'approved', reviewed_by = $2, expires_on = $3::date WHERE id = $1`, [
      doc.rows[0]!.id, reviewerId, ['cnh', 'crlv', 'criminal_record'].includes(type) ? VALID_UNTIL : null,
    ]);
  }
  await owner.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [driverId]);
  return { driverId, email };
}

const today = () => new Date().toISOString().slice(0, 10);

/** Fluxo completo (pedido → vínculo → identidade conferida → `fulfil/export` com STEP-UP próprio) até o
 * token de verdade, extraído do e-mail capturado. Nunca fabrica o token à mão. */
async function tokenFor(subjectKind: 'account' | 'driver_application' | 'waitlist', subjectId: string): Promise<string> {
  const admin = await session('dono');
  const created = await post(admin, `/privacy/requests`, { type: 'access', requesterEmail: `pedido-${randomUUID().slice(0, 8)}@teste.dev`, receivedAt: today() });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const requestId = created.body.data.id;
  const linked = await post(admin, `/privacy/requests/${requestId}/subject`, { subjectKind, subjectId, expectedVersion: created.body.data.version });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  const verified = await post(admin, `/privacy/requests/${requestId}/identity/confirm`, { method: 'manual', note: 'Documento conferido.', expectedVersion: linked.body.data.version });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const before = mailbox.sent.length;
  const exported = await post(admin, `/privacy/requests/${requestId}/fulfil/export`, { stepUp: await stepUp(admin) }, { 'idempotency-key': randomUUID() });
  assert.equal(exported.status, 200, JSON.stringify(exported.body));
  assert.equal(mailbox.sent.length, before + 1);
  const match = /\/v1\/privacy\/exports\/([A-Za-z0-9_-]+)/.exec(mailbox.sent[before]!.message.text);
  assert.ok(match, 'o e-mail precisa levar o link do token');
  return match![1]!;
}

let reviewerId = '';

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  // `account_consents` exige versão PUBLICADA (0021, fail-closed) para o documento + perfil da conta.
  await ensureBaseline(owner);
  mailbox = new CapturingMailbox();
  app = await buildApp({ mail: mailbox });
  await app.ready();
  const r = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Revisor', $1, $2, 'revisor_documentos') RETURNING id`,
    [`revisor-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, '$2b$04$' + '0'.repeat(53)],
  );
  reviewerId = r.rows[0]!.id;
});

after(async () => {
  await app.close();
  await owner.end();
  await shutdown();
});

const FORBIDDEN_SUBSTRINGS = ['password', 'ip_hash', 'storage_key', 'sha256', 'review_note', 'suspension_reason', 'reviewed_by', 'installation_id', 'suspended_by'];

describe('token malformado ou inexistente', () => {
  test('forma inválida (curto, caracteres fora do alfabeto): 404 not_found, sem consultar o banco', async () => {
    for (const bad of ['', 'a', '***', 'curto-demais']) {
      const res = await view(bad || 'x');
      assert.equal(res.status, 404, JSON.stringify(res.body));
      assert.equal(res.body.error.code, 'not_found');
    }
  });

  test('bem formado mas inexistente: 404 not_found (mesma resposta de vencido/usado — LG4)', async () => {
    const res = await view('a'.repeat(43));
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'not_found');
  });

  test('sempre Cache-Control: no-store, no sucesso e na recusa', async () => {
    const res = await view('a'.repeat(43));
    assert.equal(res.headers['cache-control'], 'no-store');
  });
});

describe('200: pacote de verdade, por tipo de sujeito', () => {
  test('account (passageiro) com DOIS consentimentos: a lista completa volta, sem truncar; sem dado proibido (LG5)', async () => {
    const accountId = await insertAccount(owner, 'passenger', 'export-passageiro');
    await owner.query(`INSERT INTO account_consents (account_id, document, version) VALUES ($1, 'terms_of_use', $2), ($1, 'privacy_policy', $2)`, [accountId, BASELINE_VERSION]);
    const token = await tokenFor('account', accountId);

    const res = await view(token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.headers['cache-control'], 'no-store');
    const subject = res.body.data.subject;
    assert.equal(subject.kind, 'account');
    assert.equal(subject.accountType, 'passenger');
    assert.equal(subject.consents.length, 2, 'as DUAS linhas de account_consents, não só uma');
    assert.deepEqual([...subject.consents].map((c: { document: string }) => c.document).sort(), ['privacy_policy', 'terms_of_use']);
    assert.ok(Array.isArray(subject.trips));
    assert.ok(Array.isArray(subject.devices));
    assert.ok(Array.isArray(subject.ratingsGiven));
    assert.ok(!('driver' in subject));

    const text = JSON.stringify(res.body);
    for (const bad of FORBIDDEN_SUBSTRINGS) assert.ok(!text.includes(bad), `o pacote nunca leva "${bad}" (LG5)`);
  });

  test('account (motorista) com CINCO documentos e 1 veículo: a lista completa de documentos volta', async () => {
    const { driverId } = await approvedDriverWithVehicle('export-motorista', reviewerId);
    const token = await tokenFor('account', driverId);

    const res = await view(token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const subject = res.body.data.subject;
    assert.equal(subject.accountType, 'driver');
    assert.ok(subject.driver, 'perfil de motorista precisa vir dentro do pacote');
    assert.equal(subject.driver.documents.length, 5, 'os CINCO documentos, não só um');
    assert.equal(subject.driver.vehicles.length, 1);
    assert.equal(subject.driver.status, 'approved');
    assert.ok(typeof subject.driver.cpf === 'string');

    const text = JSON.stringify(res.body);
    for (const bad of FORBIDDEN_SUBSTRINGS) assert.ok(!text.includes(bad), `o pacote nunca leva "${bad}" (LG5)`);
  });

  test('driver_application: pacote com os dados da candidatura', async () => {
    const application = await owner.query<{ id: string }>(
      `INSERT INTO driver_applications (name, email, phone, city, state) VALUES ('Candidato Export', $1, '84900000001', 'Natal', 'RN') RETURNING id`,
      [`candidato-export-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );
    const id = application.rows[0]!.id;
    const token = await tokenFor('driver_application', id);
    const res = await view(token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.subject.kind, 'driver_application');
    assert.equal(res.body.data.subject.name, 'Candidato Export');
  });

  test('waitlist: pacote com os dados da inscrição', async () => {
    const signup = await owner.query<{ id: string }>(
      `INSERT INTO waitlist_signups (email, profile) VALUES ($1, 'passenger') RETURNING id`,
      [`espera-export-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );
    const id = signup.rows[0]!.id;
    const token = await tokenFor('waitlist', id);
    const res = await view(token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.subject.kind, 'waitlist');
  });
});

describe('LG4: uso único, vencimento e access_log', () => {
  test('reusar o MESMO token depois de consumido: 404 not_found (nunca mais funciona)', async () => {
    const accountId = await insertAccount(owner, 'passenger', 'export-reuso');
    const token = await tokenFor('account', accountId);
    const first = await view(token);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const second = await view(token);
    assert.equal(second.status, 404, JSON.stringify(second.body));
    assert.equal(second.body.error.code, 'not_found');
  });

  test('token vencido (expires_at no passado): 404 not_found', async () => {
    const accountId = await insertAccount(owner, 'passenger', 'export-vencido');
    const token = await tokenFor('account', accountId);
    // `expires_at > created_at` é CHECK (0050): não dá para só "voltar no tempo" para antes de criado. Um
    // milissegundo depois do created_at já vence (o fluxo completo até aqui leva muito mais que isso).
    await owner.query(`UPDATE privacy_export_tokens SET expires_at = created_at + interval '1 millisecond' WHERE request_id = (
      SELECT request_id FROM privacy_export_tokens ORDER BY created_at DESC LIMIT 1
    )`);
    const res = await view(token);
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'not_found');
  });

  test('consumir grava access_log com o evento certo e o account_id do titular', async () => {
    const accountId = await insertAccount(owner, 'passenger', 'export-access-log');
    const token = await tokenFor('account', accountId);
    const before = Number((await owner.query<{ count: string }>(`SELECT count(*) AS count FROM access_log WHERE event = 'privacy_export_downloaded'`)).rows[0]!.count);
    const res = await view(token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rows = await owner.query<{ account_id: string | null }>(
      `SELECT account_id FROM access_log WHERE event = 'privacy_export_downloaded' ORDER BY occurred_at DESC LIMIT 1`,
    );
    assert.equal(Number((await owner.query<{ count: string }>(`SELECT count(*) AS count FROM access_log WHERE event = 'privacy_export_downloaded'`)).rows[0]!.count), before + 1);
    assert.equal(rows.rows[0]!.account_id, accountId);
  });

  test('consumir um pacote de driver_application grava access_log SEM account_id (sujeito sem conta)', async () => {
    const application = await owner.query<{ id: string }>(
      `INSERT INTO driver_applications (name, email, phone, city, state) VALUES ('Candidato Log', $1, '84900000002', 'Natal', 'RN') RETURNING id`,
      [`candidato-log-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );
    const token = await tokenFor('driver_application', application.rows[0]!.id);
    await view(token);
    const row = await owner.query<{ account_id: string | null }>(
      `SELECT account_id FROM access_log WHERE event = 'privacy_export_downloaded' ORDER BY occurred_at DESC LIMIT 1`,
    );
    assert.equal(row.rows[0]!.account_id, null);
  });
});
