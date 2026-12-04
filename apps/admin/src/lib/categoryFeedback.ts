import type { ApiError } from '../api';

/**
 * Traduz as recusas de NEGÓCIO do gatilho `ride_categories_guard` (0040) — as mesmas mensagens que
 * `admin-operations-settings-route.ts` manda, para a tela nunca inventar um texto diferente do servidor.
 * `null` = não é uma recusa desta família; quem chama deixa o fluxo padrão (ex.: `StepUpDialog`) tratar.
 */
export function categoryRejectionMessage(error: ApiError): string | null {
  if (error.kind === 'not_found') return 'Esta categoria não existe mais. Recarregue a lista.';
  if (error.kind === 'forbidden') return 'Só o dono, com acesso ativo, concede a liberação jurídica ou liga/desliga esta categoria.';
  if (error.kind === 'conflict') {
    switch (error.reason) {
      case 'config_conflict':
        return 'Outra sessão salvou esta categoria antes da sua. Cancele e recarregue a lista para tentar de novo.';
      case 'legal_clearance_pending':
        return 'Esta categoria precisa de liberação jurídica antes de ser ligada (D-08/D-09).';
      case 'fare_missing':
        return 'Publique uma tarifa com valor para esta categoria antes de ligá-la.';
      case 'legal_clearance_immutable':
        return 'A liberação jurídica já concedida não pode ser alterada.';
      default:
        return 'Alteração recusada pelo banco.';
    }
  }
  return null;
}
