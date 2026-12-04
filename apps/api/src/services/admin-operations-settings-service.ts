/**
 * Regra de negócio das quatro configurações do painel (despacho, categorias, geografia, armazenamento
 * de documentos — F1/F2 de `docs/arquitetura-configuracao-painel.md`). Rota só traduz HTTP; aqui vive
 * step-up, auditoria (before/after sem segredo) e a tradução dos erros do banco.
 *
 * F3 (03/12/2026, pendências declaradas na rodada anterior): visão agregada (`getAggregatedSettingsForAdmin`)
 * e teste de conexão real do Mapbox/armazenamento (`testGeoConnection`/`testDocumentStorageConnection`).
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import type { AdminRole, AdminUser } from '../domain/admin.js';
import type {
  CategoryPatchInput,
  DispatchSettingsPatchInput,
  DocumentStorageSettingsPatchInput,
  GeoSettingsPatchInput,
  SecretState,
} from '../domain/admin-operations-settings.js';
import type { StepUpInput } from '../domain/step-up.js';
import type { TwoFactorConfig } from '../domain/two-factor.js';
import { DEFAULT_PROXIMITY } from '../domain/geo-search.js';
import {
  findDispatchSettingsForAdmin,
  updateDispatchSettingsForAdmin,
  type DispatchSettingsAdminRow,
} from '../dispatch/repository.js';
import type { DispatchSettingsRow } from '../dispatch/types.js';
import { createS3DocumentStorage } from '../lib/document-storage-s3.js';
import { DOCUMENT_STORAGE_PREFIX } from '../lib/document-storage.js';
import type { DirectionsProfile } from '../lib/geo-config.js';
import { createMapboxProvider, GeoProviderError } from '../lib/mapbox.js';
import { decryptSecret } from '../lib/secret-box.js';
import { GEO_TOKEN_AAD, STORAGE_SECRET_AAD } from '../lib/operations-settings-seed.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import { GEO_CITY_CODE } from './geo-service.js';
import {
  findRideCategoryForAdmin,
  listRideCategoriesForAdmin,
  updateRideCategoryForAdmin,
  type RideCategoryAdminRow,
} from '../repositories/ride-categories-admin-repository.js';
import {
  findDocumentStorageSettings,
  findGeoProviderSettings,
  updateDocumentStorageSettings,
  updateGeoProviderSettings,
  type DocumentStorageSettingsRow,
  type GeoProviderSettingsRow,
} from '../repositories/operations-settings-repository.js';
import { encryptSecret } from '../lib/secret-box.js';
import { verifyStepUp, type StepUpOutcome } from './admin-two-factor-service.js';

export type StepUpFailure = Exclude<StepUpOutcome, { kind: 'ok' }>;

export interface SettingsContext {
  readonly ipAddress: string | null;
  readonly encryptionKey: Buffer | null;
  readonly twoFactor?: TwoFactorConfig;
  readonly log?: Pick<FastifyBaseLogger, 'warn'>;
}

function runStepUp(pool: Pool, admin: AdminUser, stepUp: StepUpInput, context: SettingsContext, purpose: string): Promise<StepUpOutcome> {
  if (!context.twoFactor) return Promise.resolve({ kind: 'two_factor_unavailable' });
  return verifyStepUp(pool, admin, stepUp, { ipAddress: context.ipAddress }, context.twoFactor, purpose);
}

function secretState(ciphertext: string | null, key: Buffer | null, aad: string): SecretState {
  if (ciphertext === null) return 'missing';
  if (!key) return 'unreadable';
  try {
    decryptSecret(ciphertext, key, aad);
    return 'set';
  } catch {
    return 'unreadable';
  }
}

/**
 * `expectedConfigVersion` já chegou aqui validado pelo schema (`z.string().regex(/^[0-9]+$/)` em
 * `domain/admin-operations-settings.ts`) — a conversão abaixo nunca deveria falhar. Antes, o `catch`
 * devolvia `undefined` para qualquer forma inválida, e todo caminho de update trata `undefined` como
 * "sem versão esperada" — ou seja, um valor malformado GRAVAVA SEM checar conflito nenhum, nas 4 rotas
 * (achado do Órion, 03/12/2026: o comentário antigo aqui afirmava que a rota já validava por regex, o
 * que era falso — o schema só tinha `min(1).max(40)`). Agora lança em vez de cair silenciosamente para
 * "sem proteção": se isto disparar, é porque alguém chamou o serviço pulando o schema (bug a corrigir
 * ali, não aqui).
 */
function parseExpectedVersion(raw: string | undefined): bigint | undefined {
  if (raw === undefined) return undefined;
  try {
    return BigInt(raw);
  } catch {
    throw new Error(`expectedConfigVersion malformado chegou ao serviço sem passar pelo schema: "${raw}"`);
  }
}

// =====================================================================================================================
// Despacho (dispatch_settings, 0039)
// =====================================================================================================================

export type GetDispatchSettingsOutcome = { readonly kind: 'ok'; readonly row: DispatchSettingsAdminRow } | { readonly kind: 'not_found' };

export async function getDispatchSettingsForAdmin(pool: Pool, cityCode: string): Promise<GetDispatchSettingsOutcome> {
  const row = await findDispatchSettingsForAdmin(pool, cityCode);
  return row ? { kind: 'ok', row } : { kind: 'not_found' };
}

export type SaveDispatchSettingsOutcome =
  | { readonly kind: 'ok'; readonly row: DispatchSettingsAdminRow }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'empty_patch' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'rejected'; readonly constraint: string | null };

export async function saveDispatchSettingsForAdmin(
  pool: Pool,
  admin: AdminUser,
  cityCode: string,
  input: DispatchSettingsPatchInput,
  context: SettingsContext,
): Promise<SaveDispatchSettingsOutcome> {
  const patch: Partial<DispatchSettingsRow> = {
    ...(input.offerTtlSeconds !== undefined ? { offerTtlSeconds: input.offerTtlSeconds } : {}),
    ...(input.searchTimeoutSeconds !== undefined ? { searchTimeoutSeconds: input.searchTimeoutSeconds } : {}),
    ...(input.initialRadiusKm !== undefined ? { initialRadiusKm: input.initialRadiusKm } : {}),
    ...(input.maxRadiusKm !== undefined ? { maxRadiusKm: input.maxRadiusKm } : {}),
    ...(input.supplyRadiusKm !== undefined ? { supplyRadiusKm: input.supplyRadiusKm } : {}),
    ...(input.supplyHighMinDrivers !== undefined ? { supplyHighMinDrivers: input.supplyHighMinDrivers } : {}),
    ...(input.supplyEtaRangeWidthS !== undefined ? { supplyEtaRangeWidthS: input.supplyEtaRangeWidthS } : {}),
    ...(input.favoriteMaxEtaS !== undefined ? { favoriteMaxEtaS: input.favoriteMaxEtaS } : {}),
    ...(input.favoriteMaxMultiple !== undefined ? { favoriteMaxMultiple: input.favoriteMaxMultiple } : {}),
    ...(input.missedOffersThreshold !== undefined ? { missedOffersThreshold: input.missedOffersThreshold } : {}),
    ...(input.candidateLimit !== undefined ? { candidateLimit: input.candidateLimit } : {}),
    ...(input.quoteTtlSeconds !== undefined ? { quoteTtlSeconds: input.quoteTtlSeconds } : {}),
  };
  const before = await findDispatchSettingsForAdmin(pool, cityCode);
  const outcome = await updateDispatchSettingsForAdmin(pool, cityCode, patch, admin.id, parseExpectedVersion(input.expectedConfigVersion));
  if (outcome.kind !== 'ok') return outcome;
  await insertAuditLog(pool, {
    adminId: admin.id,
    action: 'dispatch_settings.updated',
    targetType: 'dispatch_settings',
    targetId: cityCode,
    before,
    after: outcome.row,
    ipAddress: context.ipAddress,
  });
  return outcome;
}

// =====================================================================================================================
// Categorias (ride_categories, 0040) — D-08/D-09 é o gatilho `ride_categories_guard`, não a rota.
// =====================================================================================================================

export async function listCategoriesForAdmin(pool: Pool): Promise<readonly RideCategoryAdminRow[]> {
  return listRideCategoriesForAdmin(pool);
}

export type SaveCategoryOutcome =
  | { readonly kind: 'ok'; readonly row: RideCategoryAdminRow }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'empty_patch' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  /** Gatilho recusou: `legal_clearance_pending` (23514), `legal_cleared_by_not_owner` ou `legal_clearance_already_granted` (42501, ambos definitivos). */
  | { readonly kind: 'rejected'; readonly reason: 'legal_clearance_pending' | 'fare_missing' | 'legal_cleared_by_not_owner' | 'legal_clearance_immutable' | 'other'; readonly constraint: string | null };

/** `ride_categories_guard` (migração 0040) usa os MESMOS nomes de constraint para as duas camadas — ver o comentário lá. */
function classifyCategoryRejection(sqlState: string, constraint: string | null): SaveCategoryOutcome & { kind: 'rejected' } {
  if (constraint === 'ride_categories_legal_clearance_cleared') return { kind: 'rejected', reason: 'legal_clearance_pending', constraint };
  if (constraint === 'ride_categories_enabled_has_fare') return { kind: 'rejected', reason: 'fare_missing', constraint };
  if (constraint === 'ride_categories_legal_cleared_by_role') return { kind: 'rejected', reason: 'legal_cleared_by_not_owner', constraint };
  if (sqlState === '42501') return { kind: 'rejected', reason: 'legal_clearance_immutable', constraint };
  return { kind: 'rejected', reason: 'other', constraint };
}

export async function saveCategoryForAdmin(
  pool: Pool,
  admin: AdminUser,
  slug: string,
  input: CategoryPatchInput,
  context: SettingsContext,
): Promise<SaveCategoryOutcome> {
  const current = await findRideCategoryForAdmin(pool, slug);
  if (!current) return { kind: 'not_found' };

  // Step-up ANTES de qualquer escrita (a mesma ordem do SMTP): sem ele, nada acontece.
  const needsStepUp = input.isEnabled === true || input.grantLegalClearance === true;
  if (needsStepUp) {
    // A validação de domínio (`categoryPatchSchema.superRefine`) já garante que `stepUp` vem preenchido aqui.
    const gate = await runStepUp(pool, admin, input.stepUp!, context, 'ride_category.update');
    if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };
  }

  const patch: { name?: string; description?: string; sortOrder?: number; isEnabled?: boolean; legalClearedBy?: string } = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;
  if (input.isEnabled !== undefined) patch.isEnabled = input.isEnabled;
  // Nunca do corpo (Atlas, 03/12/2026): `legal_cleared_by` é SEMPRE o admin autenticado desta sessão.
  if (input.grantLegalClearance) patch.legalClearedBy = admin.id;

  const outcome = await updateRideCategoryForAdmin(pool, slug, patch, parseExpectedVersion(input.expectedConfigVersion));
  if (outcome.kind === 'rejected') return classifyCategoryRejection(outcome.sqlState, outcome.constraint);
  if (outcome.kind !== 'ok') return outcome;

  await insertAuditLog(pool, {
    adminId: admin.id,
    action: input.isEnabled === true ? 'ride_category.enabled' : input.isEnabled === false ? 'ride_category.disabled' : 'ride_category.updated',
    targetType: 'ride_category',
    targetId: slug,
    before: current,
    after: outcome.row,
    ipAddress: context.ipAddress,
  });
  return outcome;
}

// =====================================================================================================================
// Geografia/Mapbox (geo_provider_settings, 0042)
// =====================================================================================================================

export interface GeoSettingsView {
  readonly serverToken: SecretState;
  readonly timeoutMs: number;
  readonly directionsProfile: string;
  readonly cacheTtlSeconds: number;
  readonly dailyBudget: { readonly geocoding: number; readonly searchbox: number; readonly reverse: number; readonly directions: number };
  readonly searchPerMinute: number;
  readonly searchPerDay: number;
  readonly reversePerMinute: number;
  readonly reversePerDay: number;
  readonly quotesPerMinute: number;
  readonly quotesPerDay: number;
  readonly quoteSupplyProbePerMinute: number;
  readonly matrixTimeoutMs: number;
  readonly matrixPerMinute: number;
  readonly seededFromEnvAt: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  readonly configVersion: string;
}

function geoView(row: GeoProviderSettingsRow, encryptionKey: Buffer | null): GeoSettingsView {
  return {
    serverToken: secretState(row.serverTokenEnc, encryptionKey, GEO_TOKEN_AAD),
    timeoutMs: row.timeoutMs,
    directionsProfile: row.directionsProfile,
    cacheTtlSeconds: row.cacheTtlSeconds,
    dailyBudget: { geocoding: row.dailyBudgetGeocoding, searchbox: row.dailyBudgetSearchbox, reverse: row.dailyBudgetReverse, directions: row.dailyBudgetDirections },
    searchPerMinute: row.searchPerMinute, searchPerDay: row.searchPerDay,
    reversePerMinute: row.reversePerMinute, reversePerDay: row.reversePerDay,
    quotesPerMinute: row.quotesPerMinute, quotesPerDay: row.quotesPerDay,
    quoteSupplyProbePerMinute: row.quoteSupplyProbePerMinute,
    matrixTimeoutMs: row.matrixTimeoutMs, matrixPerMinute: row.matrixPerMinute,
    seededFromEnvAt: row.seededFromEnvAt, updatedAt: row.updatedAt, updatedBy: row.updatedBy, configVersion: row.configVersion,
  };
}

export async function getGeoSettingsForAdmin(pool: Pool, encryptionKey: Buffer | null): Promise<GeoSettingsView> {
  return geoView(await findGeoProviderSettings(pool), encryptionKey);
}

export type SaveGeoSettingsOutcome =
  | { readonly kind: 'ok'; readonly view: GeoSettingsView }
  | { readonly kind: 'empty_patch' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'encryption_unavailable' }
  /** `cacheTtlSeconds > 0`: travado até a decisão de licença com a Mapbox (CP3, §7 do documento) — nunca aceito, com ou sem step-up. */
  | { readonly kind: 'cache_locked' };

export async function saveGeoSettingsForAdmin(
  pool: Pool,
  admin: AdminUser,
  input: GeoSettingsPatchInput,
  context: SettingsContext,
): Promise<SaveGeoSettingsOutcome> {
  if (input.cacheTtlSeconds !== undefined && input.cacheTtlSeconds > 0) return { kind: 'cache_locked' };
  const { expectedConfigVersion: _ignoredGeo, stepUp: _stepUpGeo, ...geoFields } = input;
  if (Object.keys(geoFields).length === 0) return { kind: 'empty_patch' };

  const needsStepUp = input.serverToken !== undefined || (input.cacheTtlSeconds !== undefined && input.cacheTtlSeconds > 0);
  if (needsStepUp) {
    const gate = await runStepUp(pool, admin, input.stepUp!, context, 'geo_settings.update');
    if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };
  }

  let serverTokenEnc: string | undefined;
  if (input.serverToken !== undefined) {
    if (!context.encryptionKey) return { kind: 'encryption_unavailable' };
    serverTokenEnc = encryptSecret(input.serverToken, context.encryptionKey, GEO_TOKEN_AAD);
  }

  const before = await findGeoProviderSettings(pool);
  const outcome = await updateGeoProviderSettings(
    pool,
    {
      ...(serverTokenEnc !== undefined ? { serverTokenEnc } : {}),
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
      ...(input.directionsProfile !== undefined ? { directionsProfile: input.directionsProfile } : {}),
      ...(input.cacheTtlSeconds !== undefined ? { cacheTtlSeconds: input.cacheTtlSeconds } : {}),
      ...(input.dailyBudgetGeocoding !== undefined ? { dailyBudgetGeocoding: input.dailyBudgetGeocoding } : {}),
      ...(input.dailyBudgetSearchbox !== undefined ? { dailyBudgetSearchbox: input.dailyBudgetSearchbox } : {}),
      ...(input.dailyBudgetReverse !== undefined ? { dailyBudgetReverse: input.dailyBudgetReverse } : {}),
      ...(input.dailyBudgetDirections !== undefined ? { dailyBudgetDirections: input.dailyBudgetDirections } : {}),
      ...(input.searchPerMinute !== undefined ? { searchPerMinute: input.searchPerMinute } : {}),
      ...(input.searchPerDay !== undefined ? { searchPerDay: input.searchPerDay } : {}),
      ...(input.reversePerMinute !== undefined ? { reversePerMinute: input.reversePerMinute } : {}),
      ...(input.reversePerDay !== undefined ? { reversePerDay: input.reversePerDay } : {}),
      ...(input.quotesPerMinute !== undefined ? { quotesPerMinute: input.quotesPerMinute } : {}),
      ...(input.quotesPerDay !== undefined ? { quotesPerDay: input.quotesPerDay } : {}),
      ...(input.quoteSupplyProbePerMinute !== undefined ? { quoteSupplyProbePerMinute: input.quoteSupplyProbePerMinute } : {}),
      ...(input.matrixTimeoutMs !== undefined ? { matrixTimeoutMs: input.matrixTimeoutMs } : {}),
      ...(input.matrixPerMinute !== undefined ? { matrixPerMinute: input.matrixPerMinute } : {}),
    },
    admin.id,
    parseExpectedVersion(input.expectedConfigVersion),
  );
  if (outcome.kind !== 'ok') return outcome;

  await insertAuditLog(pool, {
    adminId: admin.id,
    action: 'geo_settings.updated',
    targetType: 'geo_settings',
    targetId: '1',
    before: geoView(before, context.encryptionKey),
    after: geoView(outcome.row, context.encryptionKey),
    ipAddress: context.ipAddress,
  });
  return { kind: 'ok', view: geoView(outcome.row, context.encryptionKey) };
}

// =====================================================================================================================
// Armazenamento de documentos S3/Magalu (document_storage_settings, 0043)
// =====================================================================================================================

export interface DocumentStorageSettingsView {
  readonly endpoint: string | null;
  readonly region: string | null;
  readonly bucket: string | null;
  readonly accessKeyId: string | null;
  readonly secretAccessKey: SecretState;
  readonly forcePathStyle: boolean;
  readonly seededFromEnvAt: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
  readonly configVersion: string;
}

function storageView(row: DocumentStorageSettingsRow, encryptionKey: Buffer | null): DocumentStorageSettingsView {
  return {
    endpoint: row.endpoint, region: row.region, bucket: row.bucket, accessKeyId: row.accessKeyId,
    secretAccessKey: secretState(row.secretAccessKeyEnc, encryptionKey, STORAGE_SECRET_AAD),
    forcePathStyle: row.forcePathStyle, seededFromEnvAt: row.seededFromEnvAt,
    updatedAt: row.updatedAt, updatedBy: row.updatedBy, configVersion: row.configVersion,
  };
}

export async function getDocumentStorageSettingsForAdmin(pool: Pool, encryptionKey: Buffer | null): Promise<DocumentStorageSettingsView> {
  return storageView(await findDocumentStorageSettings(pool), encryptionKey);
}

export type SaveDocumentStorageSettingsOutcome =
  | { readonly kind: 'ok'; readonly view: DocumentStorageSettingsView }
  | { readonly kind: 'empty_patch' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'encryption_unavailable' };

export async function saveDocumentStorageSettingsForAdmin(
  pool: Pool,
  admin: AdminUser,
  input: DocumentStorageSettingsPatchInput,
  context: SettingsContext,
): Promise<SaveDocumentStorageSettingsOutcome> {
  const { expectedConfigVersion: _ignoredStorage, stepUp: _stepUpStorage, ...storageFields } = input;
  if (Object.keys(storageFields).length === 0) return { kind: 'empty_patch' };

  // Toda escrita desta configuração exige step-up (ela guarda a credencial do bucket) — `superRefine` do
  // schema já garante `stepUp` preenchido quando há ao menos um campo de configuração no corpo.
  const gate = await runStepUp(pool, admin, input.stepUp!, context, 'document_storage_settings.update');
  if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };

  let secretAccessKeyEnc: string | undefined;
  if (input.secretAccessKey !== undefined) {
    if (!context.encryptionKey) return { kind: 'encryption_unavailable' };
    secretAccessKeyEnc = encryptSecret(input.secretAccessKey, context.encryptionKey, STORAGE_SECRET_AAD);
  }

  const before = await findDocumentStorageSettings(pool);
  const outcome = await updateDocumentStorageSettings(
    pool,
    {
      ...(input.endpoint !== undefined ? { endpoint: input.endpoint } : {}),
      ...(input.region !== undefined ? { region: input.region } : {}),
      ...(input.bucket !== undefined ? { bucket: input.bucket } : {}),
      ...(input.accessKeyId !== undefined ? { accessKeyId: input.accessKeyId } : {}),
      ...(secretAccessKeyEnc !== undefined ? { secretAccessKeyEnc } : {}),
      ...(input.forcePathStyle !== undefined ? { forcePathStyle: input.forcePathStyle } : {}),
    },
    admin.id,
    parseExpectedVersion(input.expectedConfigVersion),
  );
  if (outcome.kind !== 'ok') return outcome;

  await insertAuditLog(pool, {
    adminId: admin.id,
    action: 'document_storage_settings.updated',
    targetType: 'document_storage_settings',
    targetId: '1',
    before: storageView(before, context.encryptionKey),
    after: storageView(outcome.row, context.encryptionKey),
    ipAddress: context.ipAddress,
  });
  return { kind: 'ok', view: storageView(outcome.row, context.encryptionKey) };
}

// =====================================================================================================================
// Visão agregada (GET /v1/admin/settings) — F3, 03/12/2026: a tela de integrações lê tudo numa chamada só.
// =====================================================================================================================

export interface AggregatedSettingsView {
  /** Só `dono`/`operacao`. Hoje só existe a cidade de operação (`GEO_CITY_CODE`); mais de uma cidade é fatia futura. */
  readonly dispatch?: DispatchSettingsAdminRow;
  readonly categories?: readonly RideCategoryAdminRow[];
  /** Só `dono` — mesma trava das rotas individuais (§3.2 do documento). */
  readonly geo?: GeoSettingsView;
  readonly documentStorage?: DocumentStorageSettingsView;
}

/**
 * Mesma regra de papel de CADA seção individual (nunca mais permissiva que a soma das rotas que ela substitui):
 * despacho/categorias para `dono`+`operacao`; geografia/armazenamento só `dono`. Um papel sem acesso a uma seção
 * não recebe a CHAVE no corpo (não `null`) — é o que deixa o painel decidir "não mostrar" em vez de "mostrar vazio".
 */
export async function getAggregatedSettingsForAdmin(pool: Pool, role: AdminRole, encryptionKey: Buffer | null): Promise<AggregatedSettingsView> {
  const canSeeOperations = role === 'dono' || role === 'operacao';
  const canSeeOwnerOnly = role === 'dono';

  const [dispatchOutcome, categories] = canSeeOperations
    ? await Promise.all([getDispatchSettingsForAdmin(pool, GEO_CITY_CODE), listCategoriesForAdmin(pool)])
    : [undefined, undefined];
  const [geo, documentStorage] = canSeeOwnerOnly
    ? await Promise.all([getGeoSettingsForAdmin(pool, encryptionKey), getDocumentStorageSettingsForAdmin(pool, encryptionKey)])
    : [undefined, undefined];

  return {
    ...(dispatchOutcome?.kind === 'ok' ? { dispatch: dispatchOutcome.row } : {}),
    ...(categories ? { categories } : {}),
    ...(geo ? { geo } : {}),
    ...(documentStorage ? { documentStorage } : {}),
  };
}

// =====================================================================================================================
// Teste de conexão (POST /settings/geo/test, /settings/document-storage/test) — F3, 03/12/2026.
//
// Prova a conexão de VERDADE com a configuração JÁ SALVA (nunca um valor rascunho do corpo — mesmo padrão do
// `/settings/email/test`, que também testa o que está gravado): decifra o segredo salvo e faz UMA chamada real,
// barata e de curta duração. O QUE ISTO PROVA: o token do Mapbox é aceito por uma chamada de geocodificação
// reversa real, ou a credencial do bucket alcança um `HeadObject` real. O QUE ISTO NÃO PROVA: que a busca, o
// pino, a cotação ou o envio de documento inteiros funcionam (eles passam por mais regra, cota e orçamento
// diário) nem que o restante do orçamento/limite configurado é suficiente para o tráfego real — só que a
// CONEXÃO em si (rede + credencial) está de pé neste instante.
// =====================================================================================================================

export const SETTINGS_TEST_LIMIT_PER_HOUR = 10;

export type TestConnectionOutcome =
  | { readonly kind: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly kind: 'not_configured'; readonly missing: readonly string[] }
  | { readonly kind: 'encryption_unavailable' }
  | { readonly kind: 'ok' }
  | { readonly kind: 'failed'; readonly reason: string; readonly status?: number };

/**
 * Reserva uma tentativa de teste na janela de 1 hora — MESMA receita do `/settings/email/test`
 * (`admin-email-settings-service.ts#reserveTestAttempt`): `pg_advisory_xact_lock` por admin+escopo sobre o
 * `admin_audit_log` (já append-only), para duas requisições simultâneas não passarem do limite juntas.
 */
async function reserveSettingsTestAttempt(
  pool: Pool,
  scope: 'geo_settings' | 'document_storage_settings',
  adminId: string,
  ipAddress: string | null,
): Promise<{ readonly reserved: true } | { readonly reserved: false; readonly retryAfterSeconds: number }> {
  const action = `${scope}.test_requested`;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${scope}.test:${adminId}`]);
    const recent = await client.query<{ created_at: Date }>(
      `SELECT created_at FROM admin_audit_log
       WHERE admin_id = $1 AND action = $2 AND created_at > now() - interval '1 hour'
       ORDER BY created_at ASC`,
      [adminId, action],
    );
    if (recent.rows.length >= SETTINGS_TEST_LIMIT_PER_HOUR) {
      await client.query('COMMIT');
      const oldest = recent.rows[0]!.created_at.getTime();
      return { reserved: false, retryAfterSeconds: Math.max(1, Math.ceil((oldest + 3_600_000 - Date.now()) / 1000)) };
    }
    await client.query(`INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, ip_address) VALUES ($1, $2, $3, '1', $4)`, [
      adminId,
      action,
      scope,
      ipAddress,
    ]);
    await client.query('COMMIT');
    return { reserved: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function recordTestResult(pool: Pool, scope: 'geo_settings' | 'document_storage_settings', adminId: string, ipAddress: string | null, outcome: TestConnectionOutcome): Promise<void> {
  await insertAuditLog(pool, {
    adminId,
    action: `${scope}.test_result`,
    targetType: scope,
    targetId: '1',
    // Nunca o segredo: só o resultado e, se falhou, o MOTIVO e o status HTTP (sem corpo de resposta, sem URL).
    after: { result: outcome.kind, ...(outcome.kind === 'failed' ? { reason: outcome.reason, status: outcome.status ?? null } : {}) },
    ipAddress,
  });
}

function normalizeDirectionsProfile(value: string): DirectionsProfile {
  return value === 'driving' ? 'driving' : 'driving-traffic';
}

/** `GeoProviderError` → motivo seguro para o dono (nunca a URL, nunca o token). */
function classifyGeoTestFailure(err: unknown): TestConnectionOutcome & { kind: 'failed' } {
  if (err instanceof GeoProviderError) {
    if (err.reason === 'http_status' && (err.status === 401 || err.status === 403)) return { kind: 'failed', reason: 'invalid_token', ...(err.status !== undefined ? { status: err.status } : {}) };
    if (err.reason === 'http_status') return { kind: 'failed', reason: 'http_status', ...(err.status !== undefined ? { status: err.status } : {}) };
    if (err.reason === 'timeout') return { kind: 'failed', reason: 'timeout' };
    if (err.reason === 'network') return { kind: 'failed', reason: 'network' };
  }
  return { kind: 'failed', reason: 'bad_response' };
}

/**
 * Testa o Mapbox com a chamada REAL mais barata disponível (`GeoProvider.reverse` no centro de Natal,
 * `domain/geo-search.ts#DEFAULT_PROXIMITY`) — não passa pelo orçamento diário (`lib/geo-budget.ts`, que é da
 * ROTA pública) nem conta no limite por conta: é uma chamada do PAINEL, com o teto próprio desta função.
 */
export async function testGeoConnection(
  pool: Pool,
  admin: AdminUser,
  context: SettingsContext & { readonly fetch?: typeof fetch },
): Promise<TestConnectionOutcome> {
  const reservation = await reserveSettingsTestAttempt(pool, 'geo_settings', admin.id, context.ipAddress);
  if (!reservation.reserved) return { kind: 'rate_limited', retryAfterSeconds: reservation.retryAfterSeconds };

  const row = await findGeoProviderSettings(pool);
  if (!row.serverTokenEnc) {
    const outcome: TestConnectionOutcome = { kind: 'not_configured', missing: ['serverToken'] };
    await recordTestResult(pool, 'geo_settings', admin.id, context.ipAddress, outcome);
    return outcome;
  }
  if (!context.encryptionKey) {
    const outcome: TestConnectionOutcome = { kind: 'encryption_unavailable' };
    await recordTestResult(pool, 'geo_settings', admin.id, context.ipAddress, outcome);
    return outcome;
  }

  let token: string;
  try {
    token = decryptSecret(row.serverTokenEnc, context.encryptionKey, GEO_TOKEN_AAD);
  } catch {
    const outcome: TestConnectionOutcome = { kind: 'failed', reason: 'token_unreadable' };
    await recordTestResult(pool, 'geo_settings', admin.id, context.ipAddress, outcome);
    return outcome;
  }

  const provider = createMapboxProvider({
    token,
    profile: normalizeDirectionsProfile(row.directionsProfile),
    // Teto próprio, curto, independente do configurado (o teste não deve segurar a requisição do dono por 10 s).
    timeoutMs: Math.min(row.timeoutMs, 5_000),
    ...(context.fetch ? { fetch: context.fetch } : {}),
  });

  let outcome: TestConnectionOutcome;
  try {
    await provider.reverse(DEFAULT_PROXIMITY);
    outcome = { kind: 'ok' };
  } catch (err) {
    outcome = classifyGeoTestFailure(err);
  }
  await recordTestResult(pool, 'geo_settings', admin.id, context.ipAddress, outcome);
  return outcome;
}

/** Erro do SDK da AWS → motivo seguro (nunca URL assinada, nunca credencial). */
function classifyStorageTestFailure(err: unknown): TestConnectionOutcome & { kind: 'failed' } {
  const metadata = (err as { $metadata?: { httpStatusCode?: unknown } } | null)?.$metadata;
  const status = typeof metadata?.httpStatusCode === 'number' ? metadata.httpStatusCode : undefined;
  const name = (err as { name?: unknown } | null)?.name;
  if (status === 403 || name === 'AccessDenied' || name === 'InvalidAccessKeyId' || name === 'SignatureDoesNotMatch') return { kind: 'failed', reason: 'access_denied', ...(status !== undefined ? { status } : {}) };
  if (name === 'NoSuchBucket') return { kind: 'failed', reason: 'bucket_not_found', ...(status !== undefined ? { status } : {}) };
  if (err instanceof Error && err.name === 'AbortError') return { kind: 'failed', reason: 'timeout' };
  return { kind: 'failed', reason: 'connection_failed', ...(status !== undefined ? { status } : {}) };
}

/**
 * Testa o armazenamento com um `HeadObject` real numa chave que não existe (`inspect`, `lib/document-storage-s3.ts`):
 * 404 "não existe" já PROVA que a credencial alcançou o bucket; qualquer outro erro (acesso negado, bucket
 * inexistente, rede) é reportado sem vazar a URL nem a credencial. O cliente S3 é descartável, criado só para
 * este teste e fechado ao final — nunca o cliente em uso pelas rotas de documento.
 */
export async function testDocumentStorageConnection(pool: Pool, admin: AdminUser, context: SettingsContext): Promise<TestConnectionOutcome> {
  const reservation = await reserveSettingsTestAttempt(pool, 'document_storage_settings', admin.id, context.ipAddress);
  if (!reservation.reserved) return { kind: 'rate_limited', retryAfterSeconds: reservation.retryAfterSeconds };

  const row = await findDocumentStorageSettings(pool);
  const missing = [
    ...(row.region ? [] : ['region']),
    ...(row.bucket ? [] : ['bucket']),
    ...(row.accessKeyId ? [] : ['accessKeyId']),
    ...(row.secretAccessKeyEnc ? [] : ['secretAccessKey']),
  ];
  if (missing.length > 0) {
    const outcome: TestConnectionOutcome = { kind: 'not_configured', missing };
    await recordTestResult(pool, 'document_storage_settings', admin.id, context.ipAddress, outcome);
    return outcome;
  }
  if (!context.encryptionKey) {
    const outcome: TestConnectionOutcome = { kind: 'encryption_unavailable' };
    await recordTestResult(pool, 'document_storage_settings', admin.id, context.ipAddress, outcome);
    return outcome;
  }

  let secretAccessKey: string;
  try {
    secretAccessKey = decryptSecret(row.secretAccessKeyEnc!, context.encryptionKey, STORAGE_SECRET_AAD);
  } catch {
    const outcome: TestConnectionOutcome = { kind: 'failed', reason: 'secret_unreadable' };
    await recordTestResult(pool, 'document_storage_settings', admin.id, context.ipAddress, outcome);
    return outcome;
  }

  const storage = createS3DocumentStorage({
    ...(row.endpoint ? { endpoint: row.endpoint } : {}),
    region: row.region!,
    bucket: row.bucket!,
    accessKeyId: row.accessKeyId!,
    secretAccessKey,
    forcePathStyle: row.forcePathStyle,
    requestTimeoutMs: 5_000,
  });

  let outcome: TestConnectionOutcome;
  try {
    await storage.inspect(`${DOCUMENT_STORAGE_PREFIX}vuumbora-connection-test`);
    outcome = { kind: 'ok' };
  } catch (err) {
    outcome = classifyStorageTestFailure(err);
  } finally {
    await storage.close().catch(() => undefined);
  }
  await recordTestResult(pool, 'document_storage_settings', admin.id, context.ipAddress, outcome);
  return outcome;
}
