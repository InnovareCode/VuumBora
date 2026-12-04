import type { ApiError } from '../api';

/**
 * Traduz os conflitos de `resolve` (fila de casos do antifraude, §A6) com o TEXTO exato do catálogo
 * (`ADMIN_RISK_ERRORS` em `@vuumbora/api-client/admin`) — a tela nunca inventa uma frase diferente da
 * que o contrato já decidiu. `null` = não é um conflito desta família; quem chama deixa o fluxo padrão
 * (`errorMessage`) tratar. Mesmo molde de `categoryFeedback.ts`.
 */
export function riskResolveConflictMessage(error: ApiError): string | null {
  if (error.kind !== 'conflict') return null;
  switch (error.reason) {
    case 'case_already_resolved':
      return 'Este caso já foi resolvido.';
    case 'case_conflict':
      return 'Outra pessoa já alterou este caso. Recarregue e tente novamente.';
    case 'resolution_not_applicable':
      return 'Esta resolução não se aplica ao tipo de sujeito deste caso.';
    default:
      return null;
  }
}
