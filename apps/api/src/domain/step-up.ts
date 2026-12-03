/**
 * Reautenticação compartilhada ("step-up": senha atual + código TOTP do dono) exigida em toda mutação
 * sensível do painel — segredo, dinheiro, ou algo que passa a cobrar/ligar (revisão S1 rodada 2, I-2).
 *
 * Extraído de `domain/email-settings.ts` (F0 de `docs/arquitetura-configuracao-painel.md`): o SMTP
 * continua reexportando este schema por compatibilidade — mesmo tipo, mesma validação, sem mudança de
 * comportamento. Toda rota NOVA de configuração (despacho, categorias, geografia, armazenamento) importa
 * daqui, nunca duplica o `z.object`.
 */
import { z } from 'zod';

export const stepUpSchema = z
  .object({
    password: z.string().min(1).max(200),
    code: z.string().trim().min(6).max(32),
  })
  .strict();

export type StepUpInput = z.infer<typeof stepUpSchema>;
