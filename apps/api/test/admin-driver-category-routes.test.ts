/**
 * Concessão/revogação de categoria MODIFIER a um motorista específico (PG-03/CD-02, `docs/itens-abertos.md`
 * bloco 3) pelas ROTAS, contra o Postgres real. Mesma técnica de `admin-driver-application-decision.test.ts`
 * (sessão sem login/2FA via `startAdminSession`) + a receita de motorista aprovado de `driver-presence-db.test.ts`
 * (documentos aprovados são exigidos pelo gatilho `drivers_approval_blocked` — não dá para só fazer
 * `UPDATE drivers SET status = 'approved'`).
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import type { AdminRole } from '../src/domain/admin.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { createAdmin, pool, prepareDatabase, send, shutdown, startApp, type TestApp } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';

let t: TestApp;
before(async () => {
  await prepareDatabase();
  t = await startApp();
});
after(async () => {
  await t.app.close();
  await shutdown();
});

async function session(role: AdminRole = 'operacao', label?: string) {
  const admin = await createAdmin(role, label);
  const grant = await startAdminSession(pool, { id: admin.id, name: 'Admin Teste', email: admin.email, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'test' });
  return { admin, cookie: grant.rawToken, csrf: grant.csrfToken };
}

type Session = Awaited<ReturnType<typeof session>>;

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

/** Motorista num status dado — mesma receita de `test/driver-presence-db.test.ts`. */
async function makeDriver(label: string, reviewerId: string, finalStatus: 'pending' | 'approved' = 'approved'): Promise<string> {
  const driverId = await insertAccount(pool, 'driver', label);
  const email = (await pool.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [driverId])).rows[0]!.email;
  await pool.query(`INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`, [email]);
  await pool.query(`SELECT * FROM link_driver_application($1, $2)`, [driverId, 'natal']);
  await pool.query(
    `UPDATE drivers SET cpf = $2, cnh_number = $3, cnh_category = 'B', cnh_expires_on = current_date + 365,
            address_postal_code = '59020000', address_street = 'Rua de Teste', address_number = '10',
            address_neighborhood = 'Tirol', address_city = 'Natal', address_state = 'RN'
      WHERE account_id = $1`,
    [driverId, randomCpf(), digits(11)],
  );
  const vehicleId = (await pool.query<{ id: string }>(`INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`, [driverId, randomPlate()])).rows[0]!.id;
  if (finalStatus === 'pending') return driverId;

  for (const type of ['cnh', 'crlv', 'criminal_record', 'inss', 'profile_photo']) {
    const doc = await pool.query<{ id: string }>(
      `INSERT INTO driver_documents (driver_id, type_code, vehicle_id, storage_key, content_type, size_bytes, sha256)
       VALUES ($1, $2, $3, $4, 'image/jpeg', 204800, $5) RETURNING id`,
      [driverId, type, type === 'crlv' ? vehicleId : null, `driver-docs/${driverId}/${randomUUID()}.jpg`, 'a'.repeat(64)],
    );
    await pool.query(`UPDATE driver_documents SET status = 'submitted' WHERE id = $1`, [doc.rows[0]!.id]);
    await pool.query(`UPDATE driver_documents SET status = 'approved', reviewed_by = $2, expires_on = $3::date WHERE id = $1`, [
      doc.rows[0]!.id,
      reviewerId,
      ['cnh', 'crlv', 'criminal_record'].includes(type) ? VALID_UNTIL : null,
    ]);
  }
  await pool.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [driverId]);
  return driverId;
}

let reviewerId = '';
before(async () => {
  reviewerId = (await createAdmin('revisor_documentos', 'reviewer-cat')).id;
});

const grant = (s: Session, driverId: string, slug: string, idempotencyKey: string = randomUUID()) =>
  send(t.app, 'POST', `/drivers/${driverId}/categories/${slug}/grant`, { cookie: s.cookie, csrf: s.csrf, headers: { 'idempotency-key': idempotencyKey } });

const revoke = (s: Session, driverId: string, slug: string, idempotencyKey: string = randomUUID()) =>
  send(t.app, 'POST', `/drivers/${driverId}/categories/${slug}/revoke`, { cookie: s.cookie, csrf: s.csrf, headers: { 'idempotency-key': idempotencyKey } });

const list = (s: Session, driverId: string) => send(t.app, 'GET', `/drivers/${driverId}/categories`, { cookie: s.cookie, csrf: s.csrf });

describe('GET /drivers/:driverId/categories', () => {
  test('lista toda categoria MODIFIER com status null quando o motorista nunca candidatou', async () => {
    const admin = await session('operacao', 'list-none');
    const driverId = await makeDriver('list-none', reviewerId);

    const reply = await list(admin, driverId);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const items = reply.body.data.items as Array<{ categorySlug: string; status: string | null }>;
    assert.ok(items.some((i) => i.categorySlug === 'motorista_mulher' && i.status === null));
    assert.ok(items.some((i) => i.categorySlug === 'pet' && i.status === null));
    // base_tier não aparece — só categoria MODIFIER se candidata/concede individualmente.
    assert.ok(!items.some((i) => i.categorySlug === 'vuumbora'));
  });

  test('404 driver não encontrado', async () => {
    const admin = await session('operacao', 'list-404');
    const reply = await list(admin, randomUUID());
    assert.equal(reply.status, 404);
  });

  test('suporte não acessa (403)', async () => {
    const admin = await session('suporte', 'list-403');
    const driverId = await makeDriver('list-403', reviewerId);
    const reply = await list(admin, driverId);
    assert.equal(reply.status, 403, JSON.stringify(reply.body));
  });
});

describe('POST .../grant', () => {
  test('concede motorista_mulher: 200, status active, e audita', async () => {
    const admin = await session('dono', 'grant-happy');
    const driverId = await makeDriver('grant-happy', reviewerId);

    const reply = await grant(admin, driverId, 'motorista_mulher');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.status, 'active');
    assert.equal(reply.body.data.categorySlug, 'motorista_mulher');

    const row = (await pool.query(`SELECT status, reviewed_by FROM driver_category_eligibility WHERE driver_id = $1 AND category_slug = 'motorista_mulher'`, [driverId])).rows[0];
    assert.equal(row.status, 'active');
    assert.equal(row.reviewed_by, admin.admin.id);

    const audited = await pool.query(`SELECT action FROM admin_audit_log WHERE target_id = $1 AND action = 'driver_category.granted'`, [driverId]);
    assert.equal(audited.rowCount, 1);
  });

  test('conceder de novo (já active) é 200 de novo, idempotente por RESULTADO — sem segunda auditoria', async () => {
    const admin = await session('dono', 'grant-twice');
    const driverId = await makeDriver('grant-twice', reviewerId);

    const first = await grant(admin, driverId, 'pet');
    assert.equal(first.status, 200);
    const second = await grant(admin, driverId, 'pet', randomUUID());
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.data.status, 'active');

    const audited = await pool.query(`SELECT count(*)::int AS n FROM admin_audit_log WHERE target_id = $1 AND action = 'driver_category.granted'`, [driverId]);
    assert.equal(audited.rows[0].n, 1, 'conceder o que já está active não duplica auditoria');
  });

  test('repetir com a MESMA Idempotency-Key devolve a mesma resposta', async () => {
    const admin = await session('dono', 'grant-replay');
    const driverId = await makeDriver('grant-replay', reviewerId);
    const key = randomUUID();

    const first = await grant(admin, driverId, 'pet', key);
    const second = await grant(admin, driverId, 'pet', key);
    assert.equal(second.status, 200);
    assert.deepEqual(second.body.data, first.body.data);
  });

  test('motorista não approved: 409 driver_not_approved — nada é gravado', async () => {
    const admin = await session('dono', 'grant-pending');
    const driverId = await makeDriver('grant-pending', reviewerId, 'pending');

    const reply = await grant(admin, driverId, 'motorista_mulher');
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'driver_not_approved');

    const row = await pool.query(`SELECT 1 FROM driver_category_eligibility WHERE driver_id = $1`, [driverId]);
    assert.equal(row.rowCount, 0);
  });

  test('categoria base_tier (vuumbora): 400 invalid_category', async () => {
    const admin = await session('dono', 'grant-basetier');
    const driverId = await makeDriver('grant-basetier', reviewerId);
    const reply = await grant(admin, driverId, 'vuumbora');
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'invalid_category');
  });

  test('motorista inexistente: 404', async () => {
    const admin = await session('dono', 'grant-404');
    const reply = await grant(admin, randomUUID(), 'pet');
    assert.equal(reply.status, 404);
  });

  test('suporte não concede (403); sem Idempotency-Key é 400', async () => {
    const admin = await session('dono', 'grant-400key');
    const driverId = await makeDriver('grant-400key', reviewerId);
    const noKey = await send(t.app, 'POST', `/drivers/${driverId}/categories/pet/grant`, { cookie: admin.cookie, csrf: admin.csrf });
    assert.equal(noKey.status, 400);
    assert.equal(noKey.body.error.code, 'idempotency_key_required');

    const suporte = await session('suporte', 'grant-403');
    const forbidden = await grant(suporte, driverId, 'pet');
    assert.equal(forbidden.status, 403, JSON.stringify(forbidden.body));
  });
});

describe('POST .../revoke', () => {
  test('revoga uma concessão active: 200, status revoked, e audita', async () => {
    const admin = await session('dono', 'revoke-happy');
    const driverId = await makeDriver('revoke-happy', reviewerId);
    await grant(admin, driverId, 'pet');

    const reply = await revoke(admin, driverId, 'pet');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.status, 'revoked');

    const row = (await pool.query(`SELECT status FROM driver_category_eligibility WHERE driver_id = $1 AND category_slug = 'pet'`, [driverId])).rows[0];
    assert.equal(row.status, 'revoked');
    const audited = await pool.query(`SELECT action FROM admin_audit_log WHERE target_id = $1 AND action = 'driver_category.revoked'`, [driverId]);
    assert.equal(audited.rowCount, 1);
  });

  test('revogar o que nunca foi concedido: 200 de novo (idempotente por resultado), sem auditoria', async () => {
    const admin = await session('dono', 'revoke-nothing');
    const driverId = await makeDriver('revoke-nothing', reviewerId);

    const reply = await revoke(admin, driverId, 'pet');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.status, 'revoked');

    const audited = await pool.query(`SELECT count(*)::int AS n FROM admin_audit_log WHERE target_id = $1 AND action = 'driver_category.revoked'`, [driverId]);
    assert.equal(audited.rows[0].n, 0, 'nada mudou de verdade, não deveria auditar');
  });

  test('revogar não impede uma corrida já em andamento (ver migração 0047): a linha de dispatch não trava em nada aqui — só a elegibilidade muda', async () => {
    const admin = await session('dono', 'revoke-trip');
    const driverId = await makeDriver('revoke-trip', reviewerId);
    await grant(admin, driverId, 'pet');

    const revoked = await revoke(admin, driverId, 'pet');
    assert.equal(revoked.status, 200);
    // Sem trip real neste arquivo (fora do escopo) — a prova de que o despacho só olha o estado NO
    // MOMENTO da busca está em `test/dispatch-flow.test.ts` ("categoria MODIFIER (pet) só com
    // driver_category_eligibility ACTIVE; sem ela, fora"); aqui só confirmamos que revogar não precisa
    // de nenhuma corrida ativa nem toca em `trips`.
    const trips = await pool.query(`SELECT count(*)::int AS n FROM trips WHERE driver_id = $1`, [driverId]);
    assert.equal(trips.rows[0].n, 0);
  });
});
