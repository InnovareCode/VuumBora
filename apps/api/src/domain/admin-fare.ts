/**
 * Validação pura (sem I/O) da tarifa versionada do painel (F4 de `docs/arquitetura-configuracao-painel.md`
 * §3; contrato `FareAdminPort` em `packages/api-client/src/admin/types.ts`, fatia K0). A faixa de cada campo
 * é a MESMA do CHECK do banco (migração 0026) — a rota falha cedo com 400/422 e campo nomeado; o CHECK é a
 * rede de segurança, nunca a única defesa.
 *
 * Step-up SEMPRE obrigatório em `POST /fare-tables` (publicar preço é o gênero "passa a cobrar", §3.2) — ao
 * contrário de despacho/categorias/geo, aqui não é condicional. `simulate()` nunca grava nada e nunca exige
 * step-up: por isso o rascunho de versão do simulador usa um esquema À PARTE, sem o campo obrigatório.
 */
import { z } from 'zod';
import { hasControlCharacter } from './driver-onboarding.js';
import { stepUpSchema } from './step-up.js';

export { stepUpSchema };
export type { StepUpInput } from './step-up.js';

export const QUERY_DEFAULT_LIMIT = 20;
export const QUERY_MAX_LIMIT = 50;

/** Mesmo CHECK `ride_categories_slug_format` (0026): primeiro caractere letra, 2 a 40 ao todo. */
const SLUG_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

/** Mesmo CHECK `fare_rule_rates_values_range` (0026): teto de R$ 1.000 por componente, pega erro de digitação. */
const CENTS_MAX = 100_000;

/** No máximo uma linha por categoria do catálogo (ride_categories tem 5 linhas no lançamento); teto generoso para crescer. */
const MAX_CATEGORIES = 40;
const MAX_ROUTES = 50;
const IDEMPOTENCY_KEY_MAX = 200;

const centsField = z.number().int().min(0).max(CENTS_MAX);

const categoryRatesSchema = z
  .object({
    categorySlug: z.string().regex(SLUG_PATTERN, 'Categoria inválida.'),
    baseCents: centsField,
    perKmCents: centsField,
    perMinuteCents: centsField,
    minimumFareCents: centsField,
  })
  .strict();

const categoriesArraySchema = z
  .array(categoryRatesSchema)
  .min(1, 'Informe ao menos uma categoria.')
  .max(MAX_CATEGORIES)
  .refine((categories) => new Set(categories.map((c) => c.categorySlug)).size === categories.length, { message: 'Categoria repetida.' });

const draftCoreSchema = z.object({
  isTest: z.boolean(),
  note: z.string().trim().min(1).max(500).optional(),
  categories: categoriesArraySchema,
});

/** `POST /fare-tables`: step-up sempre presente (o schema garante o corpo; a verificação de verdade é do serviço). */
export const fareTableDraftSchema = draftCoreSchema.extend({ stepUp: stepUpSchema }).strict();
export type FareTableDraftInput = z.infer<typeof fareTableDraftSchema>;

/** `versionDraft` dentro de `simulate()`: MESMO corpo, sem exigir `stepUp` (campo aceito e ignorado, nunca checado). */
const simulationDraftSchema = draftCoreSchema.extend({ stepUp: stepUpSchema.optional() }).strict();

const routeSchema = z
  .object({
    label: z.string().trim().min(1).max(120).optional(),
    distanceM: z.number().finite().min(0),
    durationS: z.number().finite().min(0),
  })
  .strict();

export const fareSimulationInputSchema = z
  .object({
    versionDraft: simulationDraftSchema,
    routes: z.array(routeSchema).min(1).max(MAX_ROUTES),
  })
  .strict();
export type FareSimulationInputParsed = z.infer<typeof fareSimulationInputSchema>;

export interface FareTablesQuery {
  readonly cursor: string | null;
  readonly limit: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `?cursor&limit`. `null` = `400 invalid_body` (limite fora do contrato ou parâmetro repetido). */
export function parseFareTablesQuery(query: unknown): FareTablesQuery | null {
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
