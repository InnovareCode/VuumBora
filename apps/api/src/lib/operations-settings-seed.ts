/**
 * Semente ÚNICA do ambiente nas tabelas de configuração do painel (geo_provider_settings/
 * document_storage_settings, migrações 0042/0043 — F2 de `docs/arquitetura-configuracao-painel.md`
 * §2.4). Roda no BOOT, de propósito idempotente via `seeded_from_env_at IS NULL` no próprio UPDATE:
 * só o PRIMEIRO boot depois da migração grava; depois disso quem manda é o painel — este módulo
 * nunca sobrescreve o que o dono já salvou.
 *
 * Nunca lança: falha aqui (banco fora, chave de cifra ausente) não derruba o resto do boot — só
 * nomes vão ao log (`onProblem`/`log.warn`), nunca valor de segredo.
 */
import type { Pool } from 'pg';
import type { GeoConfig } from './geo-config.js';
import type { DocumentStorageConfigResult } from './document-storage-config.js';
import { encryptSecret } from './secret-box.js';

export interface SeedLog {
  warn(obj: Record<string, unknown>): void;
  error(obj: Record<string, unknown>): void;
}

/** AAD por slot (`docs/arquitetura-configuracao-painel.md` §4.2): mesma receita do SMTP/2FA, domínio próprio. */
export const GEO_TOKEN_AAD = 'vb:geo:server_token';
export const STORAGE_SECRET_AAD = 'vb:storage:secret_access_key';

export interface MatrixSeedExtras {
  readonly matrixTimeoutMs: number;
  readonly matrixPerMinute: number;
}

/** Semeia `geo_provider_settings` a partir do `GeoConfig` já carregado do ambiente (`loadGeoConfig`). */
export async function seedGeoProviderSettingsFromEnvOnce(
  pool: Pool,
  config: GeoConfig,
  matrix: MatrixSeedExtras,
  encryptionKey: Buffer | null,
  log: SeedLog,
): Promise<void> {
  try {
    let tokenEnc: string | null = null;
    if (config.mapboxToken) {
      if (!encryptionKey) {
        log.warn({ event: 'geo_settings_seed_token_skipped', reason: 'encryption_key_missing' });
      } else {
        tokenEnc = encryptSecret(config.mapboxToken, encryptionKey, GEO_TOKEN_AAD);
      }
    }
    await pool.query(
      `UPDATE geo_provider_settings SET
         server_token_enc = $1, timeout_ms = $2, directions_profile = $3, cache_ttl_seconds = $4,
         daily_budget_geocoding = $5, daily_budget_searchbox = $6, daily_budget_reverse = $7, daily_budget_directions = $8,
         search_per_minute = $9, search_per_day = $10, reverse_per_minute = $11, reverse_per_day = $12,
         quotes_per_minute = $13, quotes_per_day = $14, quote_supply_probe_per_minute = $15,
         matrix_timeout_ms = $16, matrix_per_minute = $17, seeded_from_env_at = now()
       WHERE id = 1 AND seeded_from_env_at IS NULL`,
      [
        tokenEnc, config.mapboxTimeoutMs, config.directionsProfile, Math.round(config.searchCacheTtlMs / 1000),
        config.dailyBudget.geocoding, config.dailyBudget.searchbox, config.dailyBudget.reverse, config.dailyBudget.directions,
        config.searchPerMinute, config.searchPerDay, config.reversePerMinute, config.reversePerDay,
        config.quotesPerMinute, config.quotesPerDay, config.quoteSupplyProbePerMinute,
        matrix.matrixTimeoutMs, matrix.matrixPerMinute,
      ],
    );
  } catch (err) {
    log.error({ event: 'geo_settings_seed_failed', message: err instanceof Error ? err.message : String(err) });
  }
}

/** Semeia `document_storage_settings` SÓ quando o driver é `s3` — `local` (desenvolvimento) nunca entra na tabela. */
export async function seedDocumentStorageSettingsFromEnvOnce(
  pool: Pool,
  loaded: DocumentStorageConfigResult,
  encryptionKey: Buffer | null,
  log: SeedLog,
): Promise<void> {
  if (!loaded.ok || loaded.config.kind !== 's3') return;
  const { s3 } = loaded.config;
  try {
    let secretEnc: string | null = null;
    if (!encryptionKey) {
      log.warn({ event: 'document_storage_seed_secret_skipped', reason: 'encryption_key_missing' });
    } else {
      secretEnc = encryptSecret(s3.secretAccessKey, encryptionKey, STORAGE_SECRET_AAD);
    }
    await pool.query(
      `UPDATE document_storage_settings SET
         endpoint = $1, region = $2, bucket = $3, access_key_id = $4, secret_access_key_enc = $5,
         force_path_style = $6, seeded_from_env_at = now()
       WHERE id = 1 AND seeded_from_env_at IS NULL`,
      [s3.endpoint ?? null, s3.region, s3.bucket, s3.accessKeyId, secretEnc, s3.forcePathStyle],
    );
  } catch (err) {
    log.error({ event: 'document_storage_seed_failed', message: err instanceof Error ? err.message : String(err) });
  }
}
