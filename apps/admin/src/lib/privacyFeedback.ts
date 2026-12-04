import type { ApiError } from '../api';

/**
 * Traduz os conflitos (409) de vincular sujeito e verificar identidade na fila LGPD (§B6/§B5) com o
 * TEXTO exato do catálogo (`ADMIN_PRIVACY_ERRORS`) — a tela nunca inventa uma frase diferente da que o
 * contrato já decidiu. `null` = não é um conflito desta família; quem chama deixa o fluxo padrão
 * (`errorMessage`) tratar. Mesmo molde de `riskFeedback.ts`.
 */
export function privacyConflictMessage(error: ApiError): string | null {
  if (error.kind !== 'conflict') return null;
  switch (error.reason) {
    case 'request_closed':
      return 'Este pedido já foi encerrado.';
    case 'request_conflict':
      return 'Outra pessoa já alterou este pedido. Recarregue e tente novamente.';
    case 'subject_not_linked':
      return 'Vincule o pedido a um sujeito antes de verificar a identidade.';
    case 'type_not_applicable':
      return 'Este método de verificação não se aplica a este tipo de sujeito.';
    default:
      return null;
  }
}
