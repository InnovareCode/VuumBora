/**
 * Regra de negócio do gateway de pagamento (CFG-F3, §3 de `docs/arquitetura-configuracao-painel.md`).
 * Mesmo molde de `admin-operations-settings-service.ts`: rota só traduz HTTP; aqui vive step-up,
 * auditoria (before/after sem segredo — nunca a credencial, só `SecretState`) e a tradução dos erros do
 * banco. Reusa `SettingsContext`/`StepUpFailure`/`SETTINGS_TEST_LIMIT_PER_HOUR` de lá — mesma
 * reautenticação, mesmo teto de teste por hora, sem duplicar o tipo.
 *
 * Corte de escopo desta fatia (pedido do Atlas): NADA aqui depende do gateway escolhido (DZ-01) nem das
 * regras de dinheiro (JU-01..05, DD-08, decisão 7) — comissão, split e cobrança real ficam para F4/F5/F6.
 */
import type { Pool } from 'pg';
import type { AdminUser } from '../domain/admin.js';
import type { CredentialsRemoveInput, ProviderPatchInput, RoutingPatchInput } from '../domain/admin-payment-settings.js';
import type { StepUpInput } from '../domain/step-up.js';
import { encryptSecret } from '../lib/secret-box.js';
import {
  decryptGatewayCredentials,
  gatewayCredentialsView,
  paymentSecretAad,
  providerForCharge,
  type GatewayCredentialsView,
} from '../payments/gateway-config.js';
import { getProviderDefinition, listProviderDefinitions } from '../payments/registry.js';
import { NO_PROVIDER, normalizeEnvironment, PaymentGatewayError, type PaymentEnvironment, type PaymentFamily } from '../payments/vocabulary.js';
import {
  findPaymentGatewayConfig,
  findPaymentSettings,
  listPaymentGatewayConfigs,
  updatePaymentSettings,
  upsertPaymentGatewayConfig,
  type PaymentGatewayConfigPatch,
  type PaymentGatewayConfigRow,
} from '../repositories/payment-gateway-repository.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import { SETTINGS_TEST_LIMIT_PER_HOUR, type SettingsContext, type StepUpFailure } from './admin-operations-settings-service.js';
import { verifyStepUp, type StepUpOutcome } from './admin-two-factor-service.js';

export { SETTINGS_TEST_LIMIT_PER_HOUR };
export type { SettingsContext, StepUpFailure };

function runStepUp(pool: Pool, admin: AdminUser, stepUp: StepUpInput, context: SettingsContext, purpose: string): Promise<StepUpOutcome> {
  if (!context.twoFactor) return Promise.resolve({ kind: 'two_factor_unavailable' });
  return verifyStepUp(pool, admin, stepUp, { ipAddress: context.ipAddress }, context.twoFactor, purpose);
}

/** Mesmo raciocínio de `parseExpectedVersion` em `admin-operations-settings-service.ts` — ver o comentário lá (achado do Órion, 03/12/2026). */
function parseExpectedVersion(raw: string | undefined): bigint | undefined {
  if (raw === undefined) return undefined;
  try {
    return BigInt(raw);
  } catch {
    throw new Error(`expectedConfigVersion malformado chegou ao serviço sem passar pelo schema: "${raw}"`);
  }
}

function emptyCredentialsView(): GatewayCredentialsView {
  return { accessToken: 'missing', webhookSecret: 'missing', publicKey: null };
}

export interface ProviderAdminView {
  readonly provider: string;
  readonly displayName: string;
  /** Existe adaptador no código (`payments/registry.ts`) — `false` é uma linha órfã (adaptador removido depois de configurado). */
  readonly registered: boolean;
  readonly serves: { readonly pix: boolean; readonly card: boolean };
  readonly environment: PaymentEnvironment;
  readonly credentials: { readonly production: GatewayCredentialsView; readonly sandbox: GatewayCredentialsView };
  readonly statementDescriptor: string | null;
  readonly effectiveStatementDescriptor: string;
  /**
   * Caminho relativo da rota pública de webhook (`POST /v1/payments/webhooks/:provider`, M6, fora do admin).
   * Corte de escopo: sem variável de origem pública no `env.ts` hoje — Lyra compõe com a origem conhecida da API.
   */
  readonly webhookUrl: string;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  readonly configVersion: string | null;
}

function providerAdminView(provider: string, row: PaymentGatewayConfigRow | null, encryptionKey: Buffer | null): ProviderAdminView {
  const definition = getProviderDefinition(provider);
  const environment = row ? normalizeEnvironment(row.environment) : 'SANDBOX';
  return {
    provider,
    displayName: definition?.displayName ?? provider,
    registered: definition !== undefined,
    serves: definition?.serves ?? { pix: false, card: false },
    environment,
    credentials: row
      ? { production: gatewayCredentialsView(row, 'PRODUCTION', encryptionKey), sandbox: gatewayCredentialsView(row, 'SANDBOX', encryptionKey) }
      : { production: emptyCredentialsView(), sandbox: emptyCredentialsView() },
    statementDescriptor: row?.statementDescriptor ?? null,
    effectiveStatementDescriptor: row?.statementDescriptor ?? 'VUUMBORA',
    webhookUrl: `/v1/payments/webhooks/${provider}`,
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedBy ?? null,
    configVersion: row?.configVersion ?? null,
  };
}

// =====================================================================================================================
// GET /settings/payment — visão agregada: roteamento, saúde de cobrança e cada provedor (dono, financeiro).
// =====================================================================================================================

export interface PaymentSettingsView {
  readonly routing: { readonly pix: string; readonly card: string; readonly configVersion: string };
  readonly runtime: { readonly productionInstance: boolean; readonly billingAvailable: boolean; readonly reasons: readonly string[] };
  readonly providers: readonly ProviderAdminView[];
}

export async function getPaymentSettingsForAdmin(pool: Pool, encryptionKey: Buffer | null, isProductionInstance: boolean): Promise<PaymentSettingsView> {
  const settings = await findPaymentSettings(pool);
  const rows = await listPaymentGatewayConfigs(pool);
  const rowByProvider = new Map(rows.map((row) => [row.provider, row]));

  const knownProviders = new Set([...listProviderDefinitions().map((d) => d.id), ...rows.map((r) => r.provider)]);
  const providers = [...knownProviders].sort().map((provider) => providerAdminView(provider, rowByProvider.get(provider) ?? null, encryptionKey));

  const reasons: string[] = [];
  let billingAvailable = false;
  for (const family of ['pix', 'card'] as const) {
    const outcome = await providerForCharge(pool, encryptionKey, family, isProductionInstance);
    if (outcome.kind === 'ok') billingAvailable = true;
    else reasons.push(`${family}:${outcome.reason}`);
  }

  return {
    routing: { pix: settings.pixProvider, card: settings.cardProvider, configVersion: settings.configVersion },
    runtime: { productionInstance: isProductionInstance, billingAvailable, reasons },
    providers,
  };
}

// =====================================================================================================================
// POST /settings/payment/providers/:provider — cadastra/atualiza credencial (sempre step-up).
// =====================================================================================================================

export type SaveProviderOutcome =
  | { readonly kind: 'ok'; readonly view: ProviderAdminView }
  | { readonly kind: 'provider_unknown' }
  | { readonly kind: 'empty_patch' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'encryption_unavailable' }
  /** FC6: instância que não é de produção pedindo `environment: 'PRODUCTION'` — nada é gravado. */
  | { readonly kind: 'production_not_allowed_here' };

export async function saveProviderForAdmin(
  pool: Pool,
  admin: AdminUser,
  provider: string,
  input: ProviderPatchInput,
  isProductionInstance: boolean,
  context: SettingsContext,
): Promise<SaveProviderOutcome> {
  // §3.2 / PG-50 (achado do Órion, 04/12/2026): o step-up vem ANTES de qualquer checagem de negócio — do
  // contrário, quem só tem cookie+CSRF (sem o segundo fator) usaria `provider_unknown` para sondar quais
  // provedores existem, e `production_not_allowed_here` para descobrir se esta instância é de produção,
  // sem nunca provar o segundo fator. Nenhuma informação sobre o provedor ou a instância escapa antes dele.
  const gate = await runStepUp(pool, admin, input.stepUp, context, 'payment_gateway.update');
  if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };

  if (!getProviderDefinition(provider)) return { kind: 'provider_unknown' };
  if (input.environment === 'PRODUCTION' && !isProductionInstance) return { kind: 'production_not_allowed_here' };

  const needsEncryption = input.credentials?.production?.accessToken !== undefined || input.credentials?.production?.webhookSecret !== undefined
    || input.credentials?.sandbox?.accessToken !== undefined || input.credentials?.sandbox?.webhookSecret !== undefined;
  if (needsEncryption && !context.encryptionKey) return { kind: 'encryption_unavailable' };

  const patch: PaymentGatewayConfigPatch = {
    ...(input.environment !== undefined ? { environment: input.environment } : {}),
    ...(input.statementDescriptor !== undefined ? { statementDescriptor: input.statementDescriptor } : {}),
    ...(input.credentials?.production?.accessToken !== undefined
      ? { prodAccessTokenEnc: encryptSecret(input.credentials.production.accessToken, context.encryptionKey!, paymentSecretAad(provider, 'PRODUCTION', 'access_token')) }
      : {}),
    ...(input.credentials?.production?.webhookSecret !== undefined
      ? { prodWebhookSecretEnc: encryptSecret(input.credentials.production.webhookSecret, context.encryptionKey!, paymentSecretAad(provider, 'PRODUCTION', 'webhook_secret')) }
      : {}),
    ...(input.credentials?.production?.publicKey !== undefined ? { prodPublicKey: input.credentials.production.publicKey } : {}),
    ...(input.credentials?.sandbox?.accessToken !== undefined
      ? { testAccessTokenEnc: encryptSecret(input.credentials.sandbox.accessToken, context.encryptionKey!, paymentSecretAad(provider, 'SANDBOX', 'access_token')) }
      : {}),
    ...(input.credentials?.sandbox?.webhookSecret !== undefined
      ? { testWebhookSecretEnc: encryptSecret(input.credentials.sandbox.webhookSecret, context.encryptionKey!, paymentSecretAad(provider, 'SANDBOX', 'webhook_secret')) }
      : {}),
    ...(input.credentials?.sandbox?.publicKey !== undefined ? { testPublicKey: input.credentials.sandbox.publicKey } : {}),
  };

  const before = await findPaymentGatewayConfig(pool, provider);
  const outcome = await upsertPaymentGatewayConfig(pool, provider, patch, admin.id, parseExpectedVersion(input.expectedConfigVersion));
  if (outcome.kind !== 'ok') return outcome;

  await insertAuditLog(pool, {
    adminId: admin.id,
    action: 'payment_gateway.updated',
    targetType: 'payment_gateway',
    targetId: provider,
    before: before ? providerAdminView(provider, before, context.encryptionKey) : null,
    after: providerAdminView(provider, outcome.row, context.encryptionKey),
    ipAddress: context.ipAddress,
  });
  return { kind: 'ok', view: providerAdminView(provider, outcome.row, context.encryptionKey) };
}

// =====================================================================================================================
// POST /settings/payment/providers/:provider/credentials/remove — `UPDATE ... SET x_enc = NULL` (sempre step-up).
// =====================================================================================================================

export type RemoveCredentialsOutcome =
  | { readonly kind: 'ok'; readonly view: ProviderAdminView }
  | { readonly kind: 'provider_unknown' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure };

const REMOVE_FIELD_COLUMNS: Readonly<Record<'accessToken' | 'webhookSecret' | 'publicKey', { readonly production: keyof PaymentGatewayConfigPatch; readonly sandbox: keyof PaymentGatewayConfigPatch }>> = {
  accessToken: { production: 'prodAccessTokenEnc', sandbox: 'testAccessTokenEnc' },
  webhookSecret: { production: 'prodWebhookSecretEnc', sandbox: 'testWebhookSecretEnc' },
  publicKey: { production: 'prodPublicKey', sandbox: 'testPublicKey' },
};

export async function removeProviderCredentials(
  pool: Pool,
  admin: AdminUser,
  provider: string,
  input: CredentialsRemoveInput,
  context: SettingsContext,
): Promise<RemoveCredentialsOutcome> {
  // Mesma ordem de `saveProviderForAdmin` (PG-50): step-up ANTES de `provider_unknown` — senão quem só tem
  // cookie+CSRF sondava quais provedores existem sem provar o segundo fator.
  const gate = await runStepUp(pool, admin, input.stepUp, context, 'payment_gateway.credential_remove');
  if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };

  if (!getProviderDefinition(provider)) return { kind: 'provider_unknown' };

  const before = await findPaymentGatewayConfig(pool, provider);
  if (!before) return { kind: 'not_found' };

  const slot = input.environment === 'PRODUCTION' ? 'production' : 'sandbox';
  const patch: PaymentGatewayConfigPatch = {};
  for (const field of input.fields) (patch as Record<string, unknown>)[REMOVE_FIELD_COLUMNS[field][slot]] = null;

  const outcome = await upsertPaymentGatewayConfig(pool, provider, patch, admin.id, parseExpectedVersion(input.expectedConfigVersion));
  if (outcome.kind === 'empty_patch') return { kind: 'ok', view: providerAdminView(provider, before, context.encryptionKey) };
  if (outcome.kind !== 'ok') return outcome;

  await insertAuditLog(pool, {
    adminId: admin.id,
    action: 'payment_gateway.credential_removed',
    targetType: 'payment_gateway',
    targetId: provider,
    before: providerAdminView(provider, before, context.encryptionKey),
    after: providerAdminView(provider, outcome.row, context.encryptionKey),
    ipAddress: context.ipAddress,
  });
  return { kind: 'ok', view: providerAdminView(provider, outcome.row, context.encryptionKey) };
}

// =====================================================================================================================
// POST /settings/payment/providers/:provider/test — `PaymentProvider#testConnection` contra a credencial JÁ
// SALVA (ambiente ATIVO da linha) — mesmo espírito de `testGeoConnection`/`testDocumentStorageConnection`.
// =====================================================================================================================

export type PaymentTestOutcome =
  | { readonly kind: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly kind: 'provider_unknown' }
  | { readonly kind: 'not_configured'; readonly missing: readonly string[] }
  | { readonly kind: 'encryption_unavailable' }
  | { readonly kind: 'ok'; readonly environment: PaymentEnvironment; readonly accountLabel: string | null }
  | { readonly kind: 'failed'; readonly reason: string };

async function reservePaymentTestAttempt(pool: Pool, provider: string, adminId: string, ipAddress: string | null): Promise<{ readonly reserved: true } | { readonly reserved: false; readonly retryAfterSeconds: number }> {
  const action = 'payment_gateway.test_requested';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`payment_gateway.test:${adminId}:${provider}`]);
    const recent = await client.query<{ created_at: Date }>(
      `SELECT created_at FROM admin_audit_log
       WHERE admin_id = $1 AND action = $2 AND target_id = $3 AND created_at > now() - interval '1 hour'
       ORDER BY created_at ASC`,
      [adminId, action, provider],
    );
    if (recent.rows.length >= SETTINGS_TEST_LIMIT_PER_HOUR) {
      await client.query('COMMIT');
      const oldest = recent.rows[0]!.created_at.getTime();
      return { reserved: false, retryAfterSeconds: Math.max(1, Math.ceil((oldest + 3_600_000 - Date.now()) / 1000)) };
    }
    await client.query(`INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, ip_address) VALUES ($1, $2, 'payment_gateway', $3, $4)`, [adminId, action, provider, ipAddress]);
    await client.query('COMMIT');
    return { reserved: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function recordPaymentTestResult(pool: Pool, provider: string, adminId: string, ipAddress: string | null, outcome: PaymentTestOutcome): Promise<void> {
  await insertAuditLog(pool, {
    adminId,
    action: 'payment_gateway.test_result',
    targetType: 'payment_gateway',
    targetId: provider,
    after: { result: outcome.kind, ...(outcome.kind === 'failed' ? { reason: outcome.reason } : {}) },
    ipAddress,
  });
}

export async function testProviderConnection(pool: Pool, admin: AdminUser, provider: string, context: SettingsContext): Promise<PaymentTestOutcome> {
  const definition = getProviderDefinition(provider);
  if (!definition) return { kind: 'provider_unknown' };

  const reservation = await reservePaymentTestAttempt(pool, provider, admin.id, context.ipAddress);
  if (!reservation.reserved) return { kind: 'rate_limited', retryAfterSeconds: reservation.retryAfterSeconds };

  const row = await findPaymentGatewayConfig(pool, provider);
  if (!row) {
    const outcome: PaymentTestOutcome = { kind: 'not_configured', missing: ['credentials'] };
    await recordPaymentTestResult(pool, provider, admin.id, context.ipAddress, outcome);
    return outcome;
  }

  const environment = normalizeEnvironment(row.environment);
  const decrypted = decryptGatewayCredentials(row, environment, context.encryptionKey);
  if (decrypted.kind === 'missing') {
    const outcome: PaymentTestOutcome = { kind: 'not_configured', missing: decrypted.missing };
    await recordPaymentTestResult(pool, provider, admin.id, context.ipAddress, outcome);
    return outcome;
  }
  if (decrypted.kind === 'encryption_unavailable') {
    const outcome: PaymentTestOutcome = { kind: 'encryption_unavailable' };
    await recordPaymentTestResult(pool, provider, admin.id, context.ipAddress, outcome);
    return outcome;
  }
  if (decrypted.kind === 'unreadable') {
    const outcome: PaymentTestOutcome = { kind: 'failed', reason: 'credential_unreadable' };
    await recordPaymentTestResult(pool, provider, admin.id, context.ipAddress, outcome);
    return outcome;
  }

  const instance = definition.create(environment, decrypted.credentials);
  let outcome: PaymentTestOutcome;
  try {
    const result = await instance.testConnection();
    outcome = { kind: 'ok', environment, accountLabel: result.accountLabel };
  } catch (err) {
    outcome = { kind: 'failed', reason: err instanceof PaymentGatewayError ? err.reason : 'unknown' };
  }
  await recordPaymentTestResult(pool, provider, admin.id, context.ipAddress, outcome);
  return outcome;
}

// =====================================================================================================================
// POST /settings/payment/routing — quem atende Pix e cartão (sempre step-up).
// =====================================================================================================================

export type SaveRoutingOutcome =
  | { readonly kind: 'ok'; readonly routing: { readonly pix: string; readonly card: string; readonly configVersion: string } }
  | { readonly kind: 'empty_patch' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'provider_not_ready'; readonly family: PaymentFamily; readonly provider: string; readonly missing: readonly string[] };

async function readinessMissing(pool: Pool, family: PaymentFamily, provider: string, encryptionKey: Buffer | null): Promise<readonly string[]> {
  const definition = getProviderDefinition(provider);
  if (!definition) return ['registered'];
  if (!definition.serves[family]) return [`serves.${family}`];
  const row = await findPaymentGatewayConfig(pool, provider);
  if (!row) return ['registration'];
  const environment = normalizeEnvironment(row.environment);
  const envLabel = environment === 'PRODUCTION' ? 'production' : 'sandbox';
  const decrypted = decryptGatewayCredentials(row, environment, encryptionKey);
  if (decrypted.kind === 'missing') return decrypted.missing.map((field) => `${envLabel}.${field}`);
  if (decrypted.kind === 'unreadable') return [`${envLabel}.unreadable`];
  if (decrypted.kind === 'encryption_unavailable') return [`${envLabel}.encryption_unavailable`];
  return [];
}

export async function saveRoutingForAdmin(pool: Pool, admin: AdminUser, input: RoutingPatchInput, context: SettingsContext): Promise<SaveRoutingOutcome> {
  const gate = await runStepUp(pool, admin, input.stepUp, context, 'payment_routing.update');
  if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };

  for (const [family, provider] of [['pix', input.pix], ['card', input.card]] as const) {
    if (provider === undefined || provider === NO_PROVIDER) continue;
    const missing = await readinessMissing(pool, family, provider, context.encryptionKey);
    if (missing.length > 0) return { kind: 'provider_not_ready', family, provider, missing };
  }

  const before = await findPaymentSettings(pool);
  const outcome = await updatePaymentSettings(
    pool,
    { ...(input.pix !== undefined ? { pixProvider: input.pix } : {}), ...(input.card !== undefined ? { cardProvider: input.card } : {}) },
    admin.id,
    parseExpectedVersion(input.expectedConfigVersion),
  );
  if (outcome.kind !== 'ok') return outcome;

  await insertAuditLog(pool, {
    adminId: admin.id,
    action: 'payment_routing.updated',
    targetType: 'payment_settings',
    targetId: '1',
    before: { pix: before.pixProvider, card: before.cardProvider },
    after: { pix: outcome.row.pixProvider, card: outcome.row.cardProvider },
    ipAddress: context.ipAddress,
  });
  return { kind: 'ok', routing: { pix: outcome.row.pixProvider, card: outcome.row.cardProvider, configVersion: outcome.row.configVersion } };
}
