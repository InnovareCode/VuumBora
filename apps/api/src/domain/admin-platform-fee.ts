/**
 * Validação pura (sem I/O) da comissão e taxa de cancelamento versionadas (F4 de
 * `docs/arquitetura-configuracao-painel.md` §2.5/§3; contrato `PlatformFeeAdminPort` em
 * `packages/api-client/src/admin/types.ts`, acréscimo do F4 — não existia no K0). Mesma FORMA de
 * `admin-fare.ts`: a faixa de cada campo é a MESMA do CHECK do banco (migração 0044).
 *
 * Diferença da tarifa: não há versão de TESTE (toda `platform_fee_versions` tem autor, CHECK
 * `created_by NOT NULL`) e não há regra "cobre toda categoria ligada" no gatilho — só "ao menos uma
 * categoria com valor". Step-up SEMPRE obrigatório em `POST /settings/platform-fees` (dinheiro, §3.2).
 */
import { z } from 'zod';
import { hasControlCharacter } from './driver-onboarding.js';
import { stepUpSchema } from './step-up.js';

export { stepUpSchema };
export type { StepUpInput } from './step-up.js';

export const QUERY_DEFAULT_LIMIT = 20;
export const QUERY_MAX_LIMIT = 50;

/** Mesmo CHECK `ride_categories_slug_format` (0026). */
const SLUG_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
const MAX_CATEGORIES = 40;
const IDEMPOTENCY_KEY_MAX = 200;

/** `platform_fee_rates_commission_bp_range` (0044): 0 a 5000 (50%), pontos-base (2000 = 20%). */
const commissionBpField = z.number().int().min(0).max(5000);
/** `platform_fee_rates_cancellation_fee_cents_range` (0044): teto R$ 100, pega erro de digitação. */
const cancellationFeeField = z.number().int().min(0).max(10_000);

const platformFeeRatesSchema = z
  .object({
    categorySlug: z.string().regex(SLUG_PATTERN, 'Categoria inválida.'),
    commissionBp: commissionBpField,
    cancellationFeeCents: cancellationFeeField,
  })
  .strict();

const ratesArraySchema = z
  .array(platformFeeRatesSchema)
  .min(1, 'Informe ao menos uma categoria.')
  .max(MAX_CATEGORIES)
  .refine((rates) => new Set(rates.map((r) => r.categorySlug)).size === rates.length, { message: 'Categoria repetida.' });

/** `POST /settings/platform-fees`: cria e publica numa chamada — step-up sempre presente. */
export const platformFeeDraftSchema = z
  .object({
    note: z.string().trim().min(1).max(500).optional(),
    rates: ratesArraySchema,
    stepUp: stepUpSchema,
  })
  .strict();
export type PlatformFeeDraftInput = z.infer<typeof platformFeeDraftSchema>;

export interface PlatformFeeTablesQuery {
  readonly cursor: string | null;
  readonly limit: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `?cursor&limit`. `null` = `400 invalid_body`. */
export function parsePlatformFeeTablesQuery(query: unknown): PlatformFeeTablesQuery | null {
  if (!isRecord(query)) return null;
  const { cursor, limit } = query;
  if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > 500)) return null;
  let parsedLimit = QUERY_DEFAULT_LIMIT;
  if (limit !== undefined) {
    if (typeof limit !== 'string' || !/^\d{1,3}$/.test(limit)) return null;
    parsedLimit = Number(limit);
    if (parsedLimit < 1 || parsedLimit > QUERY_MAX_LIMIT) return null;
  }
  return { cursor: (cursor as string | undefined) ?? null, limit: parsedLimit };
}

/** Cabeçalho `Idempotency-Key`: 1..200, sem caractere de controle. `null` = `400 idempotency_key_required`. */
export function parseIdempotencyKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim();
  return key.length >= 1 && key.length <= IDEMPOTENCY_KEY_MAX && !hasControlCharacter(key) ? key : null;
}
