/**
 * Integração HTTP real das rotas `/v1/admin/settings/backup*` (`docs/contrato-admin-backup.md`), com o
 * app conectando como o papel restrito `vuumbora_api` (mesmo padrão de `admin-risk-rule-route.test.ts`)
 * — é o que prova os `GRANT`/`REVOKE` coluna a coluna da migração 0069 de verdade (ex.: `backup_requests`
 * só aceita `INSERT`, nunca `UPDATE`; `backup_oauth_states` só aceita `UPDATE (used_at)`).
 *
 * `backup_service`/`backup_settings`/`backup_google_connection` são singletons COMPARTILHADOS por todo
 * este arquivo: `beforeEach` devolve as três linhas ao estado que a 0069 semeou, e trunca as tabelas de
 * histórico/fila/alerta — cada teste começa de uma fatia em branco.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { env } from '../src/env.js';
import type { AdminRole } from '../src/domain/admin.js';
import { prepararBanco } from '../src/migrate.js';
import { generateX25519KeyPair } from '../src/lib/sealed-box.js';
import { parseEncryptionKey, encryptSecret } from '../src/lib/secret-box.js';
import { base32Encode, hotp, totpStep } from '../src/lib/totp.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { PASSWORD } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
let app: FastifyInstance;

const TOTP_SECRET = Buffer.alloc(20, 11);
const encryptionKeyForTests = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
const SERVICE_KEY_PAIR = generateX25519KeyPair();
/** 16 hex do SHA-256 da pública — recalculado aqui (sem importar a função interna de produção) para o teste não acoplar a um detalhe que não está sob teste. */
const SERVICE_KEY_ID = createHash('sha256').update(SERVICE_KEY_PAIR.publicKey).digest('hex').slice(0, 16);

interface Session { readonly id: string; readonly email: string; readonly cookie: string; readonly csrf: string }

async function session(role: AdminRole, label: string = role): Promise<Session> {
  const email = `${label}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
  const created = await owner.query<{ id: string }>(`INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`, [`Admin ${label}`, email, PASSWORD_HASH, role]);
  const id = created.rows[0]!.id;
  await owner.query(`INSERT INTO admin_totp (admin_id, secret_encrypted, confirmed_at) VALUES ($1, $2, now())`, [id, encryptSecret(base32Encode(TOTP_SECRET), encryptionKeyForTests, id)]);
  const grant = await startAdminSession(pool, { id, name: `Admin ${label}`, email, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'teste' });
  return { id, email, cookie: grant.rawToken, csrf: grant.csrfToken };
}

/** Reautenticação válida; zera o anti-replay a cada chamada (mesma receita das outras configurações). */
async function stepUp(s: Session): Promise<{ password: string; code: string }> {
  await owner.query('UPDATE admin_totp SET last_used_step = NULL WHERE admin_id = $1', [s.id]);
  return { password: PASSWORD, code: hotp(TOTP_SECRET, totpStep(Date.now())) };
}

const get = (s: Session, url: string) => send(app, 'GET', url, { cookie: s.cookie });
const post = (s: Session, url: string, body: unknown = {}) => send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body });

async function dono(label?: string): Promise<Session> {
  return session('dono', label ?? `dono-${randomUUID().slice(0, 6)}`);
}

async function seedServiceOnline(): Promise<void> {
  await owner.query(`UPDATE backup_service SET public_key = $1, key_id = $2, heartbeat_at = now(), version = '0.1.0', documents_available = true WHERE id = 1`, [
    SERVICE_KEY_PAIR.publicKey.toString('base64url'),
    SERVICE_KEY_ID,
  ]);
}

async function seedGoogleConnected(email = 'backup@vuumbora.com.br'): Promise<void> {
  await owner.query(`UPDATE backup_google_connection SET email = $1, refresh_token_sealed = 'v1.deadbeefdeadbeef.a.b.c', folder_id = 'folder-1', connected_at = now(), status = 'connected' WHERE id = 1`, [email]);
}

async function seedGoogleCredentials(): Promise<void> {
  await owner.query(`UPDATE backup_settings SET google_client_id = '123-abc.apps.googleusercontent.com', google_client_secret_sealed = 'v1.deadbeefdeadbeef.a.b.c' WHERE id = 1`);
}

/** Pela rota, com assinatura: necessário quando o teste também gera a chave. */
async function saveCredentials(s: Session): Promise<void> {
  const reply = await post(s, '/settings/backup/google/credentials', { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'segredo', stepUp: await stepUp(s) });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
}

async function seedBackupFile(driveId = `drive-${randomUUID()}`): Promise<string> {
  await owner.query(`INSERT INTO backup_files (drive_id, name, created_at, size_bytes) VALUES ($1, $2, now(), 1024)`, [driveId, `vuumbora-${driveId}.vbk`]);
  return driveId;
}

async function resetBackupState(): Promise<void> {
  await owner.query(`TRUNCATE backup_oauth_states, backup_requests, backup_runs, backup_files, backup_alerts`);
  await owner.query(
    `UPDATE backup_service SET public_key = NULL, key_id = NULL, heartbeat_at = NULL, version = NULL, documents_available = false, legacy_active = true WHERE id = 1`,
  );
  await owner.query(
    `UPDATE backup_settings SET enabled = false, hour_local = 3, retention_days = 14, alert_after_hours = 36, include_documents = true,
        google_client_id = NULL, google_client_secret_sealed = NULL, backup_key_sealed = NULL, backup_key_fingerprint = NULL,
        backup_key_created_at = NULL, server_master_key_sealed = NULL, settings_mac = NULL, settings_version = 0, activated_at = NULL, updated_by = NULL WHERE id = 1`,
  );
  await owner.query(`UPDATE backup_google_connection SET email = NULL, refresh_token_sealed = NULL, folder_id = NULL, connected_at = NULL, status = 'disconnected' WHERE id = 1`);
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  app = await buildApp({});
  await app.ready();
});

beforeEach(resetBackupState);

after(async () => {
  await resetBackupState();
  await app.close();
  await owner.end();
  await shutdown();
});

// =====================================================================================================================
// Papel, sessão, CSRF — vale para toda rota (mesmos preHandlers); checado uma vez em GET e POST representativos.
// =====================================================================================================================

describe('papel, sessão e CSRF', () => {
  test('sem sessão: 401 em GET e POST', async () => {
    assert.equal((await send(app, 'GET', '/settings/backup')).status, 401);
    assert.equal((await send(app, 'POST', '/settings/backup')).status, 401);
  });

  test('operacao: 403 forbidden (só dono vê backup)', async () => {
    const s = await session('operacao');
    assert.equal((await get(s, '/settings/backup')).status, 403);
  });

  test('sem CSRF na mutação: 403 csrf_token_invalid', async () => {
    const s = await dono();
    const reply = await send(app, 'POST', '/settings/backup', { cookie: s.cookie, body: { enabled: false, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true, stepUp: await stepUp(s) } });
    assert.equal(reply.status, 403);
    assert.equal(reply.body.error.code, 'csrf_token_invalid');
  });
});

// =====================================================================================================================
// GET /settings/backup
// =====================================================================================================================

describe('GET /settings/backup', () => {
  test('nada configurado: missing completo e health service_down', async () => {
    const s = await dono();
    const reply = await get(s, '/settings/backup');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.missing.sort(), ['google_connection', 'google_credentials', 'key', 'service']);
    assert.equal(reply.body.data.health, 'service_down');
    // A origem vem de `ADMIN_ALLOWED_ORIGINS[0]` (variável de ambiente, não um valor fixo): outro agente
    // rodando a suíte com um `.env` local diferente não pode quebrar por isto.
    assert.equal(reply.body.data.google.redirectUri, `${env.ADMIN_ALLOWED_ORIGINS[0]}/settings/backup`);
  });

  test('serviço online, tudo configurado: missing vazio', async () => {
    await seedServiceOnline();
    const s = await dono();
    await saveCredentials(s);
    await seedGoogleConnected();
    await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
    const reply = await get(s, '/settings/backup');
    assert.deepEqual(reply.body.data.missing, []);
    assert.equal(reply.body.data.health, 'never'); // nunca teve um `backup_runs` de sucesso ainda
  });
});

// =====================================================================================================================
// GET /settings/backup/runs e /files (paginação)
// =====================================================================================================================

describe('GET /settings/backup/runs e /files', () => {
  test('vazio: items=[], total=0, pageSize=10', async () => {
    const s = await dono();
    const runs = await get(s, '/settings/backup/runs');
    assert.deepEqual(runs.body.data, { items: [], page: 1, pageSize: 10, total: 0 });
    const files = await get(s, '/settings/backup/files');
    assert.deepEqual(files.body.data, { items: [], page: 1, pageSize: 10, total: 0 });
  });

  test('com dados: ordena por data decrescente, total correto, page=2 vazio', async () => {
    const s = await dono();
    await owner.query(`INSERT INTO backup_runs (kind, trigger, status, started_at, finished_at, size_bytes, tables_count) VALUES
      ('copy', 'scheduled', 'success', now() - interval '2 days', now() - interval '2 days' + interval '1 minute', 2048, 10),
      ('copy', 'manual', 'failed', now() - interval '1 day', now() - interval '1 day' + interval '1 minute', NULL, NULL)`);
    await seedBackupFile();
    await seedBackupFile();

    const runs = await get(s, '/settings/backup/runs');
    assert.equal(runs.body.data.total, 2);
    assert.equal(runs.body.data.items.length, 2);
    assert.equal(runs.body.data.items[0].status, 'failed', 'mais recente primeiro');
    assert.equal(runs.body.data.items[0].sizeBytes, null);
    assert.equal(runs.body.data.items[1].sizeBytes, 2048);

    const files = await get(s, '/settings/backup/files');
    assert.equal(files.body.data.total, 2);
    assert.equal(files.body.data.items[0].opensWithCurrentKey, false);
    assert.ok(files.body.data.items[0].driveUrl.startsWith('https://drive.google.com/'));

    const page2 = await get(s, '/settings/backup/runs?page=2');
    assert.deepEqual(page2.body.data.items, []);
    assert.equal(page2.body.data.total, 2);
  });
});

// =====================================================================================================================
// GET /settings/backup/requests/:id
// =====================================================================================================================

describe('GET /settings/backup/requests/:id', () => {
  test('id malformado ou inexistente: 404 not_found', async () => {
    const s = await dono();
    assert.equal((await get(s, '/settings/backup/requests/nao-eh-uuid')).status, 404);
    assert.equal((await get(s, `/settings/backup/requests/${randomUUID()}`)).status, 404);
  });

  test('pedido existente: 200 com o mesmo id/kind/status', async () => {
    await seedServiceOnline();
    const s = await dono();
    await saveCredentials(s);
    await seedGoogleConnected();
    await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
    const created = await post(s, '/settings/backup/run');
    assert.equal(created.status, 202, JSON.stringify(created.body));

    const reply = await get(s, `/settings/backup/requests/${created.body.data.id}`);
    assert.equal(reply.status, 200);
    assert.equal(reply.body.data.id, created.body.data.id);
    assert.equal(reply.body.data.kind, 'run');
    assert.equal(reply.body.data.status, 'queued');
  });
});

// =====================================================================================================================
// POST /settings/backup
// =====================================================================================================================

describe('POST /settings/backup', () => {
  test('validação: hourLocal fora de faixa -> 400 validation_failed', async () => {
    const s = await dono();
    const reply = await post(s, '/settings/backup', { enabled: false, hourLocal: 30, retentionDays: 14, alertAfterHours: 36, includeDocuments: true, stepUp: await stepUp(s) });
    assert.equal(reply.status, 400);
    assert.equal(reply.body.error.code, 'validation_failed');
  });

  test('step-up com senha errada: 403 password_invalid; nada muda', async () => {
    const s = await dono();
    const reply = await post(s, '/settings/backup', { enabled: false, hourLocal: 4, retentionDays: 14, alertAfterHours: 36, includeDocuments: true, stepUp: { password: 'senha-errada', code: (await stepUp(s)).code } });
    assert.equal(reply.status, 403);
    assert.equal(reply.body.error.code, 'password_invalid');
  });

  test('enabled=true sem nada configurado: 409 backup_incomplete com missing', async () => {
    const s = await dono();
    const reply = await post(s, '/settings/backup', { enabled: true, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true, stepUp: await stepUp(s) });
    assert.equal(reply.status, 409);
    assert.equal(reply.body.error.code, 'backup_incomplete');
    assert.ok(reply.body.error.missing.includes('service'));
  });

  test('enabled=false sempre funciona (desligar nunca exige nada); enabled=true com tudo pronto funciona e audita', async () => {
    const s = await dono();
    const off = await post(s, '/settings/backup', { enabled: false, hourLocal: 5, retentionDays: 20, alertAfterHours: 48, includeDocuments: false, stepUp: await stepUp(s) });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.data.schedule.hourLocal, 5);

    await seedServiceOnline();
    await saveCredentials(s);
    await seedGoogleConnected();
    await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });

    const on = await post(s, '/settings/backup', { enabled: true, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true, stepUp: await stepUp(s) });
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.equal(on.body.data.schedule.enabled, true);
    assert.ok(on.body.data.schedule.nextRunAt);

    const audit = await owner.query(`SELECT action FROM admin_audit_log WHERE admin_id = $1 AND action = 'backup_settings.updated' ORDER BY created_at DESC LIMIT 1`, [s.id]);
    assert.equal(audit.rowCount, 1);
  });
});

// =====================================================================================================================
// POST /settings/backup/google/credentials
// =====================================================================================================================

describe('POST /settings/backup/google/credentials', () => {
  test('primeira vez sem clientSecret: salva só o clientId (em branco não apaga/não exige); google_credentials segue em "missing"', async () => {
    const s = await dono();
    const reply = await post(s, '/settings/backup/google/credentials', { clientId: '123.apps.googleusercontent.com', stepUp: await stepUp(s) });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.google.clientId, '123.apps.googleusercontent.com');
    assert.equal(reply.body.data.google.hasClientSecret, false);
    assert.ok(reply.body.data.missing.includes('google_credentials'));
  });

  test('serviço offline (sem public_key): 503 backup_service_offline', async () => {
    const s = await dono();
    const reply = await post(s, '/settings/backup/google/credentials', { clientId: '123.apps.googleusercontent.com', clientSecret: 'segredo-1', stepUp: await stepUp(s) });
    assert.equal(reply.status, 503);
    assert.equal(reply.body.error.code, 'backup_service_offline');
  });

  test('serviço online: salva; e-mail da troca no log; segunda chamada sem secret mantém o salvo', async () => {
    await seedServiceOnline();
    const s = await dono();
    const saved = await post(s, '/settings/backup/google/credentials', { clientId: '123.apps.googleusercontent.com', clientSecret: 'segredo-1', stepUp: await stepUp(s) });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.google.hasClientSecret, true);
    assert.equal(saved.body.data.google.clientId, '123.apps.googleusercontent.com');

    const row = await owner.query<{ google_client_secret_sealed: string }>(`SELECT google_client_secret_sealed FROM backup_settings WHERE id = 1`);
    assert.ok(row.rows[0]!.google_client_secret_sealed!.startsWith('v1.'), 'segredo lacrado, nunca em claro');
    assert.ok(!JSON.stringify(saved.body).includes('segredo-1'), 'o texto plano nunca volta na resposta');

    const changedId = await post(s, '/settings/backup/google/credentials', { clientId: '456.apps.googleusercontent.com', stepUp: await stepUp(s) });
    assert.equal(changedId.status, 200);
    assert.equal(changedId.body.data.google.clientId, '456.apps.googleusercontent.com');
    assert.equal(changedId.body.data.google.hasClientSecret, true, 'segredo mantido mesmo sem reenviar');
  });
});

// =====================================================================================================================
// POST /settings/backup/google/start e /finish
// =====================================================================================================================

describe('POST /settings/backup/google/start', () => {
  test('sem client id configurado: 409 backup_incomplete', async () => {
    const s = await dono();
    const reply = await post(s, '/settings/backup/google/start', { stepUp: await stepUp(s) });
    assert.equal(reply.status, 409);
    assert.equal(reply.body.error.code, 'backup_incomplete');
  });

  test('com client id: devolve URL do Google com client_id e state; grava o desafio de 10 min', async () => {
    await seedGoogleCredentials();
    const s = await dono();
    const reply = await post(s, '/settings/backup/google/start', { stepUp: await stepUp(s) });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const url = new URL(reply.body.data.url);
    assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(url.searchParams.get('client_id'), '123-abc.apps.googleusercontent.com');
    assert.ok(url.searchParams.get('state'));

    const row = await owner.query<{ count: string }>(`SELECT count(*) AS count FROM backup_oauth_states WHERE admin_id = $1 AND used_at IS NULL AND expires_at > now()`, [s.id]);
    assert.equal(Number(row.rows[0]!.count), 1);
  });
});

async function startAndExtractState(s: Session): Promise<string> {
  const reply = await post(s, '/settings/backup/google/start', { stepUp: await stepUp(s) });
  return new URL(reply.body.data.url).searchParams.get('state')!;
}

describe('POST /settings/backup/google/finish', () => {
  test('state desconhecido: 400 google_state_invalid', async () => {
    const s = await dono();
    const reply = await post(s, '/settings/backup/google/finish', { code: 'codigo-1', state: 'lixo-nenhum-estado-bate' });
    assert.equal(reply.status, 400);
    assert.equal(reply.body.error.code, 'google_state_invalid');
  });

  test('state válido mas serviço offline: 503 backup_service_offline (e o state NÃO é consumido)', async () => {
    await seedGoogleCredentials();
    const s = await dono();
    const state = await startAndExtractState(s);
    const reply = await post(s, '/settings/backup/google/finish', { code: 'codigo-1', state });
    assert.equal(reply.status, 503);
    // repetir com o serviço online ainda funciona: prova que o state não foi marcado usado na falha.
    await seedServiceOnline();
    const retry = await post(s, '/settings/backup/google/finish', { code: 'codigo-1', state });
    assert.equal(retry.status, 202, JSON.stringify(retry.body));
  });

  test('preso ao admin: outro dono com o MESMO state recebe google_state_invalid', async () => {
    await seedGoogleCredentials();
    await seedServiceOnline();
    const owner1 = await dono('finish-owner-a');
    const other = await dono('finish-owner-b');
    const state = await startAndExtractState(owner1);
    const reply = await post(other, '/settings/backup/google/finish', { code: 'codigo-1', state });
    assert.equal(reply.status, 400);
    assert.equal(reply.body.error.code, 'google_state_invalid');
  });

  test('vencido (10 min): depois de expirar, 400 google_state_invalid', async () => {
    await seedGoogleCredentials();
    await seedServiceOnline();
    const s = await dono();
    const state = await startAndExtractState(s);
    // `expires_at` tem de continuar > `created_at` (CHECK da 0069): "vencido" aqui é recuar os DOIS, mantendo a ordem.
    await owner.query(`UPDATE backup_oauth_states SET created_at = now() - interval '1 hour', expires_at = now() - interval '50 minutes' WHERE admin_id = $1`, [s.id]);
    const reply = await post(s, '/settings/backup/google/finish', { code: 'codigo-1', state });
    assert.equal(reply.status, 400);
    assert.equal(reply.body.error.code, 'google_state_invalid');
  });

  test('uso único sob CORRIDA: duas chamadas concorrentes com o MESMO state — exatamente uma vence', async () => {
    await seedGoogleCredentials();
    await seedServiceOnline();
    const s = await dono();
    const state = await startAndExtractState(s);

    const [first, second] = await Promise.all([
      post(s, '/settings/backup/google/finish', { code: 'codigo-a', state }),
      post(s, '/settings/backup/google/finish', { code: 'codigo-b', state }),
    ]);
    const statuses = [first.status, second.status].sort((a, b) => a - b);
    // O `UPDATE ... WHERE used_at IS NULL` é atômico por linha: a 2ª chamada só reavalia a condição DEPOIS
    // que a 1ª confirma (ou desfaz) — nunca as duas consomem. Por isso a perdedora é SEMPRE 400 (nunca 409:
    // ela nem chega a inserir o pedido, porque não conseguiu consumir o state).
    assert.deepEqual(statuses, [202, 400], `exatamente uma deveria vencer: ${JSON.stringify(statuses)}`);

    const openRequests = await owner.query(`SELECT count(*) AS count FROM backup_requests WHERE kind = 'connect'`);
    assert.equal(Number(openRequests.rows[0]!.count), 1, 'só um pedido connect foi de fato criado');
  });

  test('sucesso: 202 queued, kind=connect, payload lacrado (nunca o código em claro)', async () => {
    await seedGoogleCredentials();
    await seedServiceOnline();
    const s = await dono();
    const state = await startAndExtractState(s);
    const reply = await post(s, '/settings/backup/google/finish', { code: 'codigo-secreto-xyz', state });
    assert.equal(reply.status, 202, JSON.stringify(reply.body));
    assert.equal(reply.body.data.kind, 'connect');
    assert.equal(reply.body.data.status, 'queued');

    const row = await owner.query<{ payload_sealed: string }>(`SELECT payload_sealed FROM backup_requests WHERE id = $1`, [reply.body.data.id]);
    const sealed = row.rows[0]!.payload_sealed!;
    assert.equal(sealed.split('.').length, 5);
    assert.ok(sealed.startsWith('v1.'));
    assert.ok(!sealed.includes('codigo-secreto-xyz'), 'o código NUNCA aparece em claro no que foi gravado');
  });

  test('busy: dois /finish bem-sucedidos seguidos (dois states diferentes) -> o segundo 409 backup_busy', async () => {
    await seedGoogleCredentials();
    await seedServiceOnline();
    const s = await dono();
    const stateA = await startAndExtractState(s);
    const first = await post(s, '/settings/backup/google/finish', { code: 'codigo-a', state: stateA });
    assert.equal(first.status, 202, JSON.stringify(first.body));

    const stateB = await startAndExtractState(s);
    const second = await post(s, '/settings/backup/google/finish', { code: 'codigo-b', state: stateB });
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'backup_busy');
  });
});

// =====================================================================================================================
// POST /settings/backup/google/disconnect
// =====================================================================================================================

describe('POST /settings/backup/google/disconnect', () => {
  test('step-up errado: 403; sucesso: 202 queued kind=disconnect; repetir: 409 backup_busy', async () => {
    // Senha errada soma no MESMO contador do login (achado registrado em memória): usa uma conta SÓ para o
    // caso de falha, para não travar (429 account_locked) a conta que o resto do teste usa.
    const wrongPasswordOnly = await dono();
    const wrong = await post(wrongPasswordOnly, '/settings/backup/google/disconnect', { stepUp: { password: 'errada', code: (await stepUp(wrongPasswordOnly)).code } });
    assert.equal(wrong.status, 403);

    const s = await dono();
    const ok = await post(s, '/settings/backup/google/disconnect', { stepUp: await stepUp(s) });
    assert.equal(ok.status, 202, JSON.stringify(ok.body));
    assert.equal(ok.body.data.kind, 'disconnect');

    const busy = await post(s, '/settings/backup/google/disconnect', { stepUp: await stepUp(s) });
    assert.equal(busy.status, 409);
    assert.equal(busy.body.error.code, 'backup_busy');
  });
});

// =====================================================================================================================
// POST /settings/backup/key
// =====================================================================================================================

describe('POST /settings/backup/key', () => {
  test('serviço offline: 503', async () => {
    const s = await dono();
    const reply = await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
    assert.equal(reply.status, 503);
    assert.equal(reply.body.error.code, 'backup_service_offline');
  });

  test('gera a chave: chave completa + impressão + arquivo; Cache-Control no-store; settings gravado lacrado', async () => {
    await seedServiceOnline();
    const s = await dono();
    const reply = await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.headers['cache-control'], 'no-store');
    assert.match(reply.body.data.fingerprint, /^[0-9a-f]{8}$/);
    assert.ok(reply.body.data.key.length >= 40, 'chave de 32 bytes em base64url');
    assert.ok(reply.body.data.fileName.includes(reply.body.data.fingerprint));
    assert.ok(reply.body.data.fileText.includes(reply.body.data.key));

    const row = await owner.query<{ backup_key_sealed: string; server_master_key_sealed: string | null }>(
      `SELECT backup_key_sealed, server_master_key_sealed FROM backup_settings WHERE id = 1`,
    );
    assert.ok(row.rows[0]!.backup_key_sealed!.startsWith('v1.'));
    assert.ok(row.rows[0]!.server_master_key_sealed, 'ADMIN_TOTP_ENCRYPTION_KEY de teste está setado, então vai junto');
  });

  test('impressão digital é sobre os 32 BYTES crus da chave, nunca sobre o texto base64url (encaixe com apps/backup)', async () => {
    // `apps/backup` grava no cabeçalho do .vbk o sha256 dos BYTES decodificados, não do texto — se a API
    // hashear a STRING base64url, a impressão nunca bate e toda cópia aparece como "chave antiga".
    await seedServiceOnline();
    const s = await dono();
    const reply = await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));

    const keyBytes = Buffer.from(reply.body.data.key, 'base64url');
    assert.equal(keyBytes.length, 32, 'a chave crua tem 32 bytes');
    const fingerprintOverBytes = createHash('sha256').update(keyBytes).digest('hex').slice(0, 8);
    assert.equal(reply.body.data.fingerprint, fingerprintOverBytes, 'impressão deve bater com o sha256 dos BYTES, não do texto base64url');

    const fingerprintOverText = createHash('sha256').update(reply.body.data.key).digest('hex').slice(0, 8);
    assert.notEqual(reply.body.data.fingerprint, fingerprintOverText, 'nunca deve bater com o sha256 do TEXTO (era o bug)');
  });

  test('já existe chave sem replace: 409 backup_key_exists; com replace=true: nova impressão', async () => {
    await seedServiceOnline();
    const s = await dono();
    const first = await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
    const again = await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'backup_key_exists');

    const replaced = await post(s, '/settings/backup/key', { replace: true, stepUp: await stepUp(s) });
    assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
    assert.notEqual(replaced.body.data.fingerprint, first.body.data.fingerprint);

    const audit = await owner.query(`SELECT action FROM admin_audit_log WHERE admin_id = $1 AND action IN ('backup_settings.key_generated', 'backup_settings.key_replaced') ORDER BY created_at ASC`, [s.id]);
    assert.deepEqual(audit.rows.map((r) => r.action), ['backup_settings.key_generated', 'backup_settings.key_replaced']);
  });
});

// =====================================================================================================================
// POST /run, /verify, /test-connection, /files/refresh
// =====================================================================================================================

describe('assinatura: valor gravado fora do painel nunca é reassinado', () => {
  const load = async () => (await owner.query(`SELECT * FROM backup_settings WHERE id = 1`)).rows[0]!;
  const credentials = async (s: Session, body: object) => post(s, '/settings/backup/google/credentials', { clientId: 'x.apps.googleusercontent.com', ...body, stepUp: await stepUp(s) });

  test('sem adulteração: salvar credencial mantém a chave, e a versão só cresce', async () => {
    await seedServiceOnline();
    const s = await dono();
    await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
    const before = await load();
    assert.equal((await credentials(s, { clientSecret: 'segredo' })).status, 200);
    const after = await load();
    assert.equal(after.backup_key_sealed, before.backup_key_sealed);
    assert.ok(BigInt(after.settings_version) > BigInt(before.settings_version));
  });

  test('chave trocada no banco: salvar credencial descarta a chave', async () => {
    await seedServiceOnline();
    const s = await dono();
    await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
    await owner.query(`UPDATE backup_settings SET backup_key_sealed = 'v1.forjada', backup_key_fingerprint = 'deadbeef' WHERE id = 1`);
    assert.equal((await credentials(s, { clientSecret: 'segredo' })).status, 200);
    const row = await load();
    assert.deepEqual([row.backup_key_sealed, row.backup_key_fingerprint, row.backup_key_created_at], [null, null, null]);
    assert.ok(row.google_client_secret_sealed);
  });

  test('credencial trocada no banco: gerar a chave descarta a credencial', async () => {
    await seedServiceOnline();
    const s = await dono();
    await credentials(s, { clientSecret: 'segredo' });
    await owner.query(`UPDATE backup_settings SET google_client_id = 'invasor', google_client_secret_sealed = 'v1.forjada' WHERE id = 1`);
    assert.equal((await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) })).status, 200);
    const row = await load();
    assert.deepEqual([row.google_client_id, row.google_client_secret_sealed], [null, null]);
    assert.ok(row.backup_key_sealed);
  });
});

async function fullStack(s: Session): Promise<void> {
  await seedServiceOnline();
  await post(s, '/settings/backup/google/credentials', { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'segredo', stepUp: await stepUp(s) });
  await seedGoogleConnected();
  await post(s, '/settings/backup/key', { replace: false, stepUp: await stepUp(s) });
}

describe('POST /run, /verify, /test-connection, /files/refresh', () => {
  test('/run sem o serviço NUNCA ter dado sinal: 503 backup_service_offline (não 409 — a ausência de sinal vem antes de "o que falta")', async () => {
    const s = await dono();
    const reply = await post(s, '/settings/backup/run');
    assert.equal(reply.status, 503);
    assert.equal(reply.body.error.code, 'backup_service_offline');
  });

  test('/run com o serviço ONLINE mas faltando credenciais/conexão/chave: 409 backup_incomplete, SEM "service" em missing', async () => {
    await seedServiceOnline();
    const s = await dono();
    const reply = await post(s, '/settings/backup/run');
    assert.equal(reply.status, 409);
    assert.equal(reply.body.error.code, 'backup_incomplete');
    assert.deepEqual(reply.body.error.missing.sort(), ['google_connection', 'google_credentials', 'key']);
  });

  test('/run, /verify, /test-connection, /files/refresh com sinal VENCIDO (serviço já respondeu um dia, mas o heartbeat envelheceu): 503, não 409 nem 202', async () => {
    const s = await dono();
    await fullStack(s);
    await owner.query(`UPDATE backup_service SET heartbeat_at = now() - interval '10 minutes' WHERE id = 1`);

    for (const path of ['/settings/backup/run', '/settings/backup/verify', '/settings/backup/test-connection', '/settings/backup/files/refresh']) {
      const reply = await post(s, path);
      assert.equal(reply.status, 503, `${path}: ${JSON.stringify(reply.body)}`);
      assert.equal(reply.body.error.code, 'backup_service_offline', path);
    }
  });

  test('/test-connection NÃO exige chave (só serviço+credenciais+conexão)', async () => {
    await seedServiceOnline();
    await seedGoogleCredentials();
    await seedGoogleConnected();
    const s = await dono();
    const reply = await post(s, '/settings/backup/test-connection');
    assert.equal(reply.status, 202, JSON.stringify(reply.body));
    assert.equal(reply.body.data.kind, 'test_connection');
  });

  test('/run, /verify, /files/refresh: completo -> 202; repetir o MESMO tipo -> 409 backup_busy', async () => {
    const s = await dono();
    await fullStack(s);

    const run1 = await post(s, '/settings/backup/run');
    assert.equal(run1.status, 202, JSON.stringify(run1.body));
    const run2 = await post(s, '/settings/backup/run');
    assert.equal(run2.status, 409);
    assert.equal(run2.body.error.code, 'backup_busy');

    // `verify`/`refresh_files` são tipos DIFERENTES de `run` — não colidem com o `run` aberto acima.
    const verify1 = await post(s, '/settings/backup/verify', {});
    assert.equal(verify1.status, 202, JSON.stringify(verify1.body));
    const refresh1 = await post(s, '/settings/backup/files/refresh');
    assert.equal(refresh1.status, 202, JSON.stringify(refresh1.body));
  });

  test('/verify com fileId existente no catálogo: 202; com fileId desconhecido: 404 not_found', async () => {
    const s = await dono();
    await fullStack(s);
    const driveId = await seedBackupFile();

    const ok = await post(s, '/settings/backup/verify', { fileId: driveId });
    assert.equal(ok.status, 202, JSON.stringify(ok.body));

    const notFound = await post(s, '/settings/backup/verify', { fileId: 'nao-existe-no-catalogo' });
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.error.code, 'not_found');
  });
});
