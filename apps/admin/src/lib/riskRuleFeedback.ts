import type { ApiError } from '../api';

/**
 * Traduz as recusas de NEGÓCIO de `POST /v1/admin/risk/rules/:code` (A3, §A6) — as mesmas mensagens que
 * `admin-risk-rule-route.ts` manda (`ADMIN_RISK_RULE_ERRORS`), para a tela nunca inventar um texto
 * diferente do servidor. `null` = não é uma recusa desta família; `step_up_required` fica de fora de
 * propósito — quem chama trata esse `reason` abrindo o `StepUpDialog`, nunca mostrando como erro cru.
 */
export function riskRuleRejectionMessage(error: ApiError): string | null {
  if (error.kind === 'not_found') return 'Esta regra não existe mais. Recarregue a lista.';
  if (error.kind === 'conflict') {
    switch (error.reason) {
      case 'config_conflict':
        return 'Outra sessão salvou esta regra antes da sua. Recarregue e refaça a alteração.';
      case 'enabled_requires_config':
        return 'Para ligar esta regra, informe limiar e janela antes.';
      case 'hold_requires_duration':
        return 'Para a ação "conter", informe por quantas horas a contenção dura.';
      case 'step_up_required':
        return null;
      default:
        return 'Alteração recusada pelo banco.';
    }
  }
  return null;
}
