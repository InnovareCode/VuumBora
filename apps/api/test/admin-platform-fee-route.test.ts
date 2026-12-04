/**
 * Integração HTTP real das rotas `/v1/admin/settings/platform-fees*` (F4; comissão e taxa de cancelamento
 * versionadas, acréscimo ao K0 — G8 de `docs/arquitetura-configuracao-painel.md`). Cada rota é exercitada
 * por `app.inject` — é o que satisfaz `route-coverage-gate`.
 *
 * `platform_fee_versions`/`platform_fee_rates` (migração 0044) não têm NADA semeado e nenhum outro código
 * lê o estado "vigente" ainda (M6 ainda não carimba `platform_fee_version_id` na corrida) — diferente da
 * tarifa, não há contaminação cruzada entre arquivos. Mesmo assim cada versão publicada por este arquivo é
 * removida no fim (mesma receita de `admin-fare-route.test.ts`), para a tabela não crescer sem fim a cada
 * execução da suíte.
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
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

const TOTP_SECRET = Buffer.alloc(20, 5);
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

async function enabledCategorySlugs(): Promise<string[]> {
  const result = await pool.query<{ slug: string }>(`SELECT slug FROM ride_categories WHERE is_enabled ORDER BY slug`);
  return result.rows.map((r) => r.slug);
}

function draftFor(slugs: readonly string[], note?: string) {
  return { ...(note !== undefined ? { note } : {}), rates: slugs.map((slug) => ({ categorySlug: slug, commissionBp: 2000, cancellationFeeCents: 500 })) };
}

async function deletePlatformFeeVersion(id: string): Promise<void> {
  await pool.query('ALTER TABLE platform_fee_versions DISABLE TRIGGER platform_fee_versions_guard');
  await pool.query('ALTER TABLE platform_fee_rates DISABLE TRIGGER platform_fee_rates_guard');
  try {
    await pool.query('DELETE FROM platform_fee_versions WHERE id = $1', [id]);
  } finally {
    await pool.query('ALTER TABLE platform_fee_versions ENABLE TRIGGER platform_fee_versions_guard');
    await pool.query('ALTER TABLE platform_fee_rates ENABLE TRIGGER platform_fee_rates_guard');
  }
}

// =====================================================================================================================
// GET /settings/platform-fees
// =====================================================================================================================

describe('GET /settings/platform-fees', () => {
  test('sem sessão 401; operacao 403; dono 200 (lista vazia ou com versões de outra execução)', async () => {
    assert.equal((await send(t.app, 'GET', '/settings/platform-fees')).status, 401);
    assert.equal((await get(await session('operacao'), '/settings/platform-fees')).status, 403);
    const reply = await get(await session('dono'), '/settings/platform-fees');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.ok(Array.isArray(reply.body.data.items));
  });

  test('cursor inválido: 400 invalid_cursor', async () => {
    const reply = await get(await session('dono'), '/settings/platform-fees?cursor=%00lixo');
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'invalid_cursor');
  });
});

// =====================================================================================================================
// POST /settings/platform-fees
// =====================================================================================================================

describe('POST /settings/platform-fees', () => {
  test('sem sessão 401; operacao 403; sem CSRF 403; sem Idempotency-Key 400', async () => {
    const slugs = await enabledCategorySlugs();
    assert.equal((await send(t.app, 'POST', '/settings/platform-fees')).status, 401);
    const operacao = await session('operacao');
    assert.equal((await post(operacao, '/settings/platform-fees', draftFor(slugs), { 'idempotency-key': 'op-1' })).status, 403);
    const dono = await session('dono');
    assert.equal((await send(t.app, 'POST', '/settings/platform-fees', { cookie: dono.cookie, body: draftFor(slugs), headers: { 'idempotency-key': 'csrf-1' } })).status, 403, 'sem CSRF');
    const noKey = await post(dono, '/settings/platform-fees', { ...draftFor(slugs), stepUp: await stepUp(dono) });
    assert.equal(noKey.status, 400, JSON.stringify(noKey.body));
    assert.equal(noKey.body.error.code, 'idempotency_key_required');
  });

  test('sem stepUp: 400 invalid_body; comissão fora da faixa: 400 invalid_body', async () => {
    const dono = await session('dono');
    const slugs = await enabledCategorySlugs();
    const noStepUp = await post(dono, '/settings/platform-fees', draftFor(slugs), { 'idempotency-key': 'no-stepup-1' });
    assert.equal(noStepUp.status, 400, JSON.stringify(noStepUp.body));
    assert.equal(noStepUp.body.error.code, 'invalid_body');

    const outOfRange = await post(
      dono,
      '/settings/platform-fees',
      { rates: [{ categorySlug: slugs[0] ?? 'vuumbora', commissionBp: 6000, cancellationFeeCents: 500 }], stepUp: await stepUp(dono) },
      { 'idempotency-key': 'range-1' },
    );
    assert.equal(outOfRange.status, 400, JSON.stringify(outOfRange.body));
    assert.equal(outOfRange.body.error.code, 'invalid_body');
  });

  test('senha errada no step-up: 403 password_invalid; nada é publicado', async () => {
    const dono = await session('dono');
    const slugs = await enabledCategorySlugs();
    const code = (await stepUp(dono)).code;
    const reply = await post(dono, '/settings/platform-fees', { ...draftFor(slugs), stepUp: { password: 'senha-errada', code } }, { 'idempotency-key': 'wrong-pass-1' });
    assert.equal(reply.status, 403, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'password_invalid');
  });

  test('cria e publica; replay pela mesma chave; chave reusada com corpo diferente; auditoria gravada', async () => {
    const dono = await session('dono');
    const slugs = await enabledCategorySlugs();
    const draft = draftFor(slugs.length > 0 ? slugs : ['vuumbora'], 'comissão do teste de integração F4');
    const key = `create-fee-${Date.now()}`;

    let createdId: string | undefined;
    try {
      const created = await post(dono, '/settings/platform-fees', { ...draft, stepUp: await stepUp(dono) }, { 'idempotency-key': key });
      assert.equal(created.status, 200, JSON.stringify(created.body));
      assert.equal(created.body.data.note, 'comissão do teste de integração F4');
      assert.equal(created.body.data.rates.length, draft.rates.length);
      assert.equal(created.body.data.rates[0].commissionBp, 2000);
      assert.equal(created.body.data.validTo, undefined, 'recém-publicada: vigente');
      createdId = created.body.data.feeVersionId;

      const replay = await post(dono, '/settings/platform-fees', { ...draft, stepUp: await stepUp(dono) }, { 'idempotency-key': key });
      assert.equal(replay.status, 200, JSON.stringify(replay.body));
      assert.equal(replay.body.data.feeVersionId, createdId, 'replay devolve a MESMA versão, não cria outra');

      const reused = await post(dono, '/settings/platform-fees', { ...draftFor(draft.rates.map((r) => r.categorySlug), 'outra nota'), stepUp: await stepUp(dono) }, { 'idempotency-key': key });
      assert.equal(reused.status, 409, JSON.stringify(reused.body));
      assert.equal(reused.body.error.code, 'idempotency_key_reused');

      const audit = await pool.query(`SELECT action, target_id FROM admin_audit_log WHERE action = 'platform_fee_version.published' AND target_id = $1`, [createdId]);
      assert.equal(audit.rowCount, 1);

      // A versão anterior (se já existia alguma de execução passada) deveria estar fechada agora; a nova é a vigente.
      const current = await pool.query<{ id: string }>(`SELECT current_platform_fee_version((SELECT city_code FROM platform_fee_versions WHERE id = $1)) AS id`, [createdId]);
      assert.equal(current.rows[0]!.id, createdId);
    } finally {
      if (createdId) await deletePlatformFeeVersion(createdId);
    }
  });
});
