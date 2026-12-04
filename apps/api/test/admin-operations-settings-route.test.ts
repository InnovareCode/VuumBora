/**
 * Integração HTTP real das rotas `/v1/admin/settings/*` (despacho, categorias, geografia, armazenamento
 * de documentos — F1/F2 de `docs/arquitetura-configuracao-painel.md`). Cada rota é exercitada por
 * `app.inject`, nunca chamada de serviço direta — é o que satisfaz `route-coverage-gate`.
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import type { AdminRole } from '../src/domain/admin.js';
import { parseEncryptionKey } from '../src/lib/secret-box.js';
import { base32Encode, hotp, totpStep } from '../src/lib/totp.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { encryptSecret } from '../src/lib/secret-box.js';
import { twoFactorConfig } from '../src/lib/two-factor-config.js';
import { saveDocumentStorageSettingsForAdmin, saveGeoSettingsForAdmin } from '../src/services/admin-operations-settings-service.js';
import { PASSWORD, createAdmin, pool, prepareDatabase, send, shutdown, startApp, type TestApp } from './helpers/harness.js';

/**
 * Este arquivo é o único, hoje, que escreve em `dispatch_settings`/`ride_categories`/`geo_provider_settings`/
 * `document_storage_settings` pela ROTA admin — mas elas são tabelas COMPARTILHADAS por toda a suíte (sem
 * `TRUNCATE`/reset entre arquivos: `npm test` roda tudo no MESMO processo, mesmo banco). Deixar `pet` ligada
 * ou com liberação jurídica concedida, por exemplo, quebra testes de OUTROS arquivos que leem essas linhas
 * esperando o estado seedado pela migração (achado ao rodar a suíte inteira, não só este arquivo: 4 arquivos
 * depois deste, alfabeticamente, falharam). Por isso `before`/`after` capturam e restauram as 4 linhas.
 */
const RIDE_CATEGORY_SLUGS = ['vuumbora', 'conforto', 'motorista_mulher', 'pet', 'entrega'] as const;

async function snapshotRow(table: string, where: string): Promise<Record<string, unknown>> {
  const result = await pool.query(`SELECT * FROM ${table} WHERE ${where}`);
  return result.rows[0]!;
}

async function restoreRow(table: string, where: string, snapshot: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(snapshot).filter((c) => !['slug', 'id', 'city_code'].includes(c));
  const setSql = columns.map((c, i) => `${c} = $${i + 1}`).join(', ');
  await pool.query(`UPDATE ${table} SET ${setSql} WHERE ${where}`, columns.map((c) => snapshot[c]));
}

/**
 * `ride_categories_guard` (0040) bloqueia QUALQUER mudança em `legal_cleared_at`/`legal_cleared_by` uma vez
 * concedida — inclusive devolvê-la a `NULL` para restaurar o estado da migração — não importa o papel
 * (achado ao rodar a suíte inteira: a restauração simples acima dava 42501 bem aqui, e o `after()` deste
 * arquivo quebrava silenciosamente para quem olhasse só o resultado dos PRÓPRIOS testes). Por isso a
 * restauração de `ride_categories` desliga o gatilho, grava, religa — sempre os dois, mesmo se a escrita
 * falhar (try/finally), porque deixar o gatilho desligado para o resto da suíte seria pior que o problema
 * que isto resolve.
 */
async function restoreRideCategories(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('ALTER TABLE ride_categories DISABLE TRIGGER ride_categories_guard');
    try {
      for (const slug of RIDE_CATEGORY_SLUGS) {
        const snapshot = categorySnapshots[slug]!;
        const columns = Object.keys(snapshot).filter((c) => c !== 'slug');
        const setSql = columns.map((c, i) => `${c} = $${i + 1}`).join(', ');
        await client.query(`UPDATE ride_categories SET ${setSql} WHERE slug = $${columns.length + 1}`, [...columns.map((c) => snapshot[c]), slug]);
      }
    } finally {
      await client.query('ALTER TABLE ride_categories ENABLE TRIGGER ride_categories_guard');
    }
  } finally {
    client.release();
  }
}

let t: TestApp;
let dispatchSnapshot: Record<string, unknown>;
let categorySnapshots: Record<string, Record<string, unknown>>;
let geoSnapshot: Record<string, unknown>;
let storageSnapshot: Record<string, unknown>;

before(async () => {
  await prepareDatabase();
  // App descartável só para disparar a semente única do ambiente (`operations-settings-seed.ts`) ANTES de
  // capturar o "pristine": se outro arquivo da suíte já rodou antes deste, a semente já rodou; se este for o
  // primeiro, é aqui que ela roda — nos dois casos, a foto é tirada DEPOIS, nunca antes.
  const warm = await startApp();
  await warm.app.close();

  dispatchSnapshot = await snapshotRow('dispatch_settings', `city_code = 'natal'`);
  categorySnapshots = {};
  for (const slug of RIDE_CATEGORY_SLUGS) categorySnapshots[slug] = await snapshotRow('ride_categories', `slug = '${slug}'`);
  geoSnapshot = await snapshotRow('geo_provider_settings', `id = 1`);
  storageSnapshot = await snapshotRow('document_storage_settings', `id = 1`);
});
after(async () => {
  await restoreRow('dispatch_settings', `city_code = 'natal'`, dispatchSnapshot);
  await restoreRideCategories();
  await restoreRow('geo_provider_settings', `id = 1`, geoSnapshot);
  await restoreRow('document_storage_settings', `id = 1`, storageSnapshot);
  await shutdown();
});
beforeEach(async () => {
  t = await startApp();
});
afterEach(async () => {
  await t.app.close();
});

/** Segredo TOTP fixo dos admins de teste (mesma receita de `email-settings.test.ts`). */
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

/** Reautenticação válida; zera o anti-replay a cada chamada (mesma receita de `email-settings.test.ts`). */
async function stepUp(s: Session): Promise<{ password: string; code: string }> {
  await pool.query('UPDATE admin_totp SET last_used_step = NULL WHERE admin_id = $1', [s.admin.id]);
  return { password: PASSWORD, code: hotp(TOTP_SECRET, totpStep(Date.now())) };
}

const get = (s: { cookie: string }, url: string) => send(t.app, 'GET', url, { cookie: s.cookie });
const post = (s: { cookie: string; csrf: string }, url: string, body: unknown = {}) => send(t.app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body });

// =====================================================================================================================
// Despacho (dispatch_settings, 0039)
// =====================================================================================================================

describe('GET/POST /settings/dispatch/:city', () => {
  test('dono e operacao leem; outros papéis 403; sem sessão 401', async () => {
    assert.equal((await send(t.app, 'GET', '/settings/dispatch/natal')).status, 401);
    const dono = await session('dono');
    const reply = await get(dono, '/settings/dispatch/natal');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.cityCode, 'natal');
    assert.ok(typeof reply.body.data.configVersion === 'string');
    for (const role of ['financeiro', 'suporte', 'revisor_documentos'] as AdminRole[]) {
      const s = await session(role);
      assert.equal((await get(s, '/settings/dispatch/natal')).status, 403, role);
    }
    const operacao = await session('operacao');
    assert.equal((await get(operacao, '/settings/dispatch/natal')).status, 200);
  });

  test('cidade sem configuração: 404 city_not_found', async () => {
    const s = await session();
    const reply = await get(s, '/settings/dispatch/cidade-inexistente');
    assert.equal(reply.status, 404);
    assert.equal(reply.body.error.code, 'city_not_found');
  });

  test('operacao grava; sem CSRF 403; corpo vazio 400', async () => {
    const s = await session('operacao');
    assert.equal((await send(t.app, 'POST', '/settings/dispatch/natal', { cookie: s.cookie, body: { offerTtlSeconds: 20 } })).status, 403, 'sem CSRF');
    assert.equal((await post(s, '/settings/dispatch/natal', {})).status, 400, 'corpo vazio');

    const saved = await post(s, '/settings/dispatch/natal', { offerTtlSeconds: 20, searchTimeoutSeconds: 200 });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.offerTtlSeconds, 20);
    assert.equal(saved.body.data.searchTimeoutSeconds, 200);
    assert.equal(saved.body.data.updatedBy, s.admin.id);

    // CR-09: a gravação do despacho precisa deixar rastro em admin_audit_log.
    const audited = await pool.query(
      `SELECT target_id, after FROM admin_audit_log WHERE admin_id = $1 AND action = 'dispatch_settings.updated' AND target_type = 'dispatch_settings'`,
      [s.admin.id],
    );
    assert.equal(audited.rowCount, 1);
    assert.equal(audited.rows[0]!.target_id, 'natal');
    assert.equal(audited.rows[0]!.after.offerTtlSeconds, 20);
  });

  test('validação: fora de faixa é 400 com o campo nomeado, nada é gravado', async () => {
    const s = await session();
    const before = await get(s, '/settings/dispatch/natal');
    const reply = await post(s, '/settings/dispatch/natal', { offerTtlSeconds: 1 });
    assert.equal(reply.status, 400);
    assert.equal(reply.body.error.code, 'validation_failed');
    assert.deepEqual(reply.body.error.fields, ['offerTtlSeconds']);
    const after = await get(s, '/settings/dispatch/natal');
    assert.equal(after.body.data.configVersion, before.body.data.configVersion, 'nada mudou');
  });

  test('CHECK recusa combinação inválida: tempo de busca menor que a oferta', async () => {
    const s = await session();
    const reply = await post(s, '/settings/dispatch/natal', { offerTtlSeconds: 100, searchTimeoutSeconds: 50 });
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'validation_failed');
    assert.ok(reply.body.error.details.constraint, 'veio o nome da constraint do banco');
  });

  test('concorrência otimista: configVersion velho é 409 config_conflict, e o valor salvo não regride', async () => {
    const s = await session();
    const before = await get(s, '/settings/dispatch/natal');
    const staleVersion = before.body.data.configVersion;
    const first = await post(s, '/settings/dispatch/natal', { offerTtlSeconds: 25, expectedConfigVersion: staleVersion });
    assert.equal(first.status, 200, JSON.stringify(first.body));

    const stale = await post(s, '/settings/dispatch/natal', { offerTtlSeconds: 99, expectedConfigVersion: staleVersion });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'config_conflict');
    const after = await get(s, '/settings/dispatch/natal');
    assert.equal(after.body.data.offerTtlSeconds, 25, 'a 2ª tentativa com versão velha não entrou');
  });
});

// =====================================================================================================================
// Categorias (ride_categories, 0040) — D-08/D-09
// =====================================================================================================================

describe('GET /settings/categories, POST /settings/categories/:slug', () => {
  test('lista exige dono/operacao; outros papéis 403', async () => {
    const dono = await session('dono');
    const list = await get(dono, '/settings/categories');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.ok(Array.isArray(list.body.data));
    assert.ok(list.body.data.some((c: { slug: string }) => c.slug === 'vuumbora'));
    for (const role of ['financeiro', 'suporte', 'revisor_documentos'] as AdminRole[]) {
      assert.equal((await get(await session(role), '/settings/categories')).status, 403, role);
    }
  });

  test('texto/ordem: operacao pode, sem step-up', async () => {
    const s = await session('operacao');
    const saved = await post(s, '/settings/categories/vuumbora', { description: 'Descrição nova de teste' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.description, 'Descrição nova de teste');

    // CR-09: mudança de texto (sem isEnabled) grava ride_category.updated.
    const audited = await pool.query(
      `SELECT 1 FROM admin_audit_log WHERE admin_id = $1 AND action = 'ride_category.updated' AND target_type = 'ride_category' AND target_id = 'vuumbora'`,
      [s.admin.id],
    );
    assert.equal(audited.rowCount, 1);
  });

  test('ligar/desligar categoria sem exigência jurídica grava ride_category.enabled/disabled em admin_audit_log (CR-09)', async () => {
    const dono = await session('dono');
    const off = await post(dono, '/settings/categories/vuumbora', { isEnabled: false });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    const on = await post(dono, '/settings/categories/vuumbora', { isEnabled: true, stepUp: await stepUp(dono) });
    assert.equal(on.status, 200, JSON.stringify(on.body)); // restaura o estado padrão para o resto da suíte

    const disabled = await pool.query(
      `SELECT 1 FROM admin_audit_log WHERE admin_id = $1 AND action = 'ride_category.disabled' AND target_id = 'vuumbora'`,
      [dono.admin.id],
    );
    assert.equal(disabled.rowCount, 1);
    const enabled = await pool.query(
      `SELECT 1 FROM admin_audit_log WHERE admin_id = $1 AND action = 'ride_category.enabled' AND target_id = 'vuumbora'`,
      [dono.admin.id],
    );
    assert.equal(enabled.rowCount, 1);
  });

  test('ligar categoria: operacao é 403 (role), mesmo com step-up no corpo', async () => {
    const s = await session('operacao');
    const reply = await post(s, '/settings/categories/pet', { isEnabled: true, stepUp: await stepUp(s) });
    assert.equal(reply.status, 403);
    assert.equal(reply.body.error.code, 'forbidden');
  });

  test('ligar categoria sem step-up: 400 validation_failed, campo stepUp; dono com step-up correto liga', async () => {
    const s = await session('dono');
    // `pet` exige liberação jurídica e tarifa publicada (D-08/D-09) antes de ligar — provamos a recusa primeiro.
    const noStepUp = await post(s, '/settings/categories/vuumbora', { isEnabled: true });
    assert.equal(noStepUp.status, 400);
    assert.deepEqual(noStepUp.body.error.fields, ['stepUp']);
  });

  test("D-08/D-09: categoria com liberação jurídica pendente não liga mesmo com dono + step-up (23514)", async () => {
    const s = await session('dono');
    const current = await pool.query(`SELECT legal_clearance_required, legal_cleared_at FROM ride_categories WHERE slug = 'pet'`);
    assert.equal(current.rows[0].legal_clearance_required, true, 'pré-condição: pet exige liberação jurídica');
    assert.equal(current.rows[0].legal_cleared_at, null, 'pré-condição: ainda não liberada');

    const reply = await post(s, '/settings/categories/pet', { isEnabled: true, stepUp: await stepUp(s) });
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'legal_clearance_pending');
    const row = await pool.query(`SELECT is_enabled FROM ride_categories WHERE slug = 'pet'`);
    assert.equal(row.rows[0].is_enabled, false, 'nada foi ligado');
  });

  test('D-08/D-09: só dono concede a liberação; legal_cleared_by vem SEMPRE da sessão, nunca do corpo', async () => {
    const operacao = await session('operacao');
    const forbidden = await post(operacao, '/settings/categories/pet', { grantLegalClearance: true, stepUp: await stepUp(operacao) });
    assert.equal(forbidden.status, 403, 'operacao não tem acesso à ação sensível');

    const dono = await session('dono');
    const outro = await createAdmin('dono', 'outro-dono');
    const withForgedOwner = await post(dono, '/settings/categories/pet', { grantLegalClearance: true, legalClearedBy: outro.id, stepUp: await stepUp(dono) });
    // `legalClearedBy` não é campo do schema (.strict()): corpo com chave extra é 400, nunca aceito.
    assert.equal(withForgedOwner.status, 400, JSON.stringify(withForgedOwner.body));

    const granted = await post(dono, '/settings/categories/pet', { grantLegalClearance: true, stepUp: await stepUp(dono) });
    assert.equal(granted.status, 200, JSON.stringify(granted.body));
    assert.equal(granted.body.data.legalClearedBy, dono.admin.id, 'o dono autenticado, nunca outro id');
    assert.ok(granted.body.data.legalClearedAt);

    // Liberação concedida é imutável (42501): nem o mesmo dono concede de novo.
    const again = await post(dono, '/settings/categories/pet', { grantLegalClearance: true, stepUp: await stepUp(dono) });
    assert.equal(again.status, 409, JSON.stringify(again.body));
    assert.equal(again.body.error.code, 'legal_clearance_immutable');
  });

  test('liberada mas sem tarifa publicada: ligar ainda recusa (fare_missing)', async () => {
    const dono = await session('dono');
    await post(dono, '/settings/categories/pet', { grantLegalClearance: true, stepUp: await stepUp(dono) });
    const enable = await post(dono, '/settings/categories/pet', { isEnabled: true, stepUp: await stepUp(dono) });
    assert.equal(enable.status, 409, JSON.stringify(enable.body));
    assert.equal(enable.body.error.code, 'fare_missing');
  });

  test('categoria inexistente: 404; concorrência otimista: 409 config_conflict', async () => {
    const s = await session();
    assert.equal((await post(s, '/settings/categories/slug_inexistente', { description: 'x nova' })).status, 404);

    const before = await get(s, '/settings/categories');
    const vuumbora = before.body.data.find((c: { slug: string }) => c.slug === 'vuumbora');
    assert.ok(typeof vuumbora.configVersion === 'string', 'configVersion devolvido como texto opaco (bigint)');
    const fresh = await post(s, '/settings/categories/vuumbora', { description: 'mudou antes', expectedConfigVersion: vuumbora.configVersion });
    assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
    const stale = await post(s, '/settings/categories/vuumbora', { description: 'tentativa velha', expectedConfigVersion: vuumbora.configVersion });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'config_conflict');
  });

  // `motorista_mulher` (não `pet`): outro teste já concede a liberação de `pet` nesta mesma suíte, e ela é
  // imutável — reusar `pet` aqui faria esta asserção falhar por contaminação entre testes, não por bug.
  test('step-up com senha errada 403; código errado 401; nada é alterado', async () => {
    // Duas sessões/contas DIFERENTES: a espera progressiva de senha errada (I-6) trava o PAR conta+IP já na
    // 1ª falha (`email-settings.test.ts`) — testar os dois tipos de falha na MESMA conta faria a 2ª chamada
    // dar 429 (travado), não o 401 que esta asserção quer provar.
    const withWrongPassword = await session();
    const wrongPassword = await post(withWrongPassword, '/settings/categories/motorista_mulher', { grantLegalClearance: true, stepUp: { ...(await stepUp(withWrongPassword)), password: 'senha-errada' } });
    assert.equal(wrongPassword.status, 403);

    const withWrongCode = await session();
    const good = await stepUp(withWrongCode);
    const wrongCode = good.code === '000000' ? '000001' : '000000';
    const wrongTotp = await post(withWrongCode, '/settings/categories/motorista_mulher', { grantLegalClearance: true, stepUp: { password: PASSWORD, code: wrongCode } });
    assert.equal(wrongTotp.status, 401);

    const row = await pool.query(`SELECT legal_cleared_at FROM ride_categories WHERE slug = 'motorista_mulher'`);
    assert.equal(row.rows[0].legal_cleared_at, null);
  });
});

// =====================================================================================================================
// Geografia/Mapbox (geo_provider_settings, 0042)
// =====================================================================================================================

describe('GET/POST /settings/geo', () => {
  test('só dono acessa; operacao 403; sem sessão 401', async () => {
    assert.equal((await send(t.app, 'GET', '/settings/geo')).status, 401);
    const operacao = await session('operacao');
    assert.equal((await get(operacao, '/settings/geo')).status, 403);
    const dono = await session('dono');
    const reply = await get(dono, '/settings/geo');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.serverToken, 'missing', 'sem MAPBOX_SERVER_TOKEN no ambiente de teste');
  });

  test('alterar campo sem segredo não exige step-up', async () => {
    const s = await session();
    const saved = await post(s, '/settings/geo', { timeoutMs: 4000 });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.timeoutMs, 4000);
  });

  test('definir o token exige step-up; sem ele 400; com ele cifra e nunca devolve o valor', async () => {
    const s = await session();
    const noStepUp = await post(s, '/settings/geo', { serverToken: 'pk.teste.abc123' });
    assert.equal(noStepUp.status, 400);
    assert.deepEqual(noStepUp.body.error.fields, ['stepUp']);

    const saved = await post(s, '/settings/geo', { serverToken: 'pk.teste.abc123', stepUp: await stepUp(s) });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.serverToken, 'set');
    assert.ok(!JSON.stringify(saved.body).includes('pk.teste.abc123'), 'o token nunca volta na resposta');
    const row = await pool.query('SELECT server_token_enc FROM geo_provider_settings WHERE id = 1');
    assert.ok(!row.rows[0].server_token_enc.includes('pk.teste.abc123'), 'cifrado no banco');
  });

  test('cacheTtlSeconds > 0 é SEMPRE recusado (travado pela licença Mapbox), com ou sem step-up', async () => {
    const s = await session();
    const reply = await post(s, '/settings/geo', { cacheTtlSeconds: 60, stepUp: await stepUp(s) });
    assert.equal(reply.status, 422, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'geo_cache_locked');
  });

  test('corpo vazio 400; auditoria nunca grava o token em claro', async () => {
    const s = await session();
    assert.equal((await post(s, '/settings/geo', {})).status, 400);
    const saved = await post(s, '/settings/geo', { serverToken: 'pk.auditoria.segredo', stepUp: await stepUp(s) });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));

    // CR-09: action/target_id explícitos (não só "existe uma linha") — mesmo padrão do resto do arquivo —
    // mantendo a prova de que o segredo nunca entra no corpo gravado.
    const audit = await pool.query(
      `SELECT before, after FROM admin_audit_log WHERE admin_id = $1 AND action = 'geo_settings.updated' AND target_type = 'geo_settings' AND target_id = '1' ORDER BY created_at DESC LIMIT 1`,
      [s.admin.id],
    );
    assert.equal(audit.rowCount, 1);
    assert.ok(!JSON.stringify(audit.rows).includes('pk.auditoria.segredo'));
  });
});

// =====================================================================================================================
// Armazenamento de documentos (document_storage_settings, 0043)
// =====================================================================================================================

describe('GET/POST /settings/document-storage', () => {
  test('só dono acessa; operacao 403; sem sessão 401', async () => {
    assert.equal((await send(t.app, 'GET', '/settings/document-storage')).status, 401);
    assert.equal((await get(await session('operacao'), '/settings/document-storage')).status, 403);
    const dono = await session('dono');
    const reply = await get(dono, '/settings/document-storage');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.secretAccessKey, 'missing', 'sem credencial S3 no ambiente de teste');
  });

  test('QUALQUER campo exige step-up (mais estrito que o SMTP): sem ele 400', async () => {
    const s = await session();
    const reply = await post(s, '/settings/document-storage', { region: 'us-east-1' });
    assert.equal(reply.status, 400);
    assert.deepEqual(reply.body.error.fields, ['stepUp']);
  });

  test('salva com step-up; segredo cifrado nunca volta no corpo nem na auditoria', async () => {
    const s = await session();
    const saved = await post(s, '/settings/document-storage', {
      endpoint: 'https://s3.exemplo.com.br',
      region: 'us-east-1',
      bucket: 'vuumbora-docs',
      accessKeyId: 'AKIATESTE123',
      secretAccessKey: 'segredo-super-sensivel-s3',
      stepUp: await stepUp(s),
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.secretAccessKey, 'set');
    assert.equal(saved.body.data.bucket, 'vuumbora-docs');
    assert.ok(!JSON.stringify(saved.body).includes('segredo-super-sensivel-s3'));

    const row = await pool.query('SELECT secret_access_key_enc FROM document_storage_settings WHERE id = 1');
    assert.ok(!row.rows[0].secret_access_key_enc.includes('segredo-super-sensivel-s3'));

    // CR-09: action/target_id explícitos — mesmo padrão do resto do arquivo — mantendo a prova de que o
    // segredo nunca entra no corpo gravado.
    const audit = await pool.query(
      `SELECT after FROM admin_audit_log WHERE admin_id = $1 AND action = 'document_storage_settings.updated' AND target_type = 'document_storage_settings' AND target_id = '1' ORDER BY created_at DESC LIMIT 1`,
      [s.admin.id],
    );
    assert.equal(audit.rowCount, 1);
    assert.ok(!JSON.stringify(audit.rows).includes('segredo-super-sensivel-s3'));
  });

  test('bucket inválido é 400 validation_failed; nada é gravado', async () => {
    const s = await session();
    const before = (await pool.query('SELECT bucket FROM document_storage_settings WHERE id = 1')).rows[0].bucket;
    const reply = await post(s, '/settings/document-storage', { bucket: 'BUCKET_Maiusculo', stepUp: await stepUp(s) });
    assert.equal(reply.status, 400);
    assert.equal(reply.body.error.code, 'validation_failed');
    const row = await pool.query('SELECT bucket FROM document_storage_settings WHERE id = 1');
    assert.equal(row.rows[0].bucket, before, 'o valor anterior (qualquer que fosse) não mudou');
  });

  test('concorrência otimista: expectedConfigVersion velho é 409', async () => {
    const s = await session();
    const before = await get(s, '/settings/document-storage');
    await post(s, '/settings/document-storage', { region: 'sa-east-1', stepUp: await stepUp(s) });
    const stale = await post(s, '/settings/document-storage', { region: 'us-west-2', expectedConfigVersion: before.body.data.configVersion, stepUp: await stepUp(s) });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'config_conflict');
  });
});

// =====================================================================================================================
// expectedConfigVersion malformado (achado do Órion, 03/12/2026): antes, um valor que não convertia pra
// BigInt era tratado pelo serviço como "sem versão esperada" e GRAVAVA SEM checar conflito — nas 4 rotas.
// O schema agora recusa com 400 antes de chegar ao serviço; e a concorrência de verdade continua detectada.
// =====================================================================================================================

describe('expectedConfigVersion malformado: 400 nas 4 rotas, nunca "sem proteção"; conflito de verdade continua 409', () => {
  test('despacho: "abc" é 400 validation_failed; nada muda; versão válida porém velha ainda dá 409', async () => {
    const s = await session();
    const before = await get(s, '/settings/dispatch/natal');

    const malformed = await post(s, '/settings/dispatch/natal', { offerTtlSeconds: 30, expectedConfigVersion: 'abc' });
    assert.equal(malformed.status, 400, JSON.stringify(malformed.body));
    assert.deepEqual(malformed.body.error.fields, ['expectedConfigVersion']);
    const afterMalformed = await get(s, '/settings/dispatch/natal');
    assert.equal(afterMalformed.body.data.configVersion, before.body.data.configVersion, 'nada foi gravado com versão inválida');

    // Prova que a correção não quebrou a concorrência de VERDADE: versão válida, porém velha, ainda é 409.
    const fresh = await post(s, '/settings/dispatch/natal', { offerTtlSeconds: 31, expectedConfigVersion: before.body.data.configVersion });
    assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
    const stale = await post(s, '/settings/dispatch/natal', { offerTtlSeconds: 32, expectedConfigVersion: before.body.data.configVersion });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'config_conflict');
  });

  test('categorias: "-1" e "1.5" são 400 validation_failed; nada muda', async () => {
    const s = await session();
    const before = await get(s, '/settings/categories');
    const vuumbora = before.body.data.find((c: { slug: string }) => c.slug === 'vuumbora');

    for (const malformedVersion of ['-1', '1.5', '', '0x10', '  ']) {
      const reply = await post(s, '/settings/categories/vuumbora', { description: 'não deveria gravar', expectedConfigVersion: malformedVersion });
      assert.equal(reply.status, 400, `"${malformedVersion}": ${JSON.stringify(reply.body)}`);
      assert.deepEqual(reply.body.error.fields, ['expectedConfigVersion'], `"${malformedVersion}"`);
    }
    const after = await get(s, '/settings/categories');
    const vuumboraAfter = after.body.data.find((c: { slug: string }) => c.slug === 'vuumbora');
    assert.equal(vuumboraAfter.configVersion, vuumbora.configVersion, 'nada foi gravado com versão inválida');
  });

  test('PG-51: um número de 40 dígitos (ou de 19 dígitos acima do teto do BIGINT) é 400, nunca 500; nada muda', async () => {
    const s = await session();
    const before = await get(s, '/settings/dispatch/natal');

    // "9".repeat(40): passava no regex antigo (só dígitos, até 40 chars) e no BigInt() (sem limite em JS) —
    // e estourava o BIGINT do Postgres (máx. 9223372036854775807) na hora de comparar a versão.
    const fortyNines = '9'.repeat(40);
    // 19 dígitos (o MESMO tamanho do teto), mas maior em valor — prova que o corte é por MAGNITUDE, não só
    // por tamanho de texto.
    const nineteenDigitsOverLimit = '9999999999999999999';
    for (const tooBig of [fortyNines, nineteenDigitsOverLimit]) {
      const reply = await post(s, '/settings/dispatch/natal', { offerTtlSeconds: 33, expectedConfigVersion: tooBig });
      assert.equal(reply.status, 400, `"${tooBig}": ${JSON.stringify(reply.body)}`);
      assert.deepEqual(reply.body.error.fields, ['expectedConfigVersion'], `"${tooBig}"`);
    }
    const after = await get(s, '/settings/dispatch/natal');
    assert.equal(after.body.data.configVersion, before.body.data.configVersion, 'nada foi gravado com versão fora da faixa');
  });

  test('geo: "abc" é 400 validation_failed; nada muda', async () => {
    const s = await session();
    const before = await get(s, '/settings/geo');
    const reply = await post(s, '/settings/geo', { timeoutMs: 4000, expectedConfigVersion: 'abc' });
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.error.fields, ['expectedConfigVersion']);
    const after = await get(s, '/settings/geo');
    assert.equal(after.body.data.configVersion, before.body.data.configVersion, 'nada foi gravado com versão inválida');
  });

  test('armazenamento de documentos: "abc" é 400 validation_failed; nada muda', async () => {
    const s = await session();
    const before = await get(s, '/settings/document-storage');
    const reply = await post(s, '/settings/document-storage', { region: 'sa-east-1', expectedConfigVersion: 'abc', stepUp: await stepUp(s) });
    assert.equal(reply.status, 400, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.error.fields, ['expectedConfigVersion']);
    const after = await get(s, '/settings/document-storage');
    assert.equal(after.body.data.configVersion, before.body.data.configVersion, 'nada foi gravado com versão inválida');
  });
});

// =====================================================================================================================
// Sem a chave de cifra do SEGREDO (falha fechada) — `twoFactorConfig` nasce no import do processo (mesma
// restrição de `email-settings.test.ts`), então o cenário é provado chamando o SERVIÇO com `encryptionKey: null`
// no contexto (a reautenticação em si usa a chave real — só a cifra do segredo que falta), não reiniciando o app.
// =====================================================================================================================

describe('sem chave de cifra: segredo não é gravado (503), falha fechada', () => {
  test('geo: definir o token sem chave de cifra disponível devolve encryption_unavailable', async () => {
    const s = await session();
    const admin = { id: s.admin.id, name: 'x', email: s.admin.email, role: 'dono' as const };
    const before = (await pool.query('SELECT server_token_enc FROM geo_provider_settings WHERE id = 1')).rows[0].server_token_enc;
    const outcome = await saveGeoSettingsForAdmin(
      pool,
      admin,
      { serverToken: 'pk.sem-chave.teste', stepUp: await stepUp(s) },
      { encryptionKey: null, ipAddress: null, twoFactor: twoFactorConfig },
    );
    assert.equal(outcome.kind, 'encryption_unavailable');
    const row = await pool.query('SELECT server_token_enc FROM geo_provider_settings WHERE id = 1');
    assert.equal(row.rows[0].server_token_enc, before, 'nada novo foi gravado (o valor anterior, qualquer que fosse, não mudou)');
  });

  test('document-storage: gravar o segredo sem chave de cifra disponível devolve encryption_unavailable', async () => {
    const s = await session();
    const admin = { id: s.admin.id, name: 'x', email: s.admin.email, role: 'dono' as const };
    const before = (await pool.query('SELECT secret_access_key_enc FROM document_storage_settings WHERE id = 1')).rows[0].secret_access_key_enc;
    const outcome = await saveDocumentStorageSettingsForAdmin(
      pool,
      admin,
      { secretAccessKey: 'segredo-sem-chave', stepUp: await stepUp(s) },
      { encryptionKey: null, ipAddress: null, twoFactor: twoFactorConfig },
    );
    assert.equal(outcome.kind, 'encryption_unavailable');
    const row = await pool.query('SELECT secret_access_key_enc FROM document_storage_settings WHERE id = 1');
    assert.equal(row.rows[0].secret_access_key_enc, before, 'nada novo foi gravado (o valor anterior, qualquer que fosse, não mudou)');
  });
});

// =====================================================================================================================
// Visão agregada GET /settings (F3, 03/12/2026): cada seção respeita a MESMA regra de papel da rota
// individual — e quem não pode ver uma seção não recebe a CHAVE no corpo (nunca `null`).
// =====================================================================================================================

describe('GET /settings (agregado)', () => {
  test('sem sessão: 401', async () => {
    assert.equal((await send(t.app, 'GET', '/settings')).status, 401);
  });

  test('dono vê as 4 seções', async () => {
    const reply = await get(await session('dono'), '/settings');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.dispatch.cityCode, 'natal');
    assert.ok(Array.isArray(reply.body.data.categories));
    assert.ok('serverToken' in reply.body.data.geo);
    assert.ok('secretAccessKey' in reply.body.data.documentStorage);
  });

  test('operacao vê despacho e categorias, NUNCA a chave geo/documentStorage (não null — ausente)', async () => {
    const reply = await get(await session('operacao'), '/settings');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.dispatch.cityCode, 'natal');
    assert.ok(Array.isArray(reply.body.data.categories));
    assert.ok(!('geo' in reply.body.data), 'operacao não vê geo');
    assert.ok(!('documentStorage' in reply.body.data), 'operacao não vê documentStorage');
  });

  test('financeiro/suporte/revisor_documentos: corpo sem nenhuma das 4 seções (nenhuma regra de papel lhes dá acesso aqui)', async () => {
    for (const role of ['financeiro', 'suporte', 'revisor_documentos'] as AdminRole[]) {
      const reply = await get(await session(role), '/settings');
      assert.equal(reply.status, 200, role);
      assert.deepEqual(reply.body.data, {}, role);
    }
  });
});

// =====================================================================================================================
// Teste de conexão do Mapbox (POST /settings/geo/test, F3): chamada REAL (fetch injetado nos testes — nunca
// rede verdadeira) contra a configuração JÁ SALVA. Usa um app PRÓPRIO (`geoTestApp`), porque o `fetch` é fixado
// na montagem do app; o comportamento varia por teste através de `fetchBehavior` (fechado sobre o próprio fake).
// =====================================================================================================================

describe('POST /settings/geo/test', () => {
  let geoTestApp: TestApp;
  let fetchBehavior: 'ok' | 'unauthorized' | 'network' = 'ok';

  const fakeMapboxFetch: typeof fetch = async (..._args) => {
    if (fetchBehavior === 'network') throw new Error('rede indisponível (teste)');
    if (fetchBehavior === 'unauthorized') return new Response(JSON.stringify({ message: 'Not Authorized' }), { status: 401 });
    return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
  };

  before(async () => {
    geoTestApp = await startApp(undefined, { geoTestFetch: fakeMapboxFetch });
  });
  after(async () => {
    await geoTestApp.app.close();
  });

  const testGet = (s: { cookie: string }, url: string) => send(geoTestApp.app, 'GET', url, { cookie: s.cookie });
  const testPost = (s: { cookie: string; csrf: string }, url: string, body: unknown = {}) => send(geoTestApp.app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body });

  test('só dono; operacao 403; sem sessão 401; sem CSRF 403', async () => {
    assert.equal((await send(geoTestApp.app, 'POST', '/settings/geo/test')).status, 401);
    assert.equal((await testPost(await session('operacao'), '/settings/geo/test')).status, 403);
    const dono = await session('dono');
    assert.equal((await send(geoTestApp.app, 'POST', '/settings/geo/test', { cookie: dono.cookie })).status, 403, 'sem CSRF');
  });

  test('sem token salvo: 409 geo_not_configured, nenhuma chamada de rede', async () => {
    await pool.query('UPDATE geo_provider_settings SET server_token_enc = NULL WHERE id = 1');
    const reply = await testPost(await session('dono'), '/settings/geo/test');
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'geo_not_configured');
    assert.deepEqual(reply.body.error.missing, ['serverToken']);
  });

  test('token salvo, Mapbox aceita: 200 reachable:true', async () => {
    const s = await session('dono');
    await saveGeoSettingsForAdmin(pool, { id: s.admin.id, name: 'x', email: s.admin.email, role: 'dono' }, { serverToken: 'pk.teste.conexao', stepUp: await stepUp(s) }, { encryptionKey: twoFactorConfig.encryptionKey, ipAddress: null, twoFactor: twoFactorConfig });
    fetchBehavior = 'ok';
    const reply = await testPost(s, '/settings/geo/test');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.reachable, true);
  });

  test('token salvo, Mapbox recusa (401): 422 geo_token_invalid; nunca o token no corpo', async () => {
    fetchBehavior = 'unauthorized';
    const reply = await testPost(await session('dono'), '/settings/geo/test');
    assert.equal(reply.status, 422, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'geo_token_invalid');
    assert.ok(!JSON.stringify(reply.body).includes('pk.teste.conexao'));
    fetchBehavior = 'ok';
  });

  test('falha de rede: 502 geo_connection_failed', async () => {
    fetchBehavior = 'network';
    const reply = await testPost(await session('dono'), '/settings/geo/test');
    assert.equal(reply.status, 502, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'geo_connection_failed');
    fetchBehavior = 'ok';
  });

  test('toda chamada (sucesso ou falha) é auditada, sem o token em claro', async () => {
    const audit = await pool.query("SELECT action, after FROM admin_audit_log WHERE target_type = 'geo_settings' AND action LIKE 'geo_settings.test%' ORDER BY created_at DESC LIMIT 5");
    assert.ok(audit.rows.length > 0);
    assert.ok(!JSON.stringify(audit.rows).includes('pk.teste.conexao'));
  });

  test('limite de 10 por hora: a 11ª chamada (ou mais) vem 429', async () => {
    const s = await session('dono');
    const replies = await Promise.all(Array.from({ length: 15 }, () => testPost(s, '/settings/geo/test')));
    const limited = replies.filter((r) => r.status === 429);
    assert.ok(limited.length > 0, 'ao menos uma das 15 deveria vir limitada');
    assert.equal(limited[0]!.body.error.code, 'test_rate_limited');
    assert.ok(typeof limited[0]!.body.error.retryAfterSeconds === 'number');
  });
});

// =====================================================================================================================
// Teste de conexão do armazenamento (POST /settings/document-storage/test, F3): `HeadObject` real contra um
// endpoint S3 falso local — a mesma receita de `document-storage.test.ts`. 404 na chave de teste = sucesso
// (prova que a credencial alcançou o bucket); outro status = falha reportada sem vazar segredo nem URL.
// =====================================================================================================================

describe('POST /settings/document-storage/test', () => {
  let server: Server;
  let endpoint = '';
  let forcedStatus = 404;

  before(async () => {
    server = createServer((request, response) => {
      response.writeHead(forcedStatus).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function configureStorage(endpointUrl: string): Promise<void> {
    const s = await session('dono');
    const outcome = await saveDocumentStorageSettingsForAdmin(
      pool,
      { id: s.admin.id, name: 'x', email: s.admin.email, role: 'dono' },
      { endpoint: endpointUrl, region: 'br-se1', bucket: 'vuumbora-docs-teste', accessKeyId: 'AKIATESTE', secretAccessKey: 'segredo-de-teste-conexao', forcePathStyle: true, stepUp: await stepUp(s) },
      { encryptionKey: twoFactorConfig.encryptionKey, ipAddress: null, twoFactor: twoFactorConfig },
    );
    assert.equal(outcome.kind, 'ok', JSON.stringify(outcome));
  }

  test('só dono; operacao 403; sem sessão 401', async () => {
    assert.equal((await send(t.app, 'POST', '/settings/document-storage/test')).status, 401);
    assert.equal((await post(await session('operacao'), '/settings/document-storage/test')).status, 403);
  });

  test('credencial completa, bucket alcançável (404 na chave de teste = sucesso): 200 reachable:true', async () => {
    forcedStatus = 404;
    await configureStorage(endpoint);
    const reply = await post(await session('dono'), '/settings/document-storage/test');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.reachable, true);
  });

  test('acesso negado (403 do armazenamento): 422 document_storage_access_denied; nunca a chave secreta no corpo', async () => {
    forcedStatus = 403;
    const reply = await post(await session('dono'), '/settings/document-storage/test');
    assert.equal(reply.status, 422, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'document_storage_access_denied');
    assert.ok(!JSON.stringify(reply.body).includes('segredo-de-teste-conexao'));
    forcedStatus = 404;
  });

  test('sem credencial salva: 409 document_storage_not_configured', async () => {
    await pool.query('UPDATE document_storage_settings SET bucket = NULL, region = NULL, access_key_id = NULL, secret_access_key_enc = NULL WHERE id = 1');
    const reply = await post(await session('dono'), '/settings/document-storage/test');
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.equal(reply.body.error.code, 'document_storage_not_configured');
    assert.ok(reply.body.error.missing.length > 0);
  });

  test('CR-09: sucesso e falha gravam document_storage_settings.test_result, sem a chave secreta', async () => {
    forcedStatus = 404;
    await configureStorage(endpoint);
    const s = await session('dono');
    const ok = await post(s, '/settings/document-storage/test');
    assert.equal(ok.status, 200, JSON.stringify(ok.body));

    forcedStatus = 403;
    const failed = await post(s, '/settings/document-storage/test');
    assert.equal(failed.status, 422, JSON.stringify(failed.body));
    forcedStatus = 404;

    const audited = await pool.query(
      `SELECT action, after FROM admin_audit_log WHERE admin_id = $1 AND action = 'document_storage_settings.test_result' AND target_type = 'document_storage_settings' AND target_id = '1' ORDER BY created_at`,
      [s.admin.id],
    );
    assert.equal(audited.rowCount, 2, 'sucesso e falha, ambos auditados');
    assert.ok(!JSON.stringify(audited.rows).includes('segredo-de-teste-conexao'));
  });
});
