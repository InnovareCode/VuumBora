/**
 * Regras do antifraude pelo painel — fase A3 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §A3/§A6) contra o
 * Postgres REAL, com o app conectando como o papel restrito `vuumbora_api` (mesmo padrão de
 * `admin-risk-route.test.ts`). Foco: papel (só `dono`), o catálogo fechado, a concorrência otimista, o
 * step-up CONDICIONAL (liga/desliga `hold`, troca de senha errada/código errado, ausência de `stepUp`) e as
 * recusas do banco (`enabled_requires_config`/`hold_requires_duration`).
 *
 * `risk_rules` é COMPARTILHADA com `risk-sweep-service.test.ts`/`admin-risk-route.test.ts` (sem reset entre
 * arquivos, `npm test` roda tudo no mesmo processo) — por isso os testes usam DOIS códigos que mais nenhum
 * outro arquivo toca hoje (`PAIR_REPEATED_SHORT_TRIPS`, `VEH_PLATE_REUSED`) e `before`/`after` restauram as
 * duas linhas ao estado semeado pela 0051 (mesma lição registrada em memória sobre `resetRule`).
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { AdminRole } from '../src/domain/admin.js';
import { prepararBanco } from '../src/migrate.js';
import { parseEncryptionKey, encryptSecret } from '../src/lib/secret-box.js';
import { base32Encode, hotp, totpStep } from '../src/lib/totp.js';
import { ADMIN_RISK_RULE_ROUTE_ERRORS } from '../src/routes/admin-risk-rule-route.js';
import { startAdminSession } from '../src/services/admin-auth-service.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { PASSWORD } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 4 });
let app: FastifyInstance;

const TOTP_SECRET = Buffer.alloc(20, 9);
const encryptionKeyForTests = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));
// Hash de verdade (diferente de `SCRUB_HASH` de outros testes): aqui o step-up CONFERE a senha, então
// precisa bater com `PASSWORD` — `bcrypt.hash` de verdade (custo baixo só para teste ser rápido).
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);

interface Session { readonly id: string; readonly email: string; readonly cookie: string; readonly csrf: string }

async function session(role: AdminRole, email = `${role}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`): Promise<Session> {
  const created = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`Admin ${role}`, email, PASSWORD_HASH, role],
  );
  const id = created.rows[0]!.id;
  await owner.query(`INSERT INTO admin_totp (admin_id, secret_encrypted, confirmed_at) VALUES ($1, $2, now())`, [
    id,
    encryptSecret(base32Encode(TOTP_SECRET), encryptionKeyForTests, id),
  ]);
  const grant = await startAdminSession(pool, { id, name: `Admin ${role}`, email, role }, { ttlHours: 1, absoluteTtlHours: 2, ipAddress: '127.0.0.1', userAgent: 'teste' });
  return { id, email, cookie: grant.rawToken, csrf: grant.csrfToken };
}

/** Reautenticação válida; zera o anti-replay a cada chamada (mesma receita de `admin-operations-settings-route.test.ts`). */
async function stepUp(s: Session): Promise<{ password: string; code: string }> {
  await owner.query('UPDATE admin_totp SET last_used_step = NULL WHERE admin_id = $1', [s.id]);
  return { password: PASSWORD, code: hotp(TOTP_SECRET, totpStep(Date.now())) };
}

const get = (s: Session, url: string) => send(app, 'GET', url, { cookie: s.cookie });
const post = (s: Session, url: string, body: unknown = {}) => send(app, 'POST', url, { cookie: s.cookie, csrf: s.csrf, body });

/** Códigos de step-up (`sendFactorFailure`, `admin-auth-http.ts`) — fora do catálogo da rota, que só traduz `UpdateRiskRuleOutcome`. */
const STEP_UP_STATUSES = { password_invalid: 403, invalid_second_factor: 401 } as const;

function assertRefused(reply: { status: number; body: any }, code: keyof typeof ADMIN_RISK_RULE_ROUTE_ERRORS | keyof typeof STEP_UP_STATUSES | 'forbidden' | 'csrf_token_invalid'): void {
  const status =
    code === 'forbidden' || code === 'csrf_token_invalid'
      ? 403
      : code in STEP_UP_STATUSES
        ? STEP_UP_STATUSES[code as keyof typeof STEP_UP_STATUSES]
        : ADMIN_RISK_RULE_ROUTE_ERRORS[code as keyof typeof ADMIN_RISK_RULE_ROUTE_ERRORS].status;
  assert.equal(reply.status, status, `esperado ${status} ${code}, veio ${reply.status} ${JSON.stringify(reply.body)}`);
  assert.equal(reply.body?.error?.code, code, JSON.stringify(reply.body));
}

// =====================================================================================================================
// Restaura `PAIR_REPEATED_SHORT_TRIPS`/`VEH_PLATE_REUSED` ao que a migração 0051 semeou — nenhum outro
// arquivo da suíte toca estes dois códigos hoje.
// =====================================================================================================================

const SEEDED = {
  PAIR_REPEATED_SHORT_TRIPS: { action: 'signal', enabled: false, threshold: null, window_hours: null, hold_hours: null },
  VEH_PLATE_REUSED: { action: 'case', enabled: false, threshold: null, window_hours: null, hold_hours: null },
} as const;

async function restoreRules(): Promise<void> {
  for (const [code, seed] of Object.entries(SEEDED)) {
    await owner.query(
      `UPDATE risk_rules SET action = $2, enabled = $3, threshold = $4, window_hours = $5, hold_hours = $6 WHERE code = $1`,
      [code, seed.action, seed.enabled, seed.threshold, seed.window_hours, seed.hold_hours],
    );
  }
}

async function configVersionOf(code: string): Promise<string> {
  return (await owner.query<{ config_version: string }>(`SELECT config_version::text FROM risk_rules WHERE code = $1`, [code])).rows[0]!.config_version;
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  await restoreRules();
  app = await buildApp({});
  await app.ready();
});

after(async () => {
  await restoreRules();
  await app.close();
  await owner.end();
  await shutdown();
});

// ---------------------------------------------------------------------------------------------------------------------

describe('papéis (§A6: só dono, diferente de /risk/cases)', () => {
  test('operacao e os demais papéis: 403 forbidden na leitura e na edição', async () => {
    for (const role of ['operacao', 'suporte', 'revisor_documentos', 'financeiro'] as AdminRole[]) {
      const s = await session(role);
      assertRefused(await get(s, '/risk/rules'), 'forbidden');
      const version = await configVersionOf('PAIR_REPEATED_SHORT_TRIPS');
      assertRefused(await post(s, '/risk/rules/PAIR_REPEATED_SHORT_TRIPS', { threshold: 5, expectedConfigVersion: version }), 'forbidden');
    }
  });

  test('sem sessão: 401; sem CSRF na edição: 403 csrf_token_invalid', async () => {
    assert.equal((await send(app, 'GET', '/risk/rules')).status, 401);
    const dono = await session('dono');
    const version = await configVersionOf('PAIR_REPEATED_SHORT_TRIPS');
    const res = await send(app, 'POST', '/risk/rules/PAIR_REPEATED_SHORT_TRIPS', { cookie: dono.cookie, body: { threshold: 5, expectedConfigVersion: version } });
    assertRefused(res, 'csrf_token_invalid');
  });
});

describe('GET /risk/rules', () => {
  test('dono lê o catálogo fechado inteiro (14 linhas)', async () => {
    const dono = await session('dono');
    const reply = await get(dono, '/risk/rules');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.length, 14);
    const row = reply.body.data.find((r: { code: string }) => r.code === 'PAIR_REPEATED_SHORT_TRIPS');
    assert.ok(row, 'PAIR_REPEATED_SHORT_TRIPS está no catálogo');
    assert.equal(row.action, 'signal');
    assert.equal(row.enabled, false);
    assert.ok(typeof row.configVersion === 'string');
  });
});

describe('POST /risk/rules/:code — validação e concorrência', () => {
  test('código fora do catálogo: 404 not_found', async () => {
    const dono = await session('dono');
    assertRefused(await post(dono, '/risk/rules/NAO_EXISTE', { threshold: 5, expectedConfigVersion: '1' }), 'not_found');
  });

  test('corpo sem campo nenhum ou sem expectedConfigVersion: 400 validation_failed', async () => {
    const dono = await session('dono');
    assertRefused(await post(dono, '/risk/rules/PAIR_REPEATED_SHORT_TRIPS', {}), 'validation_failed');
    assertRefused(await post(dono, '/risk/rules/PAIR_REPEATED_SHORT_TRIPS', { threshold: 5 }), 'validation_failed');
  });

  test('versão esperada velha: 409 config_conflict, nada muda', async () => {
    const dono = await session('dono');
    const v1 = await configVersionOf('PAIR_REPEATED_SHORT_TRIPS');
    const first = await post(dono, '/risk/rules/PAIR_REPEATED_SHORT_TRIPS', { threshold: 10, windowHours: 2, expectedConfigVersion: v1 });
    assert.equal(first.status, 200, JSON.stringify(first.body));

    const stale = await post(dono, '/risk/rules/PAIR_REPEATED_SHORT_TRIPS', { threshold: 99, expectedConfigVersion: v1 });
    assertRefused(stale, 'config_conflict');
    const row = (await get(dono, '/risk/rules')).body.data.find((r: { code: string }) => r.code === 'PAIR_REPEATED_SHORT_TRIPS');
    assert.equal(row.threshold, 10, 'a 2ª tentativa com versão velha não entrou');
  });
});

describe('POST /risk/rules/:code — edição sem efeito de contenção: sem step-up', () => {
  test('ajustar threshold/windowHours sem tocar action/enabled: grava, audita risk_rule.updated (before/after)', async () => {
    const dono = await session('dono');
    const version = await configVersionOf('PAIR_REPEATED_SHORT_TRIPS');
    const saved = await post(dono, '/risk/rules/PAIR_REPEATED_SHORT_TRIPS', { threshold: 7, windowHours: 3, expectedConfigVersion: version });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.threshold, 7);
    assert.equal(saved.body.data.windowHours, 3);
    assert.equal(saved.body.data.updatedBy, dono.id);

    const audited = await owner.query<{ before: Record<string, unknown>; after: Record<string, unknown> }>(
      `SELECT before, after FROM admin_audit_log WHERE admin_id = $1 AND action = 'risk_rule.updated' AND target_type = 'risk_rule' AND target_id = 'PAIR_REPEATED_SHORT_TRIPS' ORDER BY created_at DESC LIMIT 1`,
      [dono.id],
    );
    assert.equal(audited.rowCount, 1);
    assert.equal(audited.rows[0]!.after['threshold'], 7);
  });

  test('desligar uma regra JÁ em hold não pede step-up (a transição é "sair de hold", não "entrar")', async () => {
    const dono = await session('dono');
    // Entra em hold primeiro (com step-up, provado no describe seguinte) para então desligar sem step-up.
    const v1 = await configVersionOf('VEH_PLATE_REUSED');
    const activated = await post(dono, '/risk/rules/VEH_PLATE_REUSED', {
      action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: v1, stepUp: await stepUp(dono),
    });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));

    const v2 = activated.body.data.configVersion;
    const disabled = await post(dono, '/risk/rules/VEH_PLATE_REUSED', { enabled: false, expectedConfigVersion: v2 });
    assert.equal(disabled.status, 200, `desligar não exige stepUp: ${JSON.stringify(disabled.body)}`);
    assert.equal(disabled.body.data.enabled, false);
  });
});

describe('POST /risk/rules/:code — step-up condicional (§A6: liga a contenção automática)', () => {
  test('sem stepUp no corpo: 409 step_up_required, nada muda', async () => {
    const dono = await session('dono');
    const version = await configVersionOf('VEH_PLATE_REUSED');
    const reply = await post(dono, '/risk/rules/VEH_PLATE_REUSED', { action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: version });
    assertRefused(reply, 'step_up_required');
    const row = (await get(dono, '/risk/rules')).body.data.find((r: { code: string }) => r.code === 'VEH_PLATE_REUSED');
    assert.equal(row.enabled, false, 'nada mudou');
  });

  // Sessões SEPARADAS (contas diferentes) em cada caso: a conferência de senha reaproveita o mesmo contador
  // progressivo do login (`reauthenticateAdmin`) — duas tentativas seguidas na MESMA conta, mesmo que a
  // primeira fosse só "senha errada de propósito", caem na espera de 1s e voltam `429 account_locked`.
  test('stepUp com senha errada: 403 password_invalid', async () => {
    const dono = await session('dono');
    const version = await configVersionOf('VEH_PLATE_REUSED');
    const base = { action: 'hold' as const, enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: version };
    const wrongPassword = await post(dono, '/risk/rules/VEH_PLATE_REUSED', { ...base, stepUp: { ...(await stepUp(dono)), password: 'senha-errada' } });
    assertRefused(wrongPassword, 'password_invalid');
  });

  test('stepUp com código TOTP errado: 401 invalid_second_factor', async () => {
    const dono = await session('dono');
    const version = await configVersionOf('VEH_PLATE_REUSED');
    const base = { action: 'hold' as const, enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: version };
    const good = await stepUp(dono);
    const wrongCode = good.code === '000000' ? '111111' : '000000';
    const wrongTotp = await post(dono, '/risk/rules/VEH_PLATE_REUSED', { ...base, stepUp: { password: PASSWORD, code: wrongCode } });
    assertRefused(wrongTotp, 'invalid_second_factor');
  });

  test('stepUp correto: liga a regra em hold, grava holdHours, audita risk_rule.updated', async () => {
    const dono = await session('dono');
    const version = await configVersionOf('VEH_PLATE_REUSED');
    const reply = await post(dono, '/risk/rules/VEH_PLATE_REUSED', {
      action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: version, stepUp: await stepUp(dono),
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.data.action, 'hold');
    assert.equal(reply.body.data.enabled, true);
    assert.equal(reply.body.data.holdHours, 2);

    const audited = await owner.query(
      `SELECT 1 FROM admin_audit_log WHERE admin_id = $1 AND action = 'risk_rule.updated' AND target_id = 'VEH_PLATE_REUSED'`,
      [dono.id],
    );
    assert.ok((audited.rowCount ?? 0) >= 1);
  });

  test('ajustar threshold de uma regra que JÁ está em hold não pede novo step-up (não é uma nova ativação)', async () => {
    const dono = await session('dono');
    const v1 = await configVersionOf('VEH_PLATE_REUSED');
    const activated = await post(dono, '/risk/rules/VEH_PLATE_REUSED', {
      action: 'hold', enabled: true, threshold: 3, windowHours: 1, holdHours: 2, expectedConfigVersion: v1, stepUp: await stepUp(dono),
    });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));

    const v2 = activated.body.data.configVersion;
    const adjusted = await post(dono, '/risk/rules/VEH_PLATE_REUSED', { threshold: 9, expectedConfigVersion: v2 });
    assert.equal(adjusted.status, 200, `já estava em hold: ajustar número não pede step-up de novo: ${JSON.stringify(adjusted.body)}`);
    assert.equal(adjusted.body.data.threshold, 9);
  });
});

describe('POST /risk/rules/:code — recusas do CHECK do banco', () => {
  // Este describe roda DEPOIS do anterior, que deixa `threshold`/`windowHours` preenchidos em
  // `PAIR_REPEATED_SHORT_TRIPS` — sem este reset, "ligar sem threshold/windowHours" nunca recusaria.
  test('ligar sem threshold/windowHours: 409 enabled_requires_config', async () => {
    await restoreRules();
    const dono = await session('dono');
    const version = await configVersionOf('PAIR_REPEATED_SHORT_TRIPS');
    const reply = await post(dono, '/risk/rules/PAIR_REPEATED_SHORT_TRIPS', { enabled: true, expectedConfigVersion: version });
    assertRefused(reply, 'enabled_requires_config');
  });

  test('action=hold sem holdHours: 409 hold_requires_duration', async () => {
    await restoreRules();
    const dono = await session('dono');
    const version = await configVersionOf('PAIR_REPEATED_SHORT_TRIPS');
    const reply = await post(dono, '/risk/rules/PAIR_REPEATED_SHORT_TRIPS', { action: 'hold', threshold: 5, windowHours: 1, expectedConfigVersion: version, stepUp: await stepUp(dono) });
    assertRefused(reply, 'hold_requires_duration');
  });
});
