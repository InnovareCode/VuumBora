/**
 * Tradução HTTP da falha de step-up (reautenticação senha+TOTP), compartilhada por toda rota de
 * configuração sensível — extraído de `admin-email-settings-route.ts` (F0 de
 * `docs/arquitetura-configuracao-painel.md`). `not_enrolled` é um caso à parte (409, mensagem própria
 * sobre ativar o 2FA); o resto reusa o mapeamento de `sendFactorFailure` (login/2FA já usam o mesmo).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { StepUpOutcome } from '../services/admin-two-factor-service.js';
import { sendFactorFailure } from './admin-auth-http.js';

export type StepUpFailure = Exclude<StepUpOutcome, { kind: 'ok' }>;

export function sendStepUpFailure(request: FastifyRequest, reply: FastifyReply, failure: StepUpFailure): void {
  if (failure.kind === 'not_enrolled') {
    reply.code(409).send({ ok: false, error: { code: 'two_factor_not_enrolled', message: 'Ative a verificação em duas etapas antes de alterar esta configuração.' } });
    return;
  }
  sendFactorFailure(request, reply, failure);
}
