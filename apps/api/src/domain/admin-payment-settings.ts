/**
 * Validação pura (sem I/O) das rotas de gateway de pagamento (CFG-F3 de
 * `docs/arquitetura-configuracao-painel.md` §3.3). Mesmo molde de `admin-operations-settings.ts`: a
 * faixa aqui é a MESMA do CHECK do banco (migração 0041) — a rota falha cedo com 400 e campo nomeado; o
 * CHECK é a rede de segurança, nunca a única defesa.
 *
 * Step-up SEMPRE obrigatório nas três mutações (§3.2: "toda escrita de gateway" — nunca condicional como
 * em despacho/categorias/geo, porque aqui TODO campo é segredo, dinheiro ou roteamento de cobrança).
 */
import { z } from 'zod';
import { stepUpSchema } from './step-up.js';

export { stepUpSchema };
export type { StepUpInput } from './step-up.js';

const expectedVersionField = z.string().trim().min(1).max(40).regex(/^[0-9]+$/, 'Versão esperada inválida (só dígitos).').optional();

/** Mesmo CHECK de `payment_gateway_configs.provider`/`payment_settings.pix_provider`/`card_provider` (0041) — `'NONE'` também bate. */
const PROVIDER_ID_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;

export const providerParamSchema = z.object({ provider: z.string().regex(PROVIDER_ID_PATTERN, 'Provedor inválido.') });

const credentialSlotPatchSchema = z
  .object({
    accessToken: z.string().trim().min(1).max(500).optional(),
    webhookSecret: z.string().trim().min(1).max(500).optional(),
    /** Não é segredo (vai ao app) — mas `""` continua recusado, igual às outras: ambíguo com "não mandei". */
    publicKey: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .strict();

export const providerPatchSchema = z
  .object({
    environment: z.enum(['SANDBOX', 'PRODUCTION']).optional(),
    /** `null` reseta para o padrão "VUUMBORA" (coluna `NULL`, §2.3). */
    statementDescriptor: z
      .string()
      .trim()
      .regex(/^[A-Z0-9 ]{1,13}$/, 'Até 13 caracteres, A-Z, 0-9 e espaço.')
      .nullable()
      .optional(),
    credentials: z
      .object({ production: credentialSlotPatchSchema.optional(), sandbox: credentialSlotPatchSchema.optional() })
      .strict()
      .optional(),
    expectedConfigVersion: expectedVersionField,
    // §3.2: toda escrita de gateway exige step-up — sempre, não condicional.
    stepUp: stepUpSchema,
  })
  .strict()
  .refine((v) => v.environment !== undefined || v.statementDescriptor !== undefined || v.credentials !== undefined, {
    message: 'Informe ao menos um campo para alterar.',
  });

export type ProviderPatchInput = z.infer<typeof providerPatchSchema>;

export const credentialsRemoveSchema = z
  .object({
    environment: z.enum(['SANDBOX', 'PRODUCTION']),
    fields: z.array(z.enum(['accessToken', 'webhookSecret', 'publicKey'])).min(1).max(3),
    expectedConfigVersion: expectedVersionField,
    stepUp: stepUpSchema,
  })
  .strict()
  .refine((v) => new Set(v.fields).size === v.fields.length, { message: 'Campos repetidos.', path: ['fields'] });

export type CredentialsRemoveInput = z.infer<typeof credentialsRemoveSchema>;

export const routingPatchSchema = z
  .object({
    pix: z.string().regex(PROVIDER_ID_PATTERN, 'Provedor inválido.').optional(),
    card: z.string().regex(PROVIDER_ID_PATTERN, 'Provedor inválido.').optional(),
    expectedConfigVersion: expectedVersionField,
    stepUp: stepUpSchema,
  })
  .strict()
  .refine((v) => v.pix !== undefined || v.card !== undefined, { message: 'Informe ao menos uma família (pix ou card).' });

export type RoutingPatchInput = z.infer<typeof routingPatchSchema>;
