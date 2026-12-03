/**
 * Regra de negócio das quatro configurações do painel (despacho, categorias, geografia, armazenamento
 * de documentos — F1/F2 de `docs/arquitetura-configuracao-painel.md`). Rota só traduz HTTP; aqui vive
 * step-up, auditoria (before/after sem segredo) e a tradução dos erros do banco.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import type { AdminUser } from '../domain/admin.js';
import type {
  CategoryPatchInput,
  DispatchSettingsPatchInput,
  DocumentStorageSettingsPatchInput,
  GeoSettingsPatchInput,
  SecretState,
} from '../domain/admin-operations-settings.js';
import type { StepUpInput } from '../domain/step-up.js';
import type { TwoFactorConfig } from '../domain/two-factor.js';
import {
  findDispatchSettingsForAdmin,
  updateDispatchSettingsForAdmin,
  type DispatchSettingsAdminRow,
} from '../dispatch/repository.js';
import type { DispatchSettingsRow } from '../dispatch/types.js';
import { decryptSecret } from '../lib/secret-box.js';
import { GEO_TOKEN_AAD, STORAGE_SECRET_AAD } from '../lib/operations-settings-seed.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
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
