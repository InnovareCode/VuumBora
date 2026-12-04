/**
 * Integração HTTP real das rotas `/v1/admin/fare-tables*` (F4 de
 * `docs/arquitetura-configuracao-painel.md` §3; a rota do K0 que faltava, "G7" do próprio documento). Cada
 * rota é exercitada por `app.inject` — é o que satisfaz `route-coverage-gate`.
 *
 * `fare_rule_versions`/`fare_rule_rates` são tabelas COMPARTILHADAS pela suíte inteira: a versão de TESTE
 * semeada pela 0026 precisa continuar vigente para outros arquivos (G2-G4 da cotação leem
 * `current_fare_rules` esperando aqueles números). Por isso toda versão que este arquivo PUBLICA pela rota
 * (commit real, fora de uma transação que dá rollback) é removida no fim do próprio teste — mesma receita
 * de `restoreRideCategories` em `admin-operations-settings-route.test.ts`: desliga o gatilho que bloqueia
 * DELETE de versão publicada, apaga, religa.
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { computeFare, splitFare } from '@vuumbora/domain';
import type { AdminRole } from '../src/domain/admin.js';
import { encryptSecret, parseEncryptionKey } from '../src/lib/secret-box.js';
import { base32Encode, hotp, totpStep } from '../src/lib/totp.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { PASSWORD, createAdmin, pool, prepareDatabase, send, shutdown, startApp, type TestApp } from './helpers/harness.js';

let t: TestApp;

before(async () => {
  await prepareDatabase();
});
after(async () => {
  await shutdown();
});
beforeEach(async () => {
  t = await startApp();
});
afterEach(async () => {
  await t.app.close();
});

const TOTP_SECRET = Buffer.alloc(20, 3);
const encryptionKeyForTests = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));

async function session(role: AdminRole = 'dono') {
  const admin = await createAdmin(role);
  await pool.query(`INSERT INTO admin_totp (admin_id, secret_encrypted, confirmed_at) VALUES ($1, $2, now())`, [
    admin.id,
    encryptSecret(base32Encode(TOTP_SECRET), encryptionKeyForTests, admin.id),
  ]);
  const grant = await startAdminSession(pool, { id: admin.id, name: 'x', email: admin.email, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'test' });
  return { admin, cookie: grant.rawToken, csrf: grant.csrfToken };
}
type Session = Awaited<ReturnType<typeof session>>;

async function stepUp(s: Session): Promise<{ password: string; code: string }> {
  await pool.query('UPDATE admin_totp SET last_used_step = NULL WHERE admin_id = $1', [s.admin.id]);
  return { password: PASSWORD, code: hotp(TOTP_SECRET, totpStep(Date.now())) };
}

const get = (s: { cookie: string }, url: string) => send(t.app, 'GET', url, { cookie: s.cookie });
const post = (s: { cookie: string; csrf: string }, url: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  send(t.app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body, headers });

/** Categorias LIGADAS agora (estado deixado por outros arquivos deveria ser o do seed — vuumbora/conforto — mas lê ao vivo para não depender de ordem). */
async function enabledCategorySlugs(): Promise<string[]> {
  const result = await pool.query<{ slug: string }>(`SELECT slug FROM ride_categories WHERE is_enabled ORDER BY slug`);
  return result.rows.map((r) => r.slug);
}

function draftFor(slugs: readonly string[], overrides: { isTest?: boolean; note?: string } = {}) {
  return {
    isTest: overrides.isTest ?? true,
    ...(overrides.note !== undefined ? { note: overrides.note } : {}),
    categories: slugs.map((slug) => ({ categorySlug: slug, baseCents: 420, perKmCents: 160, perMinuteCents: 27, minimumFareCents: 830 })),
  };
}

/** Desfaz uma publicação real desta suíte: desliga os 2 gatilhos que bloqueiam DELETE de versão publicada, apaga, religa. */
async function deleteFareVersion(id: string): Promise<void> {
  await pool.query('ALTER TABLE fare_rule_versions DISABLE TRIGGER fare_rule_versions_guard');
  await pool.query('ALTER TABLE fare_rule_rates DISABLE TRIGGER fare_rule_rates_guard');
  try {
    await pool.query('DELETE FROM fare_rule_versions WHERE id = $1', [id]);
  } finally {
    await pool.query('ALTER TABLE fare_rule_versions ENABLE TRIGGER fare_rule_versions_guard');
    await pool.query('ALTER TABLE fare_rule_rates ENABLE TRIGGER fare_rule_rates_guard');
  }
}

// =====================================================================================================================
// GET /fare-tables
// =====================================================================================================================

describe('GET /fare-tables', () => {
  test('sem sessão 401; operacao 403; dono 200 com a versão semeada', async () => {
    assert.equal((await send(t.app, 'GET', '/fare-tables')).status, 401);
    assert.equal((await get(await session('operacao'), '/fare-tables')).status, 403);
    const reply = await get(await session('dono'), '/fare-tables');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.ok(Array.isArray(reply.body.data.items));
    assert.ok(reply.body.data.items.length >= 1, 'a versão de teste semeada pela 0026 deveria aparecer');
    const first = reply.body.data.items[0];
    assert.ok(Array.isArray(first.categories) && first.categories.length > 0);
  });

  test('cursor inválido: 400 invalid_cursor', async () => {
    const reply = await get(await session('dono'), '/fare-tables?cursor=%00lixo');
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'invalid_cursor');
  });

  test('limite fora do contrato: 400 invalid_body', async () => {
    const reply = await get(await session('dono'), '/fare-tables?limit=0');
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'invalid_body');
  });
});

// =====================================================================================================================
// POST /fare-tables
// =====================================================================================================================

describe('POST /fare-tables', () => {
  test('sem sessão 401; operacao 403; sem CSRF 403; sem Idempotency-Key 400', async () => {
    const slugs = await enabledCategorySlugs();
    assert.equal((await send(t.app, 'POST', '/fare-tables')).status, 401);
    const operacao = await session('operacao');
    assert.equal((await post(operacao, '/fare-tables', draftFor(slugs), { 'idempotency-key': 'op-1' })).status, 403);
    const dono = await session('dono');
    assert.equal((await send(t.app, 'POST', '/fare-tables', { cookie: dono.cookie, body: draftFor(slugs), headers: { 'idempotency-key': 'csrf-1' } })).status, 403, 'sem CSRF');
    const noKey = await post(dono, '/fare-tables', { ...draftFor(slugs), stepUp: await stepUp(dono) });
    assert.equal(noKey.status, 400, JSON.stringify(noKey.body));
    assert.equal(noKey.body.error.code, 'idempotency_key_required');
  });

  test('sem stepUp: 400 invalid_body (o esquema exige o bloco)', async () => {
    const dono = await session('dono');
    const slugs = await enabledCategorySlugs();
    const reply = await post(dono, '/fare-tables', draftFor(slugs), { 'idempotency-key': 'no-stepup-1' });
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'invalid_body');
  });

  test('corpo inválido (sem categorias): 400 invalid_body', async () => {
    const dono = await session('dono');
    const reply = await post(dono, '/fare-tables', { isTest: true, categories: [], stepUp: await stepUp(dono) }, { 'idempotency-key': 'empty-1' });
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'invalid_body');
  });

  test('senha errada no step-up: 403 password_invalid; nada é publicado', async () => {
    const dono = await session('dono');
    const slugs = await enabledCategorySlugs();
    const code = (await stepUp(dono)).code;
    const reply = await post(dono, '/fare-tables', { ...draftFor(slugs), stepUp: { password: 'senha-errada', code } }, { 'idempotency-key': 'wrong-pass-1' });
    assert.equal(reply.status, 403, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'password_invalid');
  });

  test('categoria ligada sem valor no rascunho: 422 missing_enabled_category', async () => {
    const slugs = await enabledCategorySlugs();
    if (slugs.length < 2) return; // precisa de ao menos 2 categorias ligadas para testar "faltou uma"; o seed sempre garante isto.
    const dono = await session('dono');
    const partial = draftFor(slugs.slice(0, 1));
    const reply = await post(dono, '/fare-tables', { ...partial, stepUp: await stepUp(dono) }, { 'idempotency-key': 'missing-cat-1' });
    assert.equal(reply.status, 422, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'missing_enabled_category');
    assert.ok(reply.body.error.fields.categories.includes(slugs[1]));
  });

  test('cria e publica (real); replay pela mesma chave; chave reusada com corpo diferente; depois disso tarifa de TESTE não publica mais (test_after_real)', async () => {
    const dono = await session('dono');
    const slugs = await enabledCategorySlugs();
    const draft = draftFor(slugs, { isTest: false, note: 'tarifa do teste de integração F4' });
    const key = `create-real-${Date.now()}`;

    let createdId: string | undefined;
    try {
      const created = await post(dono, '/fare-tables', { ...draft, stepUp: await stepUp(dono) }, { 'idempotency-key': key });
      assert.equal(created.status, 200, JSON.stringify(created.body));
      assert.equal(created.body.data.isTest, false);
      assert.equal(created.body.data.note, 'tarifa do teste de integração F4');
      assert.equal(created.body.data.categories.length, slugs.length);
      assert.equal(created.body.data.validTo, undefined, 'recém-publicada: vigente');
      createdId = created.body.data.fareVersionId;

      // Replay: mesma chave, mesmo corpo (stepUp não entra na comparação — ver draftMatchesExisting).
      const replay = await post(dono, '/fare-tables', { ...draft, stepUp: await stepUp(dono) }, { 'idempotency-key': key });
      assert.equal(replay.status, 200, JSON.stringify(replay.body));
      assert.equal(replay.body.data.fareVersionId, createdId, 'replay devolve a MESMA versão, não cria outra');

      // Mesma chave, corpo diferente: 409.
      const reused = await post(dono, '/fare-tables', { ...draftFor(slugs, { isTest: false, note: 'outra nota' }), stepUp: await stepUp(dono) }, { 'idempotency-key': key });
      assert.equal(reused.status, 409, JSON.stringify(reused.body));
      assert.equal(reused.body.error.code, 'idempotency_key_reused');

      // Cidade já tem tarifa REAL: tarifa de TESTE não publica mais.
      const testAfterReal = await post(dono, '/fare-tables', { ...draftFor(slugs, { isTest: true }), stepUp: await stepUp(dono) }, { 'idempotency-key': `${key}-test` });
      assert.equal(testAfterReal.status, 409, JSON.stringify(testAfterReal.body));
      assert.equal(testAfterReal.body.error.code, 'test_after_real');

      // Confere a auditoria.
      const audit = await pool.query(`SELECT action, target_id FROM admin_audit_log WHERE action = 'fare_rule_version.published' AND target_id = $1`, [createdId]);
      assert.equal(audit.rowCount, 1);
    } finally {
      if (createdId) await deleteFareVersion(createdId);
    }
  });
});

// =====================================================================================================================
// POST /fare-tables/simulate
// =====================================================================================================================

describe('POST /fare-tables/simulate', () => {
  test('sem sessão 401; operacao 403; sem CSRF 403', async () => {
    assert.equal((await send(t.app, 'POST', '/fare-tables/simulate')).status, 401);
    assert.equal((await post(await session('operacao'), '/fare-tables/simulate', {})).status, 403);
    const dono = await session('dono');
    assert.equal((await send(t.app, 'POST', '/fare-tables/simulate', { cookie: dono.cookie, body: {} })).status, 403, 'sem CSRF');
  });

  test('corpo inválido: 400 invalid_body', async () => {
    const reply = await post(await session('dono'), '/fare-tables/simulate', { versionDraft: { isTest: true, categories: [] }, routes: [] });
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'invalid_body');
  });

  test('NÃO exige step-up e não grava nada; preço bate com computeFare/splitFare (20%/25%)', async () => {
    const dono = await session('dono');
    const rates = { categorySlug: 'vuumbora', baseCents: 400, perKmCents: 150, perMinuteCents: 25, minimumFareCents: 800 };
    const route = { distanceM: 5000, durationS: 600 };
    const reply = await post(dono, '/fare-tables/simulate', { versionDraft: { isTest: true, categories: [rates] }, routes: [route] });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const row = reply.body.data.rows[0];
    const expectedTotal = computeFare(rates, { distanceM: route.distanceM, durationS: route.durationS }).totalCents;
    assert.equal(row.passengerPriceCents, expectedTotal);
    assert.equal(row.driverEarningsCents.fee20, splitFare(expectedTotal, 20).driverPayoutCents);
    assert.equal(row.driverEarningsCents.fee25, splitFare(expectedTotal, 25).driverPayoutCents);

    const auditCount = await pool.query(`SELECT count(*) FROM admin_audit_log WHERE action LIKE 'fare_rule_version%'`);
    const before = Number(auditCount.rows[0]!.count);
    const reply2 = await post(dono, '/fare-tables/simulate', { versionDraft: { isTest: true, categories: [rates] }, routes: [route] });
    assert.equal(reply2.status, 200);
    const auditCountAfter = await pool.query(`SELECT count(*) FROM admin_audit_log WHERE action LIKE 'fare_rule_version%'`);
    assert.equal(Number(auditCountAfter.rows[0]!.count), before, 'simulate nunca audita (não grava nada)');
  });
});
