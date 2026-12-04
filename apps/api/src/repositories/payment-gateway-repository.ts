/**
 * Acesso a dados do gateway de pagamento (`payment_gateway_configs` + `payment_settings`, migração 0041,
 * CFG-F3 de `docs/arquitetura-configuracao-painel.md` §2.3). Única camada que fala SQL com as duas tabelas.
 *
 * `payment_gateway_configs` é a ÚNICA das quatro configurações do painel que nasce de uma requisição da
 * API (o provedor é criado quando o dono o configura pela primeira vez) — por isso o UPSERT abaixo, ao
 * contrário do `UPDATE ... WHERE id = 1` das outras (`operations-settings-repository.ts`).
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export interface PaymentGatewayConfigRow {
  readonly provider: string;
  readonly environment: string;
  readonly prodAccessTokenEnc: string | null;
  readonly prodWebhookSecretEnc: string | null;
  readonly prodPublicKey: string | null;
  readonly testAccessTokenEnc: string | null;
  readonly testWebhookSecretEnc: string | null;
  readonly testPublicKey: string | null;
  readonly statementDescriptor: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  readonly configVersion: string;
}

const GATEWAY_COLUMNS = `provider, environment, prod_access_token_enc, prod_webhook_secret_enc, prod_public_key,
  test_access_token_enc, test_webhook_secret_enc, test_public_key, statement_descriptor,
  updated_at, updated_by, config_version`;

interface GatewaySqlRow {
  provider: string; environment: string; prod_access_token_enc: string | null; prod_webhook_secret_enc: string | null;
  prod_public_key: string | null; test_access_token_enc: string | null; test_webhook_secret_enc: string | null;
  test_public_key: string | null; statement_descriptor: string | null; updated_at: string; updated_by: string | null;
  config_version: string;
}

function mapGatewayRow(row: GatewaySqlRow): PaymentGatewayConfigRow {
  return {
    provider: row.provider, environment: row.environment, prodAccessTokenEnc: row.prod_access_token_enc,
    prodWebhookSecretEnc: row.prod_webhook_secret_enc, prodPublicKey: row.prod_public_key,
    testAccessTokenEnc: row.test_access_token_enc, testWebhookSecretEnc: row.test_webhook_secret_enc,
    testPublicKey: row.test_public_key, statementDescriptor: row.statement_descriptor,
    updatedAt: row.updated_at, updatedBy: row.updated_by, configVersion: row.config_version,
  };
}

export async function findPaymentGatewayConfig(db: Queryable, provider: string): Promise<PaymentGatewayConfigRow | null> {
  const result = await db.query<GatewaySqlRow>(`SELECT ${GATEWAY_COLUMNS} FROM payment_gateway_configs WHERE provider = $1`, [provider]);
  return result.rows[0] ? mapGatewayRow(result.rows[0]) : null;
}

export async function listPaymentGatewayConfigs(db: Queryable): Promise<readonly PaymentGatewayConfigRow[]> {
  const result = await db.query<GatewaySqlRow>(`SELECT ${GATEWAY_COLUMNS} FROM payment_gateway_configs ORDER BY provider`);
  return result.rows.map(mapGatewayRow);
}

/**
 * `undefined` = campo omitido (inalterado); `null` = apaga a credencial (SET x_enc = NULL, a rota de
 * remoção) — distinção que `Object.entries` preserva (uma chave com valor `null` ENTRA no patch; uma
 * chave ausente do objeto não entra).
 */
export interface PaymentGatewayConfigPatch {
  readonly environment?: string;
  readonly prodAccessTokenEnc?: string | null;
  readonly prodWebhookSecretEnc?: string | null;
  readonly prodPublicKey?: string | null;
  readonly testAccessTokenEnc?: string | null;
  readonly testWebhookSecretEnc?: string | null;
  readonly testPublicKey?: string | null;
  readonly statementDescriptor?: string | null;
}

const GATEWAY_PATCH_COLUMNS: Readonly<Record<keyof PaymentGatewayConfigPatch, string>> = {
  environment: 'environment', prodAccessTokenEnc: 'prod_access_token_enc', prodWebhookSecretEnc: 'prod_webhook_secret_enc',
  prodPublicKey: 'prod_public_key', testAccessTokenEnc: 'test_access_token_enc', testWebhookSecretEnc: 'test_webhook_secret_enc',
  testPublicKey: 'test_public_key', statementDescriptor: 'statement_descriptor',
};

export type UpsertGatewayOutcome =
  | { readonly kind: 'ok'; readonly row: PaymentGatewayConfigRow }
  | { readonly kind: 'empty_patch' }
  | { readonly kind: 'conflict' };

/**
 * Cria a linha do provedor na primeira chamada, atualiza nas seguintes — UMA consulta, com `INSERT ...
 * ON CONFLICT (provider) DO UPDATE`. A checagem de concorrência otimista entra como `WHERE` do próprio
 * `DO UPDATE`: se a versão esperada não bate, a cláusula falsifica e o `UPDATE` não acontece (nenhuma
 * linha em `RETURNING`) — exatamente o `rowCount === 0 ⇒ conflict` das outras configurações. Sem linha
 * existente (primeira criação), o `INSERT` acontece de qualquer forma — não há nada para conflitar ainda.
 */
export async function upsertPaymentGatewayConfig(
  db: Queryable,
  provider: string,
  patch: PaymentGatewayConfigPatch,
  adminId: string,
  expectedConfigVersion?: bigint,
): Promise<UpsertGatewayOutcome> {
  const entries = Object.entries(patch) as [keyof PaymentGatewayConfigPatch, unknown][];
  if (entries.length === 0) return { kind: 'empty_patch' };

  const columns = entries.map(([field]) => GATEWAY_PATCH_COLUMNS[field]);
  const values = entries.map(([, v]) => v);
  const insertCols = ['provider', 'updated_by', ...columns];
  const insertPlaceholders = insertCols.map((_, i) => `$${i + 1}`);
  const insertValues: unknown[] = [provider, adminId, ...values];

  const updateSet = [...columns.map((c) => `${c} = EXCLUDED.${c}`), 'updated_by = EXCLUDED.updated_by'].join(', ');
  let sql = `INSERT INTO payment_gateway_configs (${insertCols.join(', ')}) VALUES (${insertPlaceholders.join(', ')})
    ON CONFLICT (provider) DO UPDATE SET ${updateSet}`;
  if (expectedConfigVersion !== undefined) {
    sql += ` WHERE payment_gateway_configs.config_version = $${insertValues.length + 1}`;
    insertValues.push(expectedConfigVersion);
  }
  sql += ` RETURNING ${GATEWAY_COLUMNS}`;

  const result = await db.query<GatewaySqlRow>(sql, insertValues);
  if (result.rows.length === 0) return { kind: 'conflict' };
  return { kind: 'ok', row: mapGatewayRow(result.rows[0]!) };
}

// =====================================================================================================================
// Roteamento (payment_settings, singleton semeado pela migração — SELECT, UPDATE apenas).
// =====================================================================================================================

export interface PaymentSettingsRow {
  readonly pixProvider: string;
  readonly cardProvider: string;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  readonly configVersion: string;
}

interface PaymentSettingsSqlRow {
  pix_provider: string; card_provider: string; updated_at: string; updated_by: string | null; config_version: string;
}

function mapSettingsRow(row: PaymentSettingsSqlRow): PaymentSettingsRow {
  return { pixProvider: row.pix_provider, cardProvider: row.card_provider, updatedAt: row.updated_at, updatedBy: row.updated_by, configVersion: row.config_version };
}

export async function findPaymentSettings(db: Queryable): Promise<PaymentSettingsRow> {
  const result = await db.query<PaymentSettingsSqlRow>('SELECT pix_provider, card_provider, updated_at, updated_by, config_version FROM payment_settings WHERE id = 1');
  // Singleton semeado pela migração (0041): a linha SEMPRE existe.
  return mapSettingsRow(result.rows[0]!);
}

export interface PaymentSettingsPatch {
  readonly pixProvider?: string;
  readonly cardProvider?: string;
}

const SETTINGS_PATCH_COLUMNS: Readonly<Record<keyof PaymentSettingsPatch, string>> = { pixProvider: 'pix_provider', cardProvider: 'card_provider' };

export type UpdateSettingsOutcome =
  | { readonly kind: 'ok'; readonly row: PaymentSettingsRow }
  | { readonly kind: 'empty_patch' }
  | { readonly kind: 'conflict' };

export async function updatePaymentSettings(
  db: Queryable,
  patch: PaymentSettingsPatch,
  adminId: string,
  expectedConfigVersion?: bigint,
): Promise<UpdateSettingsOutcome> {
  const entries = Object.entries(patch) as [keyof PaymentSettingsPatch, unknown][];
  if (entries.length === 0) return { kind: 'empty_patch' };
  const setSql = entries.map(([field], i) => `${SETTINGS_PATCH_COLUMNS[field]} = $${i + 2}`).join(', ');
  const values: unknown[] = [adminId, ...entries.map(([, v]) => v)];
  let sql = `UPDATE payment_settings SET ${setSql}, updated_by = $1 WHERE id = 1`;
  if (expectedConfigVersion !== undefined) {
    sql += ` AND config_version = $${values.length + 1}`;
    values.push(expectedConfigVersion);
  }
  const result = await db.query(sql, values);
  if (result.rowCount === 0) return { kind: 'conflict' };
  return { kind: 'ok', row: await findPaymentSettings(db) };
}
