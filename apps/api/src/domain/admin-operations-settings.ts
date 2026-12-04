/**
 * Validação pura (sem I/O) das quatro configurações que o painel passou a editar em 03/12/2026
 * (`docs/arquitetura-configuracao-painel.md`, F1/F2): despacho, categorias, geografia (Mapbox) e
 * armazenamento de documentos. Um arquivo só, como `domain/email-settings.ts` já agrupa SMTP — as
 * quatro são pequenas e nascem juntas nesta fatia.
 *
 * Toda faixa aqui é a MESMA do CHECK do banco (migrações 0039/0040/0042/0043) — a validação da rota
 * falha cedo com 400 e campo nomeado; o CHECK é a rede de segurança se algo escapar (nunca a única
 * defesa). Exceção deliberada: `quoteTtlSeconds` aqui vai só até 300, não até 900 como o CHECK da
 * 0039 permite — ver o comentário em `domain/geo-fare-rules.ts::QUOTE_TTL_SECONDS` (o CHECK
 * `fare_quotes_ttl` da 0026 recusa `expires_at` mais de 305 s depois de `created_at`; um valor maior
 * aqui faria TODA cotação falhar com 500 no primeiro `POST /v1/quotes`).
 */
import { z } from 'zod';
import { stepUpSchema } from './step-up.js';

export { stepUpSchema };
export type { StepUpInput } from './step-up.js';

/**
 * `bigint` não existe em JSON: o painel devolve `configVersion`/`updatedAt` como string e manda de volta
 * igual. Só dígitos (sem sinal, sem espaço): um valor malformado tem que ser 400 AQUI — se passasse, o
 * serviço trataria "não deu para converter" como "sem versão esperada" e gravaria sem checar conflito
 * nenhum (achado do Órion, 03/12/2026; ver `parseExpectedVersion` em admin-operations-settings-service.ts).
 *
 * PG-51 (achado do Órion, 04/12/2026): `max(40)` + o regex de dígitos deixava passar um número de até 40
 * dígitos — `BigInt(raw)` nunca falha para um número grande (não tem limite), então `parseExpectedVersion`
 * devolvia um bigint válido em JS que o `BIGINT` do Postgres (máx. 9223372036854775807, 19 dígitos) recusa
 * com overflow — 500 em vez do 400 claro que esta validação deveria garantir. `.max(19)` sozinho não
 * bastaria (um número de 19 dígitos ainda pode passar do teto, ex. 9999999999999999999), por isso o
 * `.refine` abaixo compara a MAGNITUDE, não só o tamanho do texto.
 */
const MAX_POSTGRES_BIGINT = 9223372036854775807n;
const expectedVersionField = z
  .string()
  .trim()
  .min(1)
  .max(19, 'Versão esperada inválida (fora da faixa).')
  .regex(/^[0-9]+$/, 'Versão esperada inválida (só dígitos).')
  .refine((raw) => {
    // regex já garante só dígitos, mas o refine roda mesmo quando um validador anterior falhou
    // (zod acumula issues, não para no primeiro) — sem o try/catch, "abc" faria BigInt() lançar
    // aqui dentro e o 400 desta validação viraria um 500 não tratado.
    try {
      return BigInt(raw) <= MAX_POSTGRES_BIGINT;
    } catch {
      return false;
    }
  }, 'Versão esperada inválida (fora da faixa).')
  .optional();

export const cityCodeParamSchema = z.object({ city: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/, 'Cidade inválida.') });

// ---------------------------------------------------------------------------------------------------------------------
// G5: despacho (dispatch_settings, migração 0039)
// ---------------------------------------------------------------------------------------------------------------------

export const dispatchSettingsPatchSchema = z
  .object({
    offerTtlSeconds: z.number().int().min(5).max(120).optional(),
    searchTimeoutSeconds: z.number().int().min(5).max(1800).optional(),
    initialRadiusKm: z.number().positive().max(50).optional(),
    maxRadiusKm: z.number().positive().max(50).optional(),
    supplyRadiusKm: z.number().positive().max(50).optional(),
    supplyHighMinDrivers: z.number().int().min(1).max(50).optional(),
    supplyEtaRangeWidthS: z.number().int().min(30).max(900).optional(),
    favoriteMaxEtaS: z.number().int().min(60).max(1800).optional(),
    favoriteMaxMultiple: z.number().min(1).max(5).optional(),
    missedOffersThreshold: z.number().int().min(1).max(10).optional(),
    candidateLimit: z.number().int().min(1).max(24).optional(),
    // Faixa restrita a 300 (não 900): ver o comentário no topo do arquivo.
    quoteTtlSeconds: z.number().int().min(60).max(300).optional(),
    expectedConfigVersion: expectedVersionField,
  })
  .strict();

export type DispatchSettingsPatchInput = z.infer<typeof dispatchSettingsPatchSchema>;

// ---------------------------------------------------------------------------------------------------------------------
// G6: categorias (ride_categories, migração 0040) — D-08/D-09 é gatilho, não rota; ver serviço.
// ---------------------------------------------------------------------------------------------------------------------

export const categorySlugParamSchema = z.object({ slug: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Categoria inválida.') });

export const categoryPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(40).optional(),
    description: z.string().trim().min(2).max(140).optional(),
    sortOrder: z.number().int().min(0).max(32767).optional(),
    isEnabled: z.boolean().optional(),
    /** Concede a liberação jurídica (D-08/D-09). `legal_cleared_by` NUNCA vem do corpo — é sempre `request.admin.id`. */
    grantLegalClearance: z.literal(true).optional(),
    expectedConfigVersion: expectedVersionField,
    stepUp: stepUpSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).some((k) => k !== 'expectedConfigVersion' && k !== 'stepUp'), { message: 'Informe ao menos um campo para alterar.' })
  // §3.2 da arquitetura: ligar categoria (ela passa a cotar e cobrar) e conceder liberação jurídica (D-08/D-09)
  // exigem step-up — mesmo nível do segredo/dinheiro, porque o efeito é equivalente (começa a valer sozinho).
  .superRefine((v, ctx) => {
    if ((v.isEnabled === true || v.grantLegalClearance === true) && !v.stepUp) {
      ctx.addIssue({ code: 'custom', message: 'Ligar a categoria ou conceder liberação jurídica exige step-up.', path: ['stepUp'] });
    }
  });

export type CategoryPatchInput = z.infer<typeof categoryPatchSchema>;

// ---------------------------------------------------------------------------------------------------------------------
// G3: geografia/Mapbox (geo_provider_settings, migração 0042)
// ---------------------------------------------------------------------------------------------------------------------

const MAPBOX_TOKEN_PATTERN = /^(pk|sk)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export const geoSettingsPatchSchema = z
  .object({
    /** `""` não é aceito (ambíguo entre "não mandei" e "apague"): remover token é uma rota própria, como o SMTP. */
    serverToken: z.string().trim().regex(MAPBOX_TOKEN_PATTERN, 'Token do Mapbox inválido (pk.… ou sk.…).').optional(),
    timeoutMs: z.number().int().min(500).max(10_000).optional(),
    directionsProfile: z.enum(['driving-traffic', 'driving']).optional(),
    // Travado em 0 até a decisão de licença com o Mapbox (CP3, §7 do documento) — a rota recusa > 0 explicitamente.
    cacheTtlSeconds: z.number().int().min(0).max(600).optional(),
    dailyBudgetGeocoding: z.number().int().min(0).max(10_000_000).optional(),
    dailyBudgetSearchbox: z.number().int().min(0).max(10_000_000).optional(),
    dailyBudgetReverse: z.number().int().min(0).max(10_000_000).optional(),
    dailyBudgetDirections: z.number().int().min(0).max(10_000_000).optional(),
    searchPerMinute: z.number().int().min(0).max(10_000).optional(),
    searchPerDay: z.number().int().min(0).max(1_000_000).optional(),
    reversePerMinute: z.number().int().min(0).max(10_000).optional(),
    reversePerDay: z.number().int().min(0).max(1_000_000).optional(),
    quotesPerMinute: z.number().int().min(0).max(10_000).optional(),
    quotesPerDay: z.number().int().min(0).max(1_000_000).optional(),
    quoteSupplyProbePerMinute: z.number().int().min(0).max(10_000).optional(),
    matrixTimeoutMs: z.number().int().min(100).max(5000).optional(),
    matrixPerMinute: z.number().int().min(0).max(100_000).optional(),
    expectedConfigVersion: expectedVersionField,
    stepUp: stepUpSchema.optional(),
  })
  .strict()
  // §3.2: step-up quando há segredo (token) OU `cacheTtlSeconds` > 0 (questão contratual com a Mapbox, §2.10.1).
  .superRefine((v, ctx) => {
    if ((v.serverToken !== undefined || (v.cacheTtlSeconds !== undefined && v.cacheTtlSeconds > 0)) && !v.stepUp) {
      ctx.addIssue({ code: 'custom', message: 'Alterar o token ou o cache do Mapbox exige step-up.', path: ['stepUp'] });
    }
  });

export type GeoSettingsPatchInput = z.infer<typeof geoSettingsPatchSchema>;

// ---------------------------------------------------------------------------------------------------------------------
// G4: armazenamento de documentos S3/Magalu (document_storage_settings, migração 0043)
// ---------------------------------------------------------------------------------------------------------------------

export const documentStorageSettingsPatchSchema = z
  .object({
    endpoint: z.string().trim().regex(/^https:\/\/[^\s/?#]+\/?$/, 'https://host (sem caminho).').optional(),
    region: z.string().trim().regex(/^[a-z0-9-]{2,40}$/).optional(),
    bucket: z.string().trim().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'Nome de bucket inválido.').optional(),
    accessKeyId: z.string().trim().min(1).max(200).optional(),
    secretAccessKey: z.string().trim().min(1).max(500).optional(),
    forcePathStyle: z.boolean().optional(),
    expectedConfigVersion: expectedVersionField,
    stepUp: stepUpSchema.optional(),
  })
  .strict()
  // §3.2: toda escrita desta configuração exige step-up (ela guarda a credencial de acesso ao bucket).
  .superRefine((v, ctx) => {
    const hasAnySetting = Object.keys(v).some((k) => k !== 'expectedConfigVersion' && k !== 'stepUp');
    if (hasAnySetting && !v.stepUp) ctx.addIssue({ code: 'custom', message: 'Alterar o armazenamento exige step-up.', path: ['stepUp'] });
  });

export type DocumentStorageSettingsPatchInput = z.infer<typeof documentStorageSettingsPatchSchema>;

/** Estado de um campo secreto: nunca o valor. `unreadable` = não decifra (chave trocada/dado adulterado). */
export type SecretState = 'set' | 'missing' | 'unreadable';
